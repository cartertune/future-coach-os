import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

/**
 * U1 scaffold smoke tests. The DB round-trip proves the 2-table node/edge shape
 * works on an in-memory instance without needing the full migration toolchain.
 * Deeper graph behavior is covered in U2+.
 */
describe("U1 scaffold — DB layer", () => {
  it("round-trips a node/edge graph on an in-memory SQLite instance", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE nodes (id TEXT PRIMARY KEY, type TEXT NOT NULL, label TEXT NOT NULL, props TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE edges (id INTEGER PRIMARY KEY AUTOINCREMENT, src TEXT NOT NULL, dst TEXT NOT NULL, type TEXT NOT NULL, props TEXT NOT NULL DEFAULT '{}');
      CREATE INDEX edges_src_type_idx ON edges(src, type);
      CREATE INDEX edges_dst_type_idx ON edges(dst, type);
    `);

    db.prepare("INSERT INTO nodes (id, type, label) VALUES (?, ?, ?)").run(
      "49076000",
      "joint",
      "Knee joint structure",
    );
    db.prepare("INSERT INTO nodes (id, type, label) VALUES (?, ?, ?)").run(
      "719442003",
      "joint",
      "Structure of left knee joint",
    );
    db.prepare("INSERT INTO edges (src, dst, type) VALUES (?, ?, ?)").run(
      "719442003",
      "49076000",
      "part_of",
    );

    const child = db
      .prepare("SELECT dst FROM edges WHERE src = ? AND type = ?")
      .get("719442003", "part_of") as { dst: string };

    expect(child.dst).toBe("49076000");

    const joints = db
      .prepare("SELECT COUNT(*) AS n FROM nodes WHERE type = ?")
      .get("joint") as { n: number };
    expect(joints.n).toBe(2);

    db.close();
  });
});

describe("U1 scaffold — Carbon tokens", () => {
  it("globals.css carries the verbatim Carbon accent token", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const css = readFileSync(
      fileURLToPath(new URL("../app/globals.css", import.meta.url)),
      "utf8",
    );
    // The ember accent and its rgb triple must be present verbatim.
    expect(css).toContain("--accent: #e83a35;");
    expect(css).toContain("--accent-rgb: 232, 58, 53;");
    // The @theme alias references the token via var() (never retyped hex).
    expect(css).toContain("--color-accent: var(--accent);");
  });
});
