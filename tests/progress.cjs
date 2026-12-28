// Run with `node tests/progress.cjs`. All workouts here are made up.
const assert = require('node:assert/strict');
const M = require('../progress-metrics.js');

const session = (date, name, sets, exerciseId = 'x') => ({
  name: 'Test', startedAt: date + 'T10:00:00.000Z', finishedAt: date + 'T11:00:00.000Z',
  exercises: [{ name, exerciseId, sets: sets.map(([reps, weight, done = true]) => ({ reps, weight, done })) }]
});
const run = (...workouts) => M.analyse(M.groupExercises(workouts.map((sets, i) => session(`2026-01-${10 + i}`, 'Lift', sets)))[0]);
const three = (reps, weight) => [[reps, weight], [reps, weight], [reps, weight]];

// Weight up but reps collapsing is not progress.
assert.equal(run(three(10, 10), three(3, 11)).verdict, 'down');
assert.equal(run(three(10, 10), three(8, 12), three(8, 12)).verdict, 'stronger');
assert.equal(run(three(10, 10), three(10, 12), three(10, 12)).verdict, 'clear');
// A gain seen only once is not called progress yet.
assert.equal(run(three(10, 10), three(10, 12)).verdict, 'early');
assert.equal(run(three(10, 10), three(8, 12), [[8, 12], [6, 12], [6, 12]]).verdict, 'stronger-less');
assert.equal(run(three(8, 20), three(8, 20)).verdict, 'steady');
assert.equal(run([[10, 20], [8, 20], [8, 20]], three(10, 20)).verdict, 'more-work');
// More load at a much lighter weight is still a drop.
const light = run(three(8, 30), three(15, 20));
assert(light.loadChange > 0);
assert.equal(light.verdict, 'down');
// Missing ticks are not lost work, and unticked workouts are not a drop.
assert.equal(run(three(8, 20), [[8, 20], [8, 20], [8, 20, false]]).verdict, 'steady');
const missed = run(three(8, 20), three(8, 20), [[8, 20, false]]);
assert.equal(missed.missed, 1);
assert.equal(missed.points.length, 2);
// A very light first workout is not the baseline.
const easy = run(three(8, 5), three(8, 20), three(8, 22));
assert(easy.easyStart);
assert(Math.abs(easy.strengthChange - 0.1) < 1e-9);
// New bests stay provisional until repeated.
assert(run(three(8, 20), three(8, 24)).provisional);
assert(!run(three(8, 20), three(8, 24), three(8, 24)).provisional);
// Bodyweight needs two more reps, not one.
assert.equal(run(three(6, 0), [[7, 0], [6, 0], [6, 0]]).direction, 'flat');
assert.equal(run(three(6, 0), three(8, 0), three(8, 0)).verdict, 'clear');
assert.equal(run(three(8, 20)).verdict, 'new');
// 20% over four weeks is 5% per week; under two weeks there is no rate.
const dated = (...list) => M.analyse(M.groupExercises(list.map(([date, sets]) => session(date, 'Lift', sets)))[0]);
assert(Math.abs(dated(['2026-01-01', three(8, 20)], ['2026-01-29', three(8, 24)]).weeklyChange - 0.05) < 1e-9);
assert.equal(dated(['2026-01-01', three(8, 20)], ['2026-01-14', three(8, 24)]).weeklyChange, null);
// Bodyweight reps use the same scale: 5 to 10 reps is +14%, not +100%.
assert(Math.abs(run(three(5, 0), three(10, 0)).strengthChange - 1 / 7) < 1e-9);
// Body parts use the middle rate, so an outlier does not dominate.
const rates = (...list) => M.weeklyRate(list.map(weeklyChange => ({ weeklyChange })));
assert.deepEqual(rates(0.45, 0.05, 0.06, null), { rate: 0.06, used: 3, skipped: 1 });
assert.equal(rates(0.02, 0.04).rate, 0.03);
assert.equal(rates(0, null).rate, 0);
assert.equal(rates(null).rate, null);
assert.equal(M.weeklyRate([{}]).rate, null);
// Shared IDs do not mix exercises; singular and plural names do match.
assert.equal(M.groupExercises([session('2026-01-01', 'Leg extension', three(8, 10)), session('2026-01-02', 'Cable kickbacks', three(8, 20))]).length, 2);
assert.equal(M.groupExercises([session('2026-01-01', 'Sit up', three(8, 0)), session('2026-01-02', 'Sit ups', three(8, 0))]).length, 1);

