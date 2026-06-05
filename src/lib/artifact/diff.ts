/**
 * Custom stable-ID differ for the artifact tree (U6, Risk R13).
 *
 * Standard RFC 6902 / JSON Patch libraries (`rfc6902`, `jiff`) address array
 * elements by NUMERIC INDEX, so reordering days shows up as a large add/remove
 * churn and the diff misidentifies which exercise changed. The artifact's arrays
 * are ordered lists of `{id, ...}` objects, so we diff by STABLE ID instead:
 * paths look like `/blocks/base-01/weeks/week-3/...`, and a reorder is a single
 * `move` op, not churn.
 *
 * Every diff also produces the INVERSE op set (captured up front) so an applied
 * change can be rolled back deterministically (U8 / U12 optimistic revert).
 */

/** An ID-keyed path through the tree, e.g. ["blocks","base-01","weeks","wk-3"]. */
export type IdPath = string[];

export type DiffOp =
  | { op: "set"; idPath: IdPath; key: string; from: unknown; value: unknown }
  | { op: "add"; idPath: IdPath; id: string; value: unknown; index: number }
  | { op: "remove"; idPath: IdPath; id: string; value: unknown; index: number }
  | { op: "move"; idPath: IdPath; id: string; fromIndex: number; toIndex: number };

export interface DiffResult {
  ops: DiffOp[];
  /** The inverse op set (applying it to the *after* tree yields the *before* tree). */
  inverse: DiffOp[];
}

interface Identified {
  id: string;
  [k: string]: unknown;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isIdentifiedArray(v: unknown): v is Identified[] {
  return (
    Array.isArray(v) &&
    v.every((e) => isObject(e) && typeof (e as Identified).id === "string")
  );
}

/**
 * Diff two artifact subtrees (plain JSON objects). Recurses by key; for
 * id-keyed arrays it diffs by id (set/add/remove/move), for everything else it
 * compares by value.
 */
export function diffTrees(before: unknown, after: unknown): DiffResult {
  const ops: DiffOp[] = [];
  const inverse: DiffOp[] = [];
  walk(before, after, [], ops, inverse);
  // The inverse is built in forward order; reverse it so undo applies in the
  // opposite order it was done.
  inverse.reverse();
  return { ops, inverse };
}

function walk(
  before: unknown,
  after: unknown,
  path: IdPath,
  ops: DiffOp[],
  inverse: DiffOp[],
): void {
  if (!isObject(before) || !isObject(after)) return;

  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const bv = before[key];
    const av = after[key];
    if (Object.is(bv, av)) continue;

    if (isIdentifiedArray(bv) && isIdentifiedArray(av)) {
      diffIdArray(bv, av, [...path, key], ops, inverse);
    } else if (isObject(bv) && isObject(av)) {
      // Nested non-array object (e.g. `spec`): descend, appending the key so a
      // `set` op deeper down resolves to the right container.
      walk(bv, av, [...path, key], ops, inverse);
    } else if (JSON.stringify(bv) !== JSON.stringify(av)) {
      ops.push({ op: "set", idPath: path, key, from: bv, value: av });
      inverse.push({ op: "set", idPath: path, key, from: av, value: bv });
    }
  }
}

function diffIdArray(
  before: Identified[],
  after: Identified[],
  path: IdPath,
  ops: DiffOp[],
  inverse: DiffOp[],
): void {
  const beforeById = new Map(before.map((e, i) => [e.id, { e, i }]));
  const afterById = new Map(after.map((e, i) => [e.id, { e, i }]));

  // Removals (in before, not in after).
  for (const [id, { e, i }] of beforeById) {
    if (!afterById.has(id)) {
      ops.push({ op: "remove", idPath: path, id, value: e, index: i });
      inverse.push({ op: "add", idPath: path, id, value: e, index: i });
    }
  }
  // Additions (in after, not in before).
  for (const [id, { e, i }] of afterById) {
    if (!beforeById.has(id)) {
      ops.push({ op: "add", idPath: path, id, value: e, index: i });
      inverse.push({ op: "remove", idPath: path, id, value: e, index: i });
    }
  }
  // Shared ids: detect moves (index change) and recurse for inner changes.
  for (const [id, { e: ae, i: ai }] of afterById) {
    const b = beforeById.get(id);
    if (!b) continue;
    const { e: be, i: bi } = b;
    // Order change among the surviving ids → a single move op (no churn).
    if (survivingIndex(before, after, id) !== null) {
      const fromIdx = survivingIndex(before, after, id)!.from;
      const toIdx = survivingIndex(before, after, id)!.to;
      if (fromIdx !== toIdx) {
        ops.push({ op: "move", idPath: path, id, fromIndex: fromIdx, toIndex: toIdx });
        inverse.push({
          op: "move",
          idPath: path,
          id,
          fromIndex: toIdx,
          toIndex: fromIdx,
        });
      }
    }
    // Recurse into the element to capture field-level changes.
    walk(be, ae, [...path, id], ops, inverse);
    void ai;
    void bi;
  }
}

/**
 * Index of `id` among the SURVIVING ids (ids present in both before and after),
 * in before vs after order. Returns null if it's not a surviving id.
 */
function survivingIndex(
  before: Identified[],
  after: Identified[],
  id: string,
): { from: number; to: number } | null {
  const surviving = new Set(
    before.map((e) => e.id).filter((x) => after.some((a) => a.id === x)),
  );
  if (!surviving.has(id)) return null;
  const bOrder = before.filter((e) => surviving.has(e.id)).map((e) => e.id);
  const aOrder = after.filter((e) => surviving.has(e.id)).map((e) => e.id);
  return { from: bOrder.indexOf(id), to: aOrder.indexOf(id) };
}

// ── Apply ────────────────────────────────────────────────────────────────────

/** Apply an op set to a tree (returns a new tree; does not mutate the input). */
export function applyOps<T>(tree: T, ops: DiffOp[]): T {
  const next = structuredClone(tree) as unknown;
  for (const op of ops) applyOne(next, op);
  return next as T;
}

function resolveContainer(root: unknown, idPath: IdPath): unknown {
  let cur = root;
  for (let i = 0; i < idPath.length; i++) {
    const key = idPath[i];
    if (!isObject(cur) && !Array.isArray(cur)) return undefined;
    if (Array.isArray(cur)) {
      cur = (cur as Identified[]).find((e) => e.id === key);
    } else {
      cur = (cur as Record<string, unknown>)[key];
    }
  }
  return cur;
}

function applyOne(root: unknown, op: DiffOp): void {
  if (op.op === "set") {
    const container = resolveContainer(root, op.idPath);
    if (isObject(container)) container[op.key] = op.value;
    return;
  }
  // For array ops the idPath names the array container directly.
  const arr = resolveContainer(root, op.idPath);
  if (!Array.isArray(arr)) return;
  const a = arr as Identified[];
  if (op.op === "add") {
    a.splice(op.index, 0, op.value as Identified);
  } else if (op.op === "remove") {
    const idx = a.findIndex((e) => e.id === op.id);
    if (idx >= 0) a.splice(idx, 1);
  } else if (op.op === "move") {
    const idx = a.findIndex((e) => e.id === op.id);
    if (idx >= 0) {
      const [el] = a.splice(idx, 1);
      a.splice(op.toIndex, 0, el);
    }
  }
}
