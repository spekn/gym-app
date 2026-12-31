// Run with `node tests/sessions.cjs` (Node 22 or later and Chrome or Edge; nothing to install).
// Uses a temporary browser profile, so it never touches real workouts. Set CHROME_PATH if the browser isn't found.
// Set SHOTS to a folder to save screenshots. All workouts here are made up.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
const guide = { exercises: [{ id: 'x', name_en: 'Dumbbell Goblet Squat<u>', instructions_en: ['<img src=x onerror="window.hacked=1">Squat'] }] };

function connect(url) {
  const ws = new WebSocket(url), waiting = new Map(), listeners = [];
  let id = 0;
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (!d.id) return listeners.forEach(l => l(d));
    const w = waiting.get(d.id); waiting.delete(d.id);
    d.error ? w.reject(Error(d.error.message)) : w.resolve(d.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  return new Promise((resolve, reject) => { ws.onopen = () => resolve({ send, on: l => listeners.push(l), close: () => ws.close() }); ws.onerror = () => reject(Error('Could not connect to the browser')); });
}

async function newPage(cdp, base) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => cdp.send(m, p, sessionId), dialogs = [], errors = [];
  cdp.on(d => {
    if (d.sessionId !== sessionId) return;
    if (d.method === 'Page.javascriptDialogOpening') { dialogs.push(d.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Fetch.requestPaused') send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(JSON.stringify(guide)).toString('base64') });
  });
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Emulation.setFocusEmulationEnabled', { enabled: true }), send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.getItem('form-selected-workout') || localStorage.setItem('form-selected-workout', 'full-body'); } catch {}" }), send('Fetch.enable', { patterns: [{ urlPattern: 'https://exercise-dataset.com/*' }] })]);
  const page = {
    dialogs, errors,
    async run(fn, ...args) {
      const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async until(fn, ...args) { for (let i = 0; i < 100; i++) { if (await page.run(fn, ...args).catch(() => false)) return; await sleep(40); } throw Error('Timed out: ' + fn + JSON.stringify(args)); },
    size: (width, height = 812) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    async open(file) { await send('Page.navigate', { url: base + file }); await page.until(f => document.readyState === 'complete' && location.pathname.endsWith(f) && (f !== '/' || (typeof loading !== 'undefined' && !loading && workout.length > 0)), file); },
    // Real mouse and keyboard input, so focus and hit testing behave as they do for a person.
    async click(selector) {
      const p = await page.run(s => { const e = document.querySelector(s); if (!e) return null; const r0 = e.getBoundingClientRect(); if (r0.top < 60 || r0.bottom > innerHeight - 140) e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, hit: e.contains(document.elementFromPoint(x, y)) }; }, selector);
      assert(p, 'Missing: ' + selector); assert(p.hit, 'Covered by something else: ' + selector);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    },
    async type(selector, text) { if (selector) await page.click(selector); await send('Input.insertText', { text }); },
    async shot(name) { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); }
  };
  await page.size(375);
  return page;
}

const card = i => `#exercises > :nth-child(${i + 1})`;
const tick = (i, k) => `${card(i)} .done[data-set="${k}"]`;
const field = (i, k, f) => `${card(i)} input[data-set="${k}"][data-f="${f}"]`;
const names = p => p.run(() => workout.map(e => e.name));
const sets = (p, i) => p.run(n => workout[n].sets.map(s => `${s.reps}x${s.weight}${s.done ? '*' : ''}`).join(' '), i);
const stored = p => p.run(() => JSON.parse(localStorage.getItem('form-training-v1')));
const text = (p, s) => p.run(q => document.querySelector(q).textContent, s);
const menu = async (p, i, act) => { await p.click(`${card(i)} [data-act="menu"]`); await p.click(`${card(i)} .pop [data-act="${act}"]`); };
const choose = async (p, id) => { await p.run(v => { selector.value = v; selector.onchange(); }, id); await p.until(v => !loading && activeId === v, id); };
const importFile = (p, content, input = '#backup-file') => p.run((c, q) => { const d = new DataTransfer(); d.items.add(new File([c], 'backup.json')); const f = document.querySelector(q); f.files = d.files; f.dispatchEvent(new Event('change')); }, content, input);
const action = '#session-action', toast = '#toast-text';

const tests = {
  async logging(p) {
    await p.open('/');
    assert.equal(await text(p, action), 'Start workout');
    await p.click(action);
    // Finishing with nothing ticked explains itself on screen.
    await p.click(action);
    assert.match(await text(p, toast), /Tick at least one set/);
    assert(await p.run(() => { const r = document.querySelector('#toast').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }));
    // A new weight follows to later matching sets, with two decimals or a comma.
    await p.type(field(0, 0, 'weight'), '21,25');
    await p.click(tick(0, 0));
    assert.equal(await sets(p, 0), '10x21.25* 10x21.25 10x21.25');
    await p.type(field(0, 2, 'weight'), '25');
    await p.click(tick(0, 1));
    assert.equal(await sets(p, 0), '10x21.25* 10x21.25* 10x25');
    // A rejected number is put back and does not tick the set.
    await p.type(field(0, 2, 'reps'), '0');
    await p.click(tick(0, 2));
    assert.equal(await sets(p, 0), '10x21.25* 10x21.25* 10x25');
    assert.match(await text(p, toast), /whole number/);
    // Removing a set can be undone, ticks included.
    await p.click(`${card(0)} [data-act="less"]`);
    assert.equal(await sets(p, 0), '10x21.25* 10x21.25*');
    await p.click('#undo');
    assert.equal(await sets(p, 0), '10x21.25* 10x21.25* 10x25');
    // Finished exercises fold when the next one starts, and the tapped row stays put.
    await p.click(tick(0, 2));
    assert.equal(await p.run(() => workout[0].collapsed), false);
    await p.run(s => { document.querySelector(s).scrollIntoView({ block: 'center' }); }, tick(1, 0));
    const before = await p.run(s => document.querySelector(s).getBoundingClientRect().top, tick(1, 0));
    await p.click(tick(1, 0));
    assert.equal(await p.run(() => workout[0].collapsed), true);
    const after = await p.run(s => [document.querySelector(s).getBoundingClientRect().top, scrollY], tick(1, 0));
    assert(Math.abs(after[0] - before) < 2 || after[1] === 0, 'The tapped row moved');
    assert.equal(await p.run(() => document.activeElement.dataset.k), 't0');
    assert.equal(await text(p, '#count'), '4 of 21 sets');
    await p.shot('workout');
    // An unfinished workout survives closing the app.
    await p.open('/');
    assert.equal(await text(p, '#count'), '4 of 21 sets');
    await p.click(action);
    assert.match(p.dialogs.at(-1), /4 of 21 sets ticked[^]*Assisted push ups/);
    assert.equal((await stored(p)).history.length, 1);
    // Next time starts from last time, keeping the sets that were skipped.
    assert.equal(await sets(p, 0), '10x21.25 10x21.25 10x25');
    assert.equal(await sets(p, 1), '10x0 10x0 10x0');
    await p.shot('before-start');
    await p.click(action);
    assert.equal(await text(p, '#count'), '0 of 21 sets');
  },
  async beforeStartAndMenu(p) {
    await p.open('/');
    // Numbers changed before Start are the ones it uses, even when there is history.
    await p.click(action); await p.click(tick(0, 0)); await p.click(action);
    await p.click(`${card(0)} [data-act="open"]`);
    await p.type(field(0, 0, 'weight'), '50');
    await p.click(`${card(0)} .cols`);
    await p.click(action);
    assert.equal(await sets(p, 0), '10x50 10x50 10x50');
    // Discarding leaves history alone.
    await p.click('details.more summary'); await p.click('#discard');
    assert.equal(await text(p, action), 'Start workout');
    assert.equal((await stored(p)).history.length, 1);
    await p.click(action);
    // Rename, then switch back to the original name and undo.
    await menu(p, 0, 'rename');
    await p.shot('rename');
    await p.type(null, 'Front squat'); await p.click('#sheet-body .main');
    assert.equal((await names(p))[0], 'Front squat');
    await p.click(tick(0, 0));
    await menu(p, 0, 'switch');
    const options = await p.run(() => [...document.querySelectorAll('.pick b')].map(b => b.textContent));
    assert.deepEqual(options, ['Front squat', 'Goblet squat', 'Dumbbell front squat', 'Kettlebell goblet squat']);
    await p.shot('switch');
    await p.click('.pick:nth-of-type(2)');
    assert.equal((await names(p))[0], 'Goblet squat');
    await p.click('#undo');
    assert.equal((await names(p))[0], 'Front squat');
    assert.match(await sets(p, 0), /^\S+\*/);
    // Reorder from the menu, which stays open; tapping elsewhere closes it.
    await menu(p, 0, 'down');
    assert.equal((await names(p))[1], 'Front squat');
    assert.equal(await p.run(() => menu), 1);
    await p.click('.brand');
    assert.equal(await p.run(() => menu), -1);
    // Guide text from outside is shown as text.
    await p.until(() => repdb.length === 1);
    await p.run(() => { workout[0].name = 'Goblet squat'; });
    await p.click(`${card(0)} [data-act="guide"]`); await sleep(100);
    assert.equal(await p.run(() => window.hacked), undefined);
    assert.match(await text(p, '.guide h3'), /<u>/);
    assert.match(await text(p, '.guide li'), /<img/);
  },
  async history(p) {
    await p.open('/');
    const glute = (await names(p)).indexOf('Glute bridge');
    await p.click(action);
    await p.type(field(glute, 0, 'weight'), '35'); await p.click(tick(glute, 0)); await p.click(action);
    // The same exercise shares history across workouts; an alternative has its own.
    await choose(p, 'lower');
    assert.match(await sets(p, 2), /^6x35 /);
    await p.click(action);
    await menu(p, 2, 'switch'); await p.click('.pick:nth-of-type(2)');
    assert.equal((await names(p))[2], 'Cable kickbacks');
    assert.match(await sets(p, 2), /^8x0 /);
    await menu(p, 2, 'history');
    assert.match(await text(p, '#sheet-body'), /No finished workouts/);
    await p.click('#sheet-close'); await p.run(() => hideToast());
    await menu(p, 2, 'switch'); await p.click('.pick:nth-of-type(2)');
    await p.type(field(2, 0, 'weight'), '99'); await p.click(`${card(2)} .cols`);
    await menu(p, 2, 'history'); await p.shot('history'); await p.click('[data-use="0"]');
    assert.equal(await sets(p, 2), '6x35');
    await p.click('#undo');
    assert.match(await sets(p, 2), /^6x99 /);
    // A renamed alternative keeps its old ID but must not take over the other exercise's values.
    assert.deepEqual(await p.run(() => {
      const entry = (name, weight, startedAt) => ({ startedAt, exercises: [{ id: 'lower-2', exerciseId: 'exercise-cable-kickbacks', name, sets: [{ reps: 10, weight, done: true }] }] });
      const saved = db; db = { ...db, history: [entry('Leg extension', 25, '2026-01-01T10:00:00Z'), entry('Cable kickbacks', 23, '2026-01-02T10:00:00Z')] };
      const latest = name => historyFor({ id: 'lower-2', exerciseId: 'exercise-cable-kickbacks', name }).map(h => h.exercise.sets[0].weight);
      const r = [latest('Leg extension'), latest('Cable kickbacks')]; db = saved; return r;
    }), [[25], [23]]);
  },
  async storageAndBackup(p) {
    await p.open('/');
    await p.click(action); await p.click(tick(0, 0));
    // A failed save says so and does not finish the workout.
    await p.run(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
    await p.click(action);
    assert.equal(await text(p, action), 'Finish workout');
    assert.match(await text(p, '#status'), /Not saved/);
    await p.run(() => { Storage.prototype.setItem = window.realSet; localStorage.setItem('form-muscles-v1', '{"goblet squat":["quad"]}'); });
    await p.click(action);
    await p.click(action); await p.click(tick(1, 0));
    const backup = await p.run(async () => { let blob; const real = URL.createObjectURL; URL.createObjectURL = b => { blob = b; return real(b); }; HTMLAnchorElement.prototype.click = () => {}; document.querySelector('#export-backup').onclick(); URL.createObjectURL = real; return blob.text(); });
    const before = await stored(p);
    await importFile(p, '{"version":1}');
    await p.until(() => /not a valid backup/.test(document.querySelector('#toast-text').textContent));
    assert.deepEqual(await stored(p), before);
    await p.run(() => localStorage.clear()); await p.open('/');
    await importFile(p, backup);
    await p.until(() => document.querySelector('#toast-text').textContent === 'Backup imported.');
    const now = await stored(p);
    assert.deepEqual([now.history.length, !!now.drafts['full-body']], [1, true]);
    assert.equal(await p.run(() => localStorage.getItem('form-muscles-v1')), '{"goblet squat":["quad"]}');
    assert.equal(await text(p, '#count'), '1 of 21 sets');
    // Old undated values are kept, without inventing history or ticks.
    await p.run(async () => { localStorage.clear(); const t = await (await fetch('workouts/full-body.json')).json(); localStorage.setItem('form-workout-full-body-v2', JSON.stringify(t.exercises.map((e, i) => ({ id: 'full-body-' + i, name: e.name, sets: e.sets.map(s => ({ ...s, weight: 17.5, done: true })) })))); });
    await p.open('/');
    assert.equal(await sets(p, 0), '10x17.5 10x17.5 10x17.5');
    await p.click(action);
    assert.equal(await sets(p, 0), '10x17.5 10x17.5 10x17.5');
    assert.equal((await stored(p)).history.length, 0);
    // Unreadable data is never overwritten.
    await p.run(() => localStorage.setItem('form-training-v1', '{broken')); await p.open('/');
    assert(await p.run(() => document.querySelector('#session-action').disabled));
    assert.equal(await p.run(() => localStorage.getItem('form-training-v1')), '{broken');
  },
  async progress(p) {
    await p.open('/progress.html');
    assert.match(await text(p, '#empty'), /No finished workouts yet/);
    const ago = d => new Date(Date.now() - d * 864e5).toISOString();
    const session = (d, w, row) => ({ id: 's' + d, workoutId: 'upper', name: 'Upper', startedAt: ago(d), finishedAt: ago(d), exercises: [['Bench press', w], ['Cable row', row], ['Sit up', 0], ['Mystery move', 5]].map(([name, weight], i) => ({ id: 'upper-' + i, exerciseId: 'e' + i, name, sets: [1, 2, 3].map(() => ({ reps: 10, weight, done: name !== 'Sit up' })) })) });
    const data = { version: 1, history: [session(35, 20, 30), session(21, 24, 30), session(7, 24, 24)], drafts: {}, plans: {} };
    await p.run(d => localStorage.setItem('form-training-v1', JSON.stringify(d)), data);
    await p.open('/progress.html');
    const groups = () => p.run(() => [...document.querySelectorAll('#groups h2')].map(h => h.textContent + ': ' + [...h.parentNode.nextSibling.querySelectorAll('b')].map(b => b.textContent).join(', ')));
    assert.deepEqual(await groups(), ['Down: Cable row', 'Stronger: Bench press', 'Same strength: Mystery move']);
    assert.match(await text(p, '#groups'), /Bench press▲ Clear progress\+5% per week/);
    assert.match(await text(p, '#groups'), /Never ticked: Sit up/);
    await p.shot('progress');
    await p.click('#parts .tile:nth-child(7)');
    assert.deepEqual(await groups(), ['Stronger: Bench press']);
    assert.match(await text(p, '#part-rate'), /Chest: based on 1 exercise/);
    await p.click('#groups .row');
    assert.match(await text(p, '.why'), /Best set 10 × 24 kg, was 10 × 20 kg on/);
    await p.shot('detail');
    await p.run(() => { document.querySelector('.link[aria-expanded]').click(); });
    await p.click('.tag:nth-child(1)');
    assert.equal(await p.run(() => localStorage.getItem('form-muscles-v1')), '{"bench press":["shoulder","tricep","chest"]}');
    await p.click('#close-detail');
    await p.run(() => { const r = document.querySelector('#range'); r.value = '28'; r.dispatchEvent(new Event('change')); });
    assert.match(await text(p, '#groups'), /same strength|Holding steady/i);
    // A backup can be viewed without changing this device.
    const before = await p.run(() => JSON.stringify(localStorage));
    await importFile(p, JSON.stringify({ format: 'form-training-backup', version: 1, data: { ...data, history: data.history.slice(0, 1) } }), '#file');
    await p.until(() => !document.querySelector('#banner').hidden);
    assert.equal(await p.run(() => JSON.stringify(localStorage)), before);
    assert.deepEqual(JSON.parse(JSON.parse(before)['form-training-v1']), data);
  },
  async block(p) {
    await p.open('/');
    for (const day of ['day-c', 'day-b', 'day-a']) {
      await choose(p, day); await p.click(action);
      assert.equal(await text(p, '#count'), '0 of 21 sets');
      // Every exercise opens its own instructions with a picture.
      const bad = await p.run(() => { workout.forEach(e => { e.guideOpen = true; }); render(); return [...document.querySelectorAll('.card')].filter(c => c.querySelectorAll('.guide li').length < 3 || !c.querySelector('.poses img, .poses svg')).map(c => c.innerText); });
      assert.deepEqual(bad, []);
      assert(await p.run(() => document.documentElement.scrollWidth <= innerWidth));
      await p.run(() => { workout.forEach(e => { e.guideOpen = false; }); render(); });
    }
    // Holds are logged in seconds, without a weight.
    const hold = (await names(p)).indexOf('Tuck L-sit hold');
    assert.equal(await text(p, card(hold) + ' .cols'), 'Seconds');
    assert.equal(await p.run(s => document.querySelectorAll(s).length, card(hold) + ' input'), 3);
    await p.click(`${card(hold)} [data-act="guide"]`); await p.shot('guide');
    await p.click(`${card(hold)} [data-act="guide"]`);
    await p.type(field(hold, 0, 'reps'), '12'); await p.click(tick(hold, 0));
    await menu(p, hold, 'switch'); await p.click('.pick:nth-of-type(2)');
    assert.equal(await text(p, card(hold) + ' .cols'), 'Seconds per side');
    await p.click('#undo');
    assert.equal(await text(p, card(hold) + ' .cols'), 'Seconds');
    await p.click(action); await p.open('/');
    assert.match(await text(p, card(hold)), /12, 10, 10 s/);
    // Measurements: one per day, kept in the backup.
    await p.open('/progress.html');
    assert.match(await text(p, '#groups'), /Tuck L-sit hold/);
    await p.click('#checks .tile:nth-child(1)');
    for (const value of ['14', '12,5']) { await p.type('#check-value', value); await p.click('.measure .main'); }
    await p.shot('measure');
    assert.equal(await p.run(() => document.querySelectorAll('#detail .log').length), 1);
    await p.click('#close-detail');
    assert.match(await text(p, '#checks'), /Forward fold12.5 cmMeasured/);
    await p.run(() => { const c = JSON.parse(localStorage.getItem('form-checks-v1')); c.fold.unshift({ date: '2026-01-01T10:00:00.000Z', value: 20 }); localStorage.setItem('form-checks-v1', JSON.stringify(c)); });
    await p.open('/progress.html');
    assert.match(await text(p, '#checks'), /▲ Better, was 20 cm/);
    await p.run(() => document.querySelector('#checks').scrollIntoView({ block: 'end' })); await p.shot('checks');
    await p.open('/');
    const backup = await p.run(async () => { let blob; const real = URL.createObjectURL; URL.createObjectURL = b => { blob = b; return real(b); }; HTMLAnchorElement.prototype.click = () => {}; document.querySelector('#export-backup').onclick(); URL.createObjectURL = real; return blob.text(); });
    await p.run(() => localStorage.removeItem('form-checks-v1'));
    await importFile(p, backup);
    await p.until(() => document.querySelector('#toast-text').textContent === 'Backup imported.');
    assert.equal(await p.run(() => JSON.parse(localStorage.getItem('form-checks-v1')).fold.length), 2);
  },
  async notes(p) {
    const write = async (i, value) => { await p.click(`${card(i)} [data-k="note"]`); await p.run(() => document.querySelector('#note-text').select()); if (value) await p.type(null, value); else await p.run(() => { document.querySelector('#note-text').value = ''; }); await p.click('#sheet-body .main'); };
    const note = i => p.run(n => workout[n].note, i);
    await p.open('/'); await choose(p, 'day-a');
    // A note written before Start is kept, survives reopening, and can be undone.
    await p.click(`${card(2)} [data-act="open"]`); await write(2, 'Red band');
    await p.click(action); await p.open('/');
    assert.equal(await note(2), 'Red band');
    assert.match(await text(p, card(2) + ' .note'), /Note: Red band/);
    await write(2, 'Blue <b>band</b> & knee'); await p.click('#undo');
    assert.equal(await note(2), 'Red band');
    await p.click(tick(2, 0)); await p.shot('note');
    // Notes belong to one exercise: switching starts without one.
    await menu(p, 2, 'switch'); await p.click('.pick:nth-of-type(2)');
    assert.equal(await note(2), ''); await p.click('#undo');
    await p.click(action);
    // Next time it is filled in; changing it leaves the old workout alone.
    assert.match(await text(p, card(2)), /5, 5, 5 reps · Red band/);
    await p.click(action); await write(2, 'Blue <b>band</b> & knee');
    assert.match(await text(p, card(2) + ' .note'), /Blue <b>band<\/b> & knee/);
    await menu(p, 2, 'history');
    assert.match(await text(p, '#sheet-body'), /Note: Red band/);
    await p.click('[data-use="0"]'); assert.equal(await note(2), 'Red band'); await p.click('#undo');
    await p.click(tick(2, 0)); await p.click(action);
    assert.deepEqual((await stored(p)).history.map(h => h.exercises[2].note), ['Red band', 'Blue <b>band</b> & knee']);
    // Clearing removes it for next time.
    await p.click(action); await write(2, ''); assert.equal(await p.run(s => document.querySelector(s), card(2) + ' .note'), null);
    await p.open('/progress.html');
    await p.run(() => { [...document.querySelectorAll('.row')].find(r => /pull-up/.test(r.textContent)).click(); });
    assert.match(await text(p, '#detail'), /Note: Blue <b>band<\/b> & knee[^]*Note: Red band/); await p.shot('note-progress');
  },
  async addAndRemove(p) {
    const add = async (name, isNew) => { await p.click('#add-exercise'); await p.type('#find', name); await p.click(isNew ? '#new-add' : '#add-list .pick'); };
    const count = () => p.run(() => workout.length);
    await p.open('/'); await choose(p, 'day-a');
    const original = await names(p);
    // Removing can be undone, and lasts after reopening.
    await menu(p, 1, 'remove'); assert.equal(await count(), 6);
    await p.click('#undo'); assert.deepEqual(await names(p), original);
    await menu(p, 1, 'remove'); await p.open('/');
    assert.deepEqual(await names(p), original.filter((_, i) => i !== 1));
    // Exercises from other workouts bring their own way of counting.
    await p.until(() => library.size === 6);
    await add('crow'); assert.equal((await names(p)).at(-1), 'Crow pose hold');
    assert.equal(await text(p, card(6) + ' .cols'), 'Seconds');
    await p.shot('added');
    await p.click('#undo'); assert.equal(await count(), 6);
    await add('crow');
    // A new exercise, with a name that must be shown as text.
    await p.click('#add-exercise'); await p.shot('add-sheet');
    await p.type('#find', 'dead lift'); assert.equal(await p.run(() => document.querySelector('#new').hidden), false);
    await p.run(() => { document.querySelector('#find').value = ''; }); await p.type('#find', 'deadlifts');
    assert.match(await text(p, '#add-list'), /Already in this workout/); assert(await p.run(() => document.querySelector('#new').hidden));
    await p.run(() => { document.querySelector('#find').value = ''; }); await p.type('#find', 'Wall <b>hang</b>');
    await p.click('.kinds label:nth-child(1)'); await p.click('.kinds label:nth-child(2)'); await p.shot('add-new'); await p.click('#new-add');
    assert.equal(await text(p, card(7) + ' .name b'), 'Wall <b>hang</b>');
    assert.match(await text(p, card(7) + ' .cols'), /Seconds per side/);
    // Both work during a workout too, and survive reopening.
    await p.click(action); await p.type(field(7, 0, 'reps'), '25'); await p.type(field(7, 0, 'weight'), '4'); await p.click(tick(7, 0));
    await p.click(tick(0, 0)); await menu(p, 0, 'remove');
    assert.match(p.dialogs.at(-1), /Remove Deadlift\? 1 ticked set/);
    await p.open('/');
    assert.equal(await sets(p, 6), '25x4* 10x4 10x4'); assert.equal(await count(), 7);
    await menu(p, 6, 'up'); assert.equal((await names(p))[5], 'Wall <b>hang</b>');
    await p.click(action);
    const saved = await stored(p);
    assert.deepEqual([saved.history[0].exercises.length, saved.plans['day-a'].length], [7, 7]);
    await p.open('/'); assert.equal(await sets(p, 5), '25x4 10x4 10x4');
    assert.match(await text(p, card(5)), /25, 10, 10 s × 4 kg/);
    // A removed exercise returns to its own place in the template, with its alternatives and its last values.
    await menu(p, 0, 'remove'); await p.click('#add-exercise');
    assert.match(await text(p, '#add-list'), /^Removed from Day ADeadlift[^]*Standing one-arm[^]*Assisted pull-ups[^]*Other exercises/);
    await p.click('#sheet-close'); await add('assisted pull');
    assert.deepEqual(await p.run(() => [workout.at(-1).id, workout.at(-1).alternatives.length]), ['day-a-2', 1]);
    // Something only done elsewhere can be added with its history.
    await choose(p, 'upper'); await add('wall');
    assert.equal((await sets(p, await count() - 1)).split(' ')[0], '25x4');
    // Names are kept through a backup file, and other workouts are untouched.
    const backup = await p.run(async () => { let blob; const real = URL.createObjectURL; URL.createObjectURL = b => { blob = b; return real(b); }; HTMLAnchorElement.prototype.click = () => {}; document.querySelector('#export-backup').onclick(); URL.createObjectURL = real; return blob.text(); });
    await p.run(() => localStorage.clear()); await p.open('/'); await importFile(p, backup);
    await p.until(() => document.querySelector('#toast-text').textContent === 'Backup imported.');
    await choose(p, 'upper'); assert.equal((await names(p)).at(-1), 'Wall <b>hang</b>');
    await choose(p, 'lower'); assert.equal(await count(), 8);
    // The last exercise can't be removed.
    await p.run(() => { workout.splice(1); render(); }); await p.click(`${card(0)} [data-act="menu"]`);
    assert(await p.run(() => document.querySelector('[data-act="remove"]').disabled));
    await p.open('/progress.html'); assert.match(await text(p, '#groups'), /Wall <b>hang<\/b>/);
    for (const width of [320, 375]) {
      await p.size(width); await p.open('/'); await p.click('#add-exercise'); await p.type('#find', 'zz');
      assert.deepEqual(await p.run(() => [document.querySelector('#sheet').scrollWidth > document.querySelector('#sheet').clientWidth, [...document.querySelectorAll('#sheet button, #sheet label, #find')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).length]), [false, 0]);
    }
  },
  async layout(p) {
    const check = async where => {
      const r = await p.run(() => ({ wide: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('button,select,.set input,.tab,summary')].filter(e => e.offsetParent && !e.matches('.chev')).map(e => [e.className || e.id || e.tagName, e.getBoundingClientRect()]).filter(([, b]) => b.height < 43.5 || b.width < 43.5).map(([n, b]) => `${n} ${b.width}x${b.height}`) }));
      assert(r.wide <= 0, `${where} scrolls sideways by ${r.wide}`); assert.deepEqual(r.small, [], `${where} has small touch targets`);
    };
    for (const width of [320, 375, 1280]) {
      await p.size(width); await p.run(() => { try { localStorage.clear(); } catch {} }); await p.open('/'); await check(`Workouts before start at ${width}`);
      await choose(p, 'lower'); await p.click(action); await check(`Workouts at ${width}`);
      if (width === 375) assert(await p.run(() => document.documentElement.scrollHeight) < 2500, 'The workout page has grown');
      if (width === 1280) await p.shot('workout-desktop');
      await choose(p, 'day-a'); await p.click(action); await check(`Day A at ${width}`); if (width === 320) await p.shot('day-a-320');
      await choose(p, 'lower');
      // The last exercise's menu opens fully in view.
      await p.run(() => scrollTo(0, 1e6)); await p.click(`${card(7)} [data-act="menu"]`);
      assert(await p.run(() => { const r = document.querySelector('.pop').getBoundingClientRect(); return r.top >= 52 && r.bottom <= document.querySelector('.bar').getBoundingClientRect().top; }), 'Menu is cut off');
      await p.click('.brand'); await p.click(tick(0, 0)); await p.click(action); await p.open('/progress.html'); await check(`Progress at ${width}`);
    }
  }
};

(async () => {
  assert(chrome, 'Chrome or Edge not found. Set CHROME_PATH.');
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname, file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'form-test-'));
  const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
  let cdp, failed = 0;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !(fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(50);
    const [port, ws] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
    cdp = await connect(`ws://127.0.0.1:${port}${ws}`);
    // Each test has its own storage, so they can run at the same time.
    await Promise.all(Object.entries(tests).map(async ([name, test]) => {
      const page = await newPage(cdp, `http://127.0.0.1:${server.address().port}`);
      try { await test(page); assert.deepEqual(page.errors, []); console.log('PASS', name); }
      catch (error) { failed++; console.error('FAIL', name, error.stack, page.errors); await page.shot('FAIL-' + name).catch(() => {}); }
    }));
  } finally {
    await cdp?.send('Browser.close').catch(() => {}); cdp?.close(); server.close(); browser.kill();
    await sleep(300); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
