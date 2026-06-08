/**
 * One-shot catalog expansion (U5). Appends a large set of well-known exercises to
 * docs/source-assessment/data/exercises.json in the EXACT existing schema.
 *
 * Guarantees:
 *   - Every label string is drawn from the canonical vocabulary already in the
 *     file (no casing/whitespace drift → no forked concept nodes).
 *   - Deterministic UUIDv5-style ids derived from the name (re-running is
 *     idempotent and never collides with the hand-authored existing ids).
 *   - Every required field present, correctly typed.
 *   - Skips any name that already exists (append-only, no mutation of existing).
 *
 * Run once: `node scripts/expand-catalog.mjs`. Not part of the app runtime.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const FILE = fileURLToPath(
  new URL("../docs/source-assessment/data/exercises.json", import.meta.url),
);

/** Deterministic id from a name (stable across runs; distinct namespace prefix). */
function idFor(name) {
  const h = createHash("sha1").update(`coachos-exercise:${name}`).digest("hex");
  // Shape it like a uuid so it reads consistently with the existing ids.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// Canonical vocabulary (verified against the existing 50 entries). New entries
// MUST use only these strings for their taxonomy so they wire into existing nodes.
const MG = {
  biceps: "biceps", calves: "calves", chest: "chest", core: "core",
  deltoids: "deltoids", forearms: "forearms", glutes: "glutes",
  hamstrings: "hamstrings", hipAdductors: "hip adductors", hipFlexors: "hip flexors",
  lats: "lats", lowerBack: "lower back", middleBack: "middle back",
  obliques: "obliques", quads: "quads", rotatorCuff: "rotator cuff",
  traps: "traps", triceps: "triceps", upperBack: "upper back",
};
const J = {
  ankle: "ankle", cervical: "cervical spine", elbow: "elbow", hip: "hip",
  knee: "knee", lumbar: "lumbar spine", shoulder: "shoulder",
  thoracic: "thoracic spine", wrist: "wrist",
};
const P = {
  upperPushH: "upper push - horizontal", upperPushV: "upper push - vertical",
  upperPullH: "upper pull - horizontal", upperPullV: "upper pull - vertical",
  squat: "lower push - squat", splitSquat: "lower push - split squat",
  lunge: "lower push - lunge", stepUp: "lower push - step-up",
  calfRaise: "lower push - calf raise", hipLift: "lower pull - hip lift",
  abduction: "lower - abduction", adduction: "lower - adduction",
  antiExt: "core - anti-extension", antiRot: "core - anti-rotation",
  antiLat: "core - anti-lateral flexion", coreFlex: "core - flexion",
  coreRot: "core - rotation", coreExt: "core - extension", carry: "core - carry",
  armsAcc: "arms - accessory", legsAcc: "legs - accessory",
  shouldersAcc: "shoulders - accessory", isometric: "isometric",
  mobilityDyn: "mobility - dynamic", mobilityStat: "mobility - static",
  cardio: "cardio", plyo: "cardio - plyometric", totalBody: "total body",
};
const E = {
  dumbbell: "Dumbbell", kettlebell: "Kettlebell", barbell: "Barbell",
  ezbar: "EZ Bar", plate: "Plate", rack: "Rack", flatBench: "Flat Bench",
  inclineBench: "Adjustable Bench - Incline", cable: "Cable Resistance Machine",
  band: "Resistance Band - Loop", bandHandles: "Resistance Band - With Handles",
  miniband: "Miniband", pullupBar: "Pull-Up Bar", box: "Box", wall: "Wall",
  yogaMat: "Yoga Mat", medBall: "Medicine Ball", stabilityBall: "Stability Ball",
  suspension: "Suspension Trainer", jumpRope: "Jump Rope", slantBoard: "Slant Board",
};

/** Build one entry. eq=[] means bodyweight. */
function ex(name, mg, j, pat, eq, opts = {}) {
  return {
    id: idFor(name),
    name,
    muscle_groups: mg,
    joints_loaded: j,
    movement_patterns: pat,
    equipment_required: eq,
    is_bilateral: opts.bilateral ?? true,
    side: opts.side ?? null,
    priority_tier: 2,
    is_reps: opts.isReps ?? true,
    is_duration: opts.isDuration ?? false,
    supports_weight: opts.supportsWeight ?? eq.length > 0,
    estimated_rep_duration: opts.dur ?? 0.4,
    bilateral_pair_id: null,
  };
}

const NEW = [
  // ── Bodyweight strength (feasible for everyone) ──────────────────────────────
  ex("Push-Up", [MG.chest, MG.triceps, MG.core], [J.shoulder, J.elbow], [P.upperPushH], []),
  ex("Wide-Grip Push-Up", [MG.chest, MG.deltoids], [J.shoulder, J.elbow], [P.upperPushH], []),
  ex("Diamond Push-Up", [MG.triceps, MG.chest], [J.elbow, J.shoulder], [P.upperPushH], []),
  ex("Decline Push-Up", [MG.chest, MG.deltoids, MG.triceps], [J.shoulder, J.elbow], [P.upperPushH], [E.box]),
  ex("Pike Push-Up", [MG.deltoids, MG.triceps], [J.shoulder, J.elbow], [P.upperPushV], []),
  ex("Bodyweight Squat", [MG.quads, MG.glutes], [J.knee, J.hip], [P.squat], []),
  ex("Bodyweight Reverse Lunge", [MG.quads, MG.glutes, MG.hamstrings], [J.knee, J.hip], [P.lunge], []),
  ex("Bodyweight Forward Lunge", [MG.quads, MG.glutes], [J.knee, J.hip], [P.lunge], []),
  ex("Walking Lunge", [MG.quads, MG.glutes, MG.hamstrings], [J.knee, J.hip], [P.lunge], []),
  ex("Glute Bridge", [MG.glutes, MG.hamstrings], [J.hip], [P.hipLift], []),
  ex("Single-Leg Glute Bridge", [MG.glutes, MG.hamstrings], [J.hip], [P.hipLift], [], { bilateral: false }),
  ex("Hip Thrust", [MG.glutes, MG.hamstrings], [J.hip], [P.hipLift], [E.flatBench]),
  ex("Bird Dog", [MG.core, MG.glutes, MG.lowerBack], [J.lumbar, J.hip], [P.antiRot], [E.yogaMat]),
  ex("Dead Bug", [MG.core], [J.lumbar], [P.antiExt], [E.yogaMat]),
  ex("Forearm Plank", [MG.core], [J.lumbar], [P.antiExt], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Side Plank", [MG.obliques, MG.core], [J.lumbar], [P.antiLat], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, bilateral: false, side: "left_side", dur: 30 }),
  ex("Hollow Body Hold", [MG.core], [J.lumbar], [P.antiExt], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 20 }),
  ex("Mountain Climber", [MG.core, MG.hipFlexors], [J.hip, J.shoulder], [P.coreFlex], [], { isReps: false, isDuration: true, supportsWeight: false, dur: 20 }),
  ex("Superman Hold", [MG.lowerBack, MG.glutes], [J.lumbar], [P.coreExt], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 20 }),
  ex("Calf Raise", [MG.calves], [J.ankle], [P.calfRaise], []),
  ex("Single-Leg Calf Raise", [MG.calves], [J.ankle], [P.calfRaise], [], { bilateral: false }),
  ex("Wall Sit", [MG.quads, MG.glutes], [J.knee, J.hip], [P.isometric], [E.wall], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Step-Up", [MG.quads, MG.glutes], [J.knee, J.hip], [P.stepUp], [E.box], { bilateral: false }),
  ex("Lateral Lunge", [MG.glutes, MG.quads, MG.hipAdductors], [J.knee, J.hip], [P.lunge], []),
  ex("Bodyweight Good Morning", [MG.hamstrings, MG.glutes, MG.lowerBack], [J.hip], [P.hipLift], []),
  ex("Hip Adduction (Side-Lying)", [MG.hipAdductors], [J.hip], [P.adduction], [E.yogaMat], { bilateral: false }),
  ex("Fire Hydrant", [MG.glutes], [J.hip], [P.abduction], [E.yogaMat], { bilateral: false }),
  ex("Bear Crawl", [MG.core, MG.deltoids], [J.shoulder, J.hip], [P.totalBody], [], { isReps: false, isDuration: true, supportsWeight: false, dur: 20 }),
  ex("Inchworm Walkout", [MG.core, MG.hamstrings], [J.shoulder, J.lumbar], [P.totalBody], []),
  ex("Reverse Crunch", [MG.core], [J.lumbar], [P.coreFlex], [E.yogaMat]),
  ex("Bicycle Crunch", [MG.obliques, MG.core], [J.lumbar], [P.coreRot], [E.yogaMat]),

  // ── Dumbbell (feasible for Jordan) ───────────────────────────────────────────
  ex("Dumbbell Goblet Squat", [MG.quads, MG.glutes], [J.knee, J.hip], [P.squat], [E.dumbbell]),
  ex("Dumbbell Romanian Deadlift", [MG.hamstrings, MG.glutes, MG.lowerBack], [J.hip], [P.hipLift], [E.dumbbell]),
  ex("Dumbbell Reverse Lunge", [MG.quads, MG.glutes, MG.hamstrings], [J.knee, J.hip], [P.lunge], [E.dumbbell]),
  ex("Dumbbell Walking Lunge", [MG.quads, MG.glutes], [J.knee, J.hip], [P.lunge], [E.dumbbell]),
  ex("Dumbbell Step-Up", [MG.quads, MG.glutes], [J.knee, J.hip], [P.stepUp], [E.dumbbell, E.box], { bilateral: false }),
  ex("Dumbbell Bench Press", [MG.chest, MG.triceps, MG.deltoids], [J.shoulder, J.elbow], [P.upperPushH], [E.dumbbell, E.flatBench]),
  ex("Dumbbell Incline Bench Press", [MG.chest, MG.deltoids], [J.shoulder, J.elbow], [P.upperPushH], [E.dumbbell, E.inclineBench]),
  ex("Dumbbell Floor Press", [MG.chest, MG.triceps], [J.shoulder, J.elbow], [P.upperPushH], [E.dumbbell, E.yogaMat]),
  ex("Dumbbell Overhead Press", [MG.deltoids, MG.triceps], [J.shoulder, J.elbow], [P.upperPushV], [E.dumbbell]),
  ex("Dumbbell Arnold Press", [MG.deltoids, MG.triceps], [J.shoulder, J.elbow], [P.upperPushV], [E.dumbbell]),
  ex("Dumbbell Lateral Raise", [MG.deltoids], [J.shoulder], [P.shouldersAcc], [E.dumbbell]),
  ex("Dumbbell Front Raise", [MG.deltoids], [J.shoulder], [P.shouldersAcc], [E.dumbbell]),
  ex("Dumbbell Rear Delt Fly", [MG.deltoids, MG.upperBack, MG.rotatorCuff], [J.shoulder], [P.shouldersAcc], [E.dumbbell]),
  ex("Single-Arm Dumbbell Row", [MG.lats, MG.middleBack, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.dumbbell, E.flatBench], { bilateral: false }),
  ex("Dumbbell Bent-Over Row", [MG.lats, MG.middleBack, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.dumbbell]),
  ex("Chest-Supported Dumbbell Row", [MG.middleBack, MG.lats, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.dumbbell, E.inclineBench]),
  ex("Dumbbell Pullover", [MG.lats, MG.chest], [J.shoulder], [P.upperPullV], [E.dumbbell, E.flatBench]),
  ex("Dumbbell Bicep Curl", [MG.biceps], [J.elbow], [P.armsAcc], [E.dumbbell]),
  ex("Dumbbell Hammer Curl", [MG.biceps, MG.forearms], [J.elbow], [P.armsAcc], [E.dumbbell]),
  ex("Dumbbell Concentration Curl", [MG.biceps], [J.elbow], [P.armsAcc], [E.dumbbell, E.flatBench], { bilateral: false }),
  ex("Dumbbell Overhead Tricep Extension", [MG.triceps], [J.elbow], [P.armsAcc], [E.dumbbell]),
  ex("Dumbbell Skull Crusher", [MG.triceps], [J.elbow], [P.armsAcc], [E.dumbbell, E.flatBench]),
  ex("Dumbbell Kickback", [MG.triceps], [J.elbow], [P.armsAcc], [E.dumbbell], { bilateral: false }),
  ex("Dumbbell Shrug", [MG.traps, MG.upperBack], [J.shoulder], [P.shouldersAcc], [E.dumbbell]),
  ex("Dumbbell Farmer Carry", [MG.forearms, MG.traps, MG.core], [J.shoulder], [P.carry], [E.dumbbell], { isReps: false, isDuration: true, dur: 30 }),
  ex("Dumbbell Suitcase Carry", [MG.obliques, MG.forearms, MG.core], [J.shoulder], [P.carry], [E.dumbbell], { isReps: false, isDuration: true, bilateral: false, side: "left_side", dur: 30 }),
  ex("Dumbbell Bulgarian Split Squat", [MG.quads, MG.glutes], [J.knee, J.hip], [P.splitSquat], [E.dumbbell, E.flatBench], { bilateral: false }),
  ex("Dumbbell Wood Chop", [MG.obliques, MG.core], [J.lumbar, J.shoulder], [P.coreRot], [E.dumbbell], { bilateral: false }),
  ex("Dumbbell Side Bend", [MG.obliques], [J.lumbar], [P.antiLat], [E.dumbbell], { bilateral: false, side: "left_side" }),
  ex("Dumbbell Calf Raise", [MG.calves], [J.ankle], [P.calfRaise], [E.dumbbell]),
  ex("Dumbbell Sumo Squat", [MG.glutes, MG.quads, MG.hipAdductors], [J.knee, J.hip], [P.squat], [E.dumbbell]),
  ex("Dumbbell Single-Leg RDL", [MG.hamstrings, MG.glutes], [J.hip], [P.hipLift], [E.dumbbell], { bilateral: false }),

  // ── Kettlebell (feasible for Jordan) ─────────────────────────────────────────
  ex("Kettlebell Swing", [MG.glutes, MG.hamstrings, MG.core], [J.hip], [P.hipLift], [E.kettlebell]),
  ex("Kettlebell Goblet Squat", [MG.quads, MG.glutes], [J.knee, J.hip], [P.squat], [E.kettlebell]),
  ex("Kettlebell Romanian Deadlift", [MG.hamstrings, MG.glutes], [J.hip], [P.hipLift], [E.kettlebell]),
  ex("Kettlebell Single-Arm Press", [MG.deltoids, MG.triceps], [J.shoulder, J.elbow], [P.upperPushV], [E.kettlebell], { bilateral: false }),
  ex("Kettlebell Single-Arm Row", [MG.lats, MG.middleBack, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.kettlebell], { bilateral: false }),
  ex("Kettlebell Racked Carry", [MG.core, MG.forearms], [J.shoulder], [P.carry], [E.kettlebell], { isReps: false, isDuration: true, bilateral: false, dur: 30 }),
  ex("Kettlebell Reverse Lunge", [MG.quads, MG.glutes], [J.knee, J.hip], [P.lunge], [E.kettlebell]),
  ex("Kettlebell Halo", [MG.deltoids, MG.core], [J.shoulder], [P.shouldersAcc], [E.kettlebell]),
  ex("Kettlebell Single-Leg Deadlift", [MG.hamstrings, MG.glutes], [J.hip], [P.hipLift], [E.kettlebell], { bilateral: false }),
  ex("Kettlebell Suitcase Deadlift", [MG.glutes, MG.hamstrings, MG.lowerBack], [J.hip], [P.hipLift], [E.kettlebell]),

  // ── Resistance band (Jordan owns loop bands) ────────────────────────────────
  ex("Band Pull-Apart", [MG.upperBack, MG.deltoids, MG.rotatorCuff], [J.shoulder], [P.upperPullH], [E.band]),
  ex("Band Lateral Walk", [MG.glutes], [J.hip], [P.abduction], [E.miniband]),
  ex("Band Glute Kickback", [MG.glutes], [J.hip], [P.hipLift], [E.miniband], { bilateral: false }),
  ex("Band Face Pull", [MG.upperBack, MG.rotatorCuff, MG.deltoids], [J.shoulder], [P.upperPullH], [E.bandHandles]),
  ex("Band Bicep Curl", [MG.biceps], [J.elbow], [P.armsAcc], [E.bandHandles]),
  ex("Band Tricep Pushdown", [MG.triceps], [J.elbow], [P.armsAcc], [E.bandHandles]),
  ex("Band Good Morning", [MG.hamstrings, MG.glutes], [J.hip], [P.hipLift], [E.band]),
  ex("Band Monster Walk", [MG.glutes, MG.hipAdductors], [J.hip], [P.abduction], [E.miniband]),

  // ── Barbell (gym; will be equipment-excluded for Jordan — good coverage) ─────
  ex("Barbell Back Squat", [MG.quads, MG.glutes], [J.knee, J.hip], [P.squat], [E.barbell, E.rack, E.plate]),
  ex("Barbell Front Squat", [MG.quads, MG.glutes, MG.core], [J.knee, J.hip], [P.squat], [E.barbell, E.rack, E.plate]),
  ex("Barbell Romanian Deadlift", [MG.hamstrings, MG.glutes, MG.lowerBack], [J.hip], [P.hipLift], [E.barbell, E.plate]),
  ex("Barbell Conventional Deadlift", [MG.hamstrings, MG.glutes, MG.lowerBack, MG.traps], [J.hip, J.knee], [P.hipLift], [E.barbell, E.plate]),
  ex("Barbell Bench Press", [MG.chest, MG.triceps, MG.deltoids], [J.shoulder, J.elbow], [P.upperPushH], [E.barbell, E.rack, E.plate, E.flatBench]),
  ex("Barbell Overhead Press", [MG.deltoids, MG.triceps], [J.shoulder, J.elbow], [P.upperPushV], [E.barbell, E.rack, E.plate]),
  ex("Barbell Bent-Over Row", [MG.lats, MG.middleBack, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.barbell, E.plate]),
  ex("Barbell Hip Thrust", [MG.glutes, MG.hamstrings], [J.hip], [P.hipLift], [E.barbell, E.plate, E.flatBench]),
  ex("Barbell Glute Bridge", [MG.glutes, MG.hamstrings], [J.hip], [P.hipLift], [E.barbell, E.plate]),
  ex("EZ Bar Bicep Curl", [MG.biceps], [J.elbow], [P.armsAcc], [E.ezbar]),
  ex("EZ Bar Skull Crusher", [MG.triceps], [J.elbow], [P.armsAcc], [E.ezbar, E.flatBench]),

  // ── Cable / machine (gym) ────────────────────────────────────────────────────
  ex("Cable Row", [MG.middleBack, MG.lats, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.cable]),
  ex("Cable Lat Pulldown", [MG.lats, MG.biceps], [J.shoulder, J.elbow], [P.upperPullV], [E.cable]),
  ex("Cable Tricep Pushdown", [MG.triceps], [J.elbow], [P.armsAcc], [E.cable]),
  ex("Cable Bicep Curl", [MG.biceps], [J.elbow], [P.armsAcc], [E.cable]),
  ex("Cable Pallof Press", [MG.core, MG.obliques], [J.lumbar], [P.antiRot], [E.cable], { bilateral: false }),
  ex("Cable Wood Chop", [MG.obliques, MG.core], [J.lumbar, J.shoulder], [P.coreRot], [E.cable], { bilateral: false }),
  ex("Cable Face Pull", [MG.upperBack, MG.rotatorCuff], [J.shoulder], [P.upperPullH], [E.cable]),

  // ── Pull-up bar / suspension ─────────────────────────────────────────────────
  ex("Pull-Up", [MG.lats, MG.biceps, MG.middleBack], [J.shoulder, J.elbow], [P.upperPullV], [E.pullupBar]),
  ex("Chin-Up", [MG.biceps, MG.lats], [J.shoulder, J.elbow], [P.upperPullV], [E.pullupBar]),
  ex("Hanging Knee Raise", [MG.core, MG.hipFlexors], [J.lumbar, J.hip], [P.coreFlex], [E.pullupBar]),
  ex("Suspension Row", [MG.middleBack, MG.lats, MG.biceps], [J.shoulder, J.elbow], [P.upperPullH], [E.suspension]),
  ex("Suspension Push-Up", [MG.chest, MG.triceps, MG.core], [J.shoulder, J.elbow], [P.upperPushH], [E.suspension]),

  // ── Plyometric / conditioning ────────────────────────────────────────────────
  ex("Box Jump", [MG.quads, MG.glutes, MG.calves], [J.knee, J.hip, J.ankle], [P.plyo], [E.box]),
  ex("Broad Jump", [MG.glutes, MG.quads, MG.hamstrings], [J.hip, J.knee], [P.plyo], []),
  ex("Skater Jump", [MG.glutes, MG.quads], [J.knee, J.hip], [P.plyo], []),
  ex("High Knees", [MG.hipFlexors, MG.calves], [J.hip, J.ankle], [P.cardio], [], { isReps: false, isDuration: true, supportsWeight: false, dur: 20 }),
  ex("Burpee", [MG.chest, MG.quads, MG.core], [J.shoulder, J.knee, J.hip], [P.plyo], []),
  ex("Jump Rope - Double-Under", [MG.calves, MG.forearms], [J.ankle, J.wrist], [P.cardio], [E.jumpRope], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Medicine Ball Slam", [MG.core, MG.lats, MG.deltoids], [J.shoulder, J.lumbar], [P.plyo], [E.medBall]),
  ex("Medicine Ball Rotational Throw", [MG.obliques, MG.core], [J.lumbar, J.shoulder], [P.coreRot], [E.medBall, E.wall], { bilateral: false }),

  // ── Mobility / stretch ───────────────────────────────────────────────────────
  ex("Cat-Cow", [MG.lowerBack, MG.core], [J.thoracic, J.lumbar], [P.mobilityDyn], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Hip Flexor Stretch", [MG.hipFlexors, MG.quads], [J.hip], [P.mobilityStat], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, bilateral: false, dur: 30 }),
  ex("Standing Hamstring Stretch", [MG.hamstrings], [J.hip], [P.mobilityStat], [], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Thoracic Rotation Stretch", [MG.middleBack, MG.obliques], [J.thoracic], [P.mobilityDyn], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, bilateral: false, dur: 20 }),
  ex("Child's Pose", [MG.lats, MG.lowerBack], [J.shoulder, J.lumbar], [P.mobilityStat], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Downward Dog", [MG.hamstrings, MG.calves, MG.deltoids], [J.shoulder, J.hip], [P.mobilityStat], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("90/90 Hip Switch", [MG.hipFlexors, MG.glutes], [J.hip], [P.mobilityDyn], [E.yogaMat], { isReps: false, isDuration: true, supportsWeight: false, dur: 30 }),
  ex("Ankle Dorsiflexion Stretch", [MG.calves], [J.ankle], [P.mobilityStat], [E.wall], { isReps: false, isDuration: true, supportsWeight: false, bilateral: false, dur: 30 }),
];

const existing = JSON.parse(readFileSync(FILE, "utf8"));
const existingNames = new Set(existing.map((e) => e.name.toLowerCase()));
const existingIds = new Set(existing.map((e) => e.id));

const toAppend = [];
for (const e of NEW) {
  if (existingNames.has(e.name.toLowerCase())) continue; // append-only, no dup names
  if (existingIds.has(e.id)) throw new Error(`id collision for ${e.name}`);
  toAppend.push(e);
}

const out = [...existing, ...toAppend];
writeFileSync(FILE, JSON.stringify(out, null, 2) + "\n");
console.log(`appended ${toAppend.length} exercises; catalog now ${out.length}`);
