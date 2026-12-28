// Progress scoring, kept free of page code so it can be tested with Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProgressMetrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PARTS = ['shoulder', 'bicep', 'tricep', 'abs', 'back', 'chest', 'quad', 'hamstring', 'glute', 'calves', 'flexibility'];

  // Changes within this fraction count as no real change (one rep is worth roughly 3%).
  const THRESHOLD = 0.05;
  // A second workout this much stronger than the first means the first was finding a weight.
  const EASY_START = 1.5;
  // Shorter spans turn one good or bad day into a huge weekly rate.
  const MIN_WEEKS = 2;
  const WEEK = 7 * 864e5;

  // Only the main movers: a muscle that merely assists is left out on purpose.
  // First match wins, so specific names come before general ones.
  const RULES = [
    // Stretches under load say nothing about how strong a muscle is, so they get their own group.
    [/jefferson|\bfold\b|lunge hold|straddle|cossack|pullover|arm lift|deep (dumbbell fly|push up hold)|stretch/, ['flexibility']],
    [/crow pose|handstand/, ['shoulder']],
    [/leg extension|sissy squat/, ['quad']],
    [/(leg|hamstring|nordic) curl/, ['hamstring']],
    [/calf|calves/, ['calves']],
    [/leg raise|leg lift|\b[lv] sit\b|knee raise|sit up|crunch|\bab\b|plank|twist|chop|side (dip|bend)|suitcase|farmer|dead bug|hollow|around the world/, ['abs']],
    [/renegade/, ['back', 'abs']],
    [/glute|hip thrust|kickback.*cable|cable kickback|abduct/, ['glute']],
    [/tricep|skull|push ?down|kickback/, ['tricep']],
    [/romanian|\brdl\b|deadlift|good morning/, ['hamstring', 'glute']],
    [/squat|lunge|step up|leg press/, ['quad', 'glute']],
    [/lateral raise|front raise|rear delt|face pull|reverse fly/, ['shoulder']],
    [/shoulder press|overhead press|military|landmine.*press|arnold/, ['shoulder', 'tricep']],
    [/\bfly\b|flye|pec deck/, ['chest']],
    [/push up|bench|chest press|incline.*press|decline.*press|\bdip\b/, ['chest', 'tricep']],
    [/\brow\b|pull ?down|pull up|chin up/, ['back', 'bicep']],
    [/curl/, ['bicep']]
  ];

  const words = name => String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // Singular form, so "Sit up" and "Sit ups" are the same exercise.
  const exerciseKey = name => words(name).split(' ').map(w => w.length > 2 && /[^s]s$/.test(w) ? w.slice(0, -1) : w).join(' ');

  function defaultParts(name) {
    const text = words(name) + ' | ' + exerciseKey(name);
    const rule = RULES.find(([pattern]) => pattern.test(text));
    return rule ? rule[1].slice() : [];
  }

  function validTags(tags) {
    return !!tags && typeof tags === 'object' && !Array.isArray(tags) &&
      Object.values(tags).every(list => Array.isArray(list) && list.every(p => PARTS.includes(p)));
  }

  const partsFor = (name, tags) => {
    const key = exerciseKey(name);
    return tags && Object.prototype.hasOwnProperty.call(tags, key) ? tags[key] : defaultParts(name);
  };

  // Epley. Only comparable with the same person's scores on the same exercise.
  const setScore = set => set.weight * (1 + set.reps / 30);

  const noteOf = e => typeof e.note === 'string' ? e.note.trim().slice(0, 200) : '';

  // Grouped by visible name: renamed exercises keep their old exerciseId, so IDs can mix two exercises.
  function groupExercises(history) {
    const groups = new Map();
    [...history].sort((a, b) => a.startedAt.localeCompare(b.startedAt)).forEach(session => {
      session.exercises.forEach(e => {
        const key = exerciseKey(e.name);
        if (!groups.has(key)) groups.set(key, { key, name: e.name, logs: [] });
        const group = groups.get(key);
        group.name = e.name;
        group.seconds = e.seconds === true;
        group.logs.push({ date: session.startedAt, workout: session.name, sets: e.sets.filter(s => s.done), planned: e.sets.length, note: noteOf(e) });
      });
    });
    return [...groups.values()];
  }

  function analyse(group) {
    let entries = group.logs.filter(l => l.sets.length);
    const bodyweight = !entries.some(l => l.sets.some(s => s.weight > 0));
    // A set without weight cannot be scored alongside weighted ones.
    if (!bodyweight) entries = entries.filter(l => l.sets.some(s => s.weight > 0));
    const points = entries.map(l => {
      const reps = l.sets.reduce((n, s) => n + s.reps, 0);
      const load = bodyweight ? reps : l.sets.reduce((n, s) => n + s.reps * s.weight, 0);
      return {
        date: l.date, workout: l.workout, sets: l.sets, planned: l.planned, note: l.note, reps, load,
        loadPerSet: load / l.sets.length,
        strength: bodyweight ? Math.max(...l.sets.map(s => s.reps)) : Math.max(...l.sets.map(setScore))
      };
    });
    let missed = 0;
    for (let i = group.logs.length - 1; i >= 0 && !group.logs[i].sets.length; i--) missed++;

    const result = { key: group.key, name: group.name, seconds: !!group.seconds, bodyweight, points, missed, baseIndex: 0, verdict: 'none', direction: 'none' };
    if (!points.length) return result;
    if (points.length < 2) return { ...result, verdict: 'new' };

    const easyStart = points.length > 2 && !bodyweight && points[1].strength > points[0].strength * EASY_START;
    const baseIndex = easyStart ? 1 : 0;
    const base = points[baseIndex], last = points[points.length - 1];
    // Without weights, compare reps on the same scale as weighted sets: the body weight cancels out.
    const strengthChange = bodyweight
      ? (1 + last.strength / 30) / (1 + base.strength / 30) - 1
      : last.strength / base.strength - 1;
    const weeks = (Date.parse(last.date) - Date.parse(base.date)) / WEEK;
    const weeklyChange = weeks >= MIN_WEEKS ? strengthChange / weeks : null;
    const loadChange = last.load / base.load - 1;
    // Fewer ticked sets may just be missed ticks, so then judge load per set.
    const fewerSets = last.sets.length < base.sets.length;
    const judgedLoad = fewerSets ? last.loadPerSet / base.loadPerSet - 1 : loadChange;
    // One bodyweight rep is a large percentage, so ask for two. A held time is rougher: three seconds.
    const enough = !bodyweight || Math.abs(last.strength - base.strength) >= (group.seconds ? 3 : 2);
    const s = !enough || Math.abs(strengthChange) <= THRESHOLD ? 0 : Math.sign(strengthChange);
    const l = Math.abs(judgedLoad) <= THRESHOLD ? 0 : Math.sign(judgedLoad);

    let verdict, direction;
    if (s < 0) { verdict = 'down'; direction = 'down'; }
    else if (s > 0) { verdict = l > 0 ? 'clear' : l < 0 ? 'stronger-less' : 'stronger'; direction = 'up'; }
    else { verdict = l > 0 ? 'more-work' : l < 0 ? 'less-work' : 'steady'; direction = 'flat'; }

    // One good day is not a trend: the workout before must also have beaten the starting point.
    const previous = points[points.length - 2];
    if (s > 0 && previous.strength <= base.strength * (1 + THRESHOLD)) { verdict = 'early'; direction = 'early'; }

    const previousBest = Math.max(...points.slice(0, -1).map(p => p.strength));
    const provisional = s > 0 && last.strength > previousBest * (1 + THRESHOLD);
    return { ...result, baseIndex, easyStart, strengthChange, weeks, weeklyChange, loadChange, fewerSets, moreSets: last.sets.length > base.sets.length, verdict, direction, provisional };
  }

  // Middle weekly rate, so one exercise that started very light cannot carry a whole body part.
  function weeklyRate(results) {
    const rates = results.map(r => r.weeklyChange).filter(Number.isFinite).sort((a, b) => a - b);
    const n = rates.length;
    return { rate: n ? (rates[(n - 1) >> 1] + rates[n >> 1]) / 2 : null, used: n, skipped: results.length - n };
  }

  // "8, 8, 7 × 12 kg" when the weight is the same, otherwise each set in full.
  function formatSets(sets, seconds) {
    const s = seconds ? ' s' : '';
    const kg = w => String(Math.round(w * 100) / 100);
    if (sets.every(s => !s.weight)) return sets.map(s => s.reps).join(', ') + (s || ' reps');
    if (sets.every(s => s.weight === sets[0].weight)) return `${sets.map(s => s.reps).join(', ')}${s} × ${kg(sets[0].weight)} kg`;
    return sets.map(x => `${x.reps}${s} × ${kg(x.weight)}`).join(', ') + ' kg';
  }

  // Things that ticked sets cannot show. Measured now and then on the Progress page.
  const CHECKS = [
    { id: 'fold', name: 'Forward fold', unit: 'cm', better: -1, how: 'Stand on the floor with straight legs and fold forward. Measure from your fingertips to the floor. Touching the floor is 0.' },
    { id: 'straddle', name: 'Straddle', unit: 'cm', better: 1, how: 'Sit tall with straight legs as wide as you can. Measure the distance between your heels.' },
    { id: 'overhead', name: 'Arms overhead', unit: 'cm', better: -1, how: 'Stand with your back, head and hips against a wall. Raise straight arms overhead without arching your back. Measure from your thumbs to the wall. Touching it is 0.' },
    { id: 'lsit', name: 'Tuck L-sit', unit: 's', better: 1, how: 'Time your longest hold, arms locked and both feet off the floor.' },
    { id: 'crow', name: 'Crow pose', unit: 's', better: 1, how: 'Time your longest hold with both feet off the floor.' },
    { id: 'pullup', name: 'Pull-up help', unit: 'kg', better: -1, how: 'On the assisted pull-up machine, find the least help you need for 5 clean reps. No help is 0.' }
  ];
  const validChecks = data => !!data && typeof data === 'object' && !Array.isArray(data) && Object.values(data).every(list => Array.isArray(list) &&
    list.every(x => x && typeof x.date === 'string' && Number.isFinite(Date.parse(x.date)) && Number.isFinite(x.value) && x.value >= 0 && x.value <= 1000));

  return { PARTS, noteOf, CHECKS, validChecks, formatSets, weeklyRate, THRESHOLD, exerciseKey, defaultParts, partsFor, validTags, setScore, groupExercises, analyse };
});