const parts = {
  'Bench press': 'chest tricep', 'Incline dumbbell press': 'chest tricep', 'Assisted push ups': 'chest tricep',
  'Standing one-arm shoulder press': 'shoulder tricep', 'Half-kneeling one-arm landmine press': 'shoulder tricep',
  'Seated cable row': 'back bicep', 'Single arm lat pulldown': 'back bicep', 'Renegade row': 'back abs',
  'Romanian deadlift': 'hamstring glute', 'Single-leg RDL to knee drive': 'hamstring glute', 'Bulgarian split squat': 'quad glute',
  'Cable step-up': 'quad glute', 'Leg extension (machine)': 'quad', 'Leg curl': 'hamstring', 'Bicep curl': 'bicep',
  'Cable kickbacks': 'glute', 'Tricep kickbacks': 'tricep', 'Glute bridge': 'glute', 'Calf raises': 'calves', 'Leg press': 'quad glute',
  'Ab wheel out': 'abs', 'Sit ups': 'abs', 'Side dips': 'abs', 'Dips': 'chest tricep', 'Russian twists (plated)': 'abs',
  'Plank dumbbell drag': 'abs', 'Uneven farmer march': 'abs', 'Lateral raises': 'shoulder', 'Something new': '',
  'Jefferson curl': 'flexibility', 'Deep push-up hold': 'flexibility', 'Push ups': 'chest tricep', 'Seated leg lifts': 'abs', 'Tuck L-sit hold': 'abs',
  'Crow pose hold': 'shoulder', 'Assisted pull-ups': 'back bicep', 'Belt squat': 'quad glute', 'Incline dumbbell press': 'chest tricep'
};
for (const [name, expected] of Object.entries(parts)) assert.equal(M.defaultParts(name).join(' '), expected, name);
assert.deepEqual(M.partsFor('Bench press', { 'bench press': ['chest'] }), ['chest']);
assert(!M.validTags({ x: ['neck'] }) && !M.validTags(null) && M.validTags({ x: [] }));
// Held times are shown in seconds and need three more to count.
const hold = (...times) => M.analyse(M.groupExercises(times.map((t, i) => { const s = session(`2026-01-${10 + i}`, 'Hold', three(t, 0)); s.exercises[0].seconds = true; return s; }))[0]);
assert.deepEqual([hold(10, 12, 12).direction, hold(10, 15, 15).direction, hold(10, 15).seconds], ['flat', 'up', true]);
assert.equal(M.formatSets([{ reps: 10, weight: 0 }, { reps: 12, weight: 0 }], true), '10, 12 s');
assert.equal(M.formatSets([{ reps: 30, weight: 4 }], true), '30 s × 4 kg');
assert.equal(M.formatSets([{ reps: 8, weight: 4 }, { reps: 8, weight: 5 }]), '8 × 4, 8 × 5 kg');
assert(M.validChecks({ fold: [{ date: '2026-01-01', value: 12 }] }) && !M.validChecks({ fold: [{ date: '2026-01-01', value: -1 }] }) && !M.validChecks(null));
// Every exercise in the three days, and the step up or down from it, has its own instructions.
const guides = require('../exercise-guides.js');
for (const day of ['a', 'b', 'c']) for (const e of require(`../workouts/day-${day}.json`).exercises) {
  assert.equal(e.sets.length, 3, e.name);
  const guide = guides.find(e.name);
  assert(guide && guide.steps.length >= 3 && (guide.rep || guides.DRAWINGS[guide.draw]), e.name);
}
console.log('PASS: progress scoring, missed sets, easy starts, new bests, bodyweight, grouping, body parts');
