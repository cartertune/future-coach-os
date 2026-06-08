/**
 * One-shot data migration (M1 + M4): tag every catalog entry with a `tier`
 * ("core" = the original 50, "expanded" = everything else) and append the
 * running + cardio endurance suite (tier: "expanded").
 *
 * Idempotent: re-running re-tags by index and skips already-present run names.
 * Run once: `node scripts/add-tiers-and-running.mjs`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const FILE = fileURLToPath(
  new URL("../docs/source-assessment/data/exercises.json", import.meta.url),
);

const CORE_COUNT = 50; // entries 0..49 are the original hand-authored catalog

/** Deterministic uuid-shaped id from a name (same scheme as expand-catalog.mjs). */
function idFor(name) {
  const h = createHash("sha1").update(`coachos-exercise:${name}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// The running + cardio suite, authored with honest impact taxonomy:
//  - high-impact running carries "cardio - plyometric" + loads ankle/knee/hip so a
//    knee-injured member's safety filter flags it;
//  - easy/recovery runs + walk are locomotion without the plyometric impact tag;
//  - machine cardio is non-impact ("cardio"/"total body" only).
// Equipment labels Rowing Erg / Stationary Bike / Elliptical / Assault Bike /
// Treadmill are NEW machines (no casing drift on existing labels).
const RAW_RUNNING = [
  ["Easy Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio"], [], { reps:false, dur:1800 }],
  ["Recovery Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio"], [], { reps:false, dur:1500 }],
  ["Long Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:false, dur:5400 }],
  ["Tempo Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:false, dur:1500 }],
  ["Threshold Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:false, dur:1200 }],
  ["Progression Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:false, dur:2400 }],
  ["Interval Run (Track Repeats)", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:true, dur:90 }],
  ["Fartlek Run", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:false, dur:2400 }],
  ["Hill Repeats", ["quads","glutes","hamstrings","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:true, dur:45 }],
  ["Strides", ["quads","hamstrings","glutes","calves","hip flexors","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio - plyometric","cardio"], [], { reps:true, dur:20 }],
  // machine cardio — non-impact
  ["Rowing Erg - Steady", ["quads","hamstrings","glutes","lats","middle back","core"], ["knee","hip"], ["cardio","total body"], ["Rowing Erg"], { reps:false, dur:1200 }],
  ["Rowing Erg - Intervals", ["quads","hamstrings","glutes","lats","middle back","core"], ["knee","hip"], ["cardio","total body"], ["Rowing Erg"], { reps:false, dur:90 }],
  ["Stationary Bike - Steady", ["quads","hamstrings","glutes","calves"], ["knee","hip"], ["cardio"], ["Stationary Bike"], { reps:false, dur:1200 }],
  ["Stationary Bike - Intervals", ["quads","hamstrings","glutes","calves"], ["knee","hip"], ["cardio"], ["Stationary Bike"], { reps:false, dur:60 }],
  ["Elliptical - Steady", ["quads","hamstrings","glutes","calves","core"], ["ankle","knee","hip"], ["cardio"], ["Elliptical"], { reps:false, dur:1200 }],
  ["Assault Bike Intervals", ["quads","hamstrings","glutes","deltoids","lats","core"], ["knee","hip","shoulder"], ["cardio","total body"], ["Assault Bike"], { reps:false, dur:30 }],
  ["Treadmill Walk - Incline", ["quads","glutes","hamstrings","calves","core"], ["ankle","knee","hip"], ["cardio - locomotion","cardio"], ["Treadmill"], { reps:false, dur:1200 }],
];

function runEntry([name, mg, j, pat, eq, opts]) {
  return {
    id: idFor(name),
    name,
    muscle_groups: mg,
    joints_loaded: j,
    movement_patterns: pat,
    equipment_required: eq,
    is_bilateral: true,
    side: null,
    priority_tier: 2,
    is_reps: opts.reps,
    is_duration: true,
    supports_weight: false,
    estimated_rep_duration: opts.dur,
    bilateral_pair_id: null,
    tier: "expanded",
  };
}

const data = JSON.parse(readFileSync(FILE, "utf8"));

// 1) Tag tier by index (idempotent — overwrites any prior tier).
data.forEach((e, i) => {
  e.tier = i < CORE_COUNT ? "core" : "expanded";
});

// 2) Append running/cardio (skip names already present).
const present = new Set(data.map((e) => e.name.toLowerCase()));
const ids = new Set(data.map((e) => e.id));
let appended = 0;
for (const raw of RAW_RUNNING) {
  const entry = runEntry(raw);
  if (present.has(entry.name.toLowerCase())) continue;
  if (ids.has(entry.id)) throw new Error(`id collision for ${entry.name}`);
  data.push(entry);
  appended++;
}

writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
const core = data.filter((e) => e.tier === "core").length;
const expanded = data.filter((e) => e.tier === "expanded").length;
console.log(
  `tagged tiers (core=${core}, expanded=${expanded}); appended ${appended} running/cardio; total ${data.length}`,
);
