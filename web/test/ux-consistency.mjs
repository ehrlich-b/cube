// Measures, for docs/UX.md, how consistent the solvers and pages are over twenty
// fixed scrambles, and how often one published algorithm finishes the last layer.
//
//   node web/test/ux-consistency.mjs [built-site-dir]
//
// The site is the argument, else $UX_SITE, else dist/web. Results go to
// $UX_OUT/consistency.json (default evidence/ux). No server: files are answered
// from disk. An inconsistency is a finding, not a failure: the script exits
// non-zero only when it could not measure.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { apply, finish, invert, isOriented, parse, solved, TOP } from '../library-cube.js';
import { cases as libraryCases } from '../library-data.js';
import { pairCases, layersSolved, slots } from '../library-f2l.js';
import { library as editorNames } from '../masked-library.js';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const site = path.resolve(process.argv[2] ?? process.env.UX_SITE ?? path.join(repo, 'dist/web'));
const out = path.resolve(process.env.UX_OUT ?? path.join(repo, 'evidence/ux'));
const origin = 'http://localhost/cube/';

// Made once with a fixed seed, so they are not picked to look bad.
const SCRAMBLES = [
  "R2 B' D U B U' B2 D2 U2 R D' R2 L2 F B U' B2 L2 B D2 U2 B R2 F2 B",
  "R2 U' B2 U2 B' U R' L2 F' B' U2 D2 F2 L' D2 L2 U2 L' D2 R B2 L' R2 D2 R2",
  "D' B L U2 R' B2 U B' U' B' F D2 U B2 U F2 D2 B U R L' D F R D2",
  "U2 F U' L2 D' B U2 L2 D' F' L F U R B L' F2 L2 B L2 U2 B D2 R U",
  "D2 U' R2 F2 L2 F D2 B2 L2 D L' F2 D B2 D L2 R B' F U' L' F2 D' B F'",
  "F2 D' F D2 B D' U F' R U' B2 U' L B' L' F' D2 L' F2 R F' R' B R2 L2",
  "R F' D2 B D' B U F2 R' L' B' F L B' R2 B2 L2 F' L' U B F U D2 L2",
  "B2 R2 U L2 B2 D2 L2 B' D' R' U2 B' R2 U B2 R' D2 R2 U B2 D2 F2 B R2 F2",
  "D R2 D2 U' B' D U' F B2 R U R U D' B' R' U' L' U' B L F2 D' B F2",
  "U R D2 R L B2 L F2 D L D2 R2 D F' R2 F R L2 B2 F' D B' U' D2 R",
  "B' F2 D' U R' B2 U2 D' R U L' D' L D' R2 U2 R2 L D2 L2 B U L R' U2",
  "F' U R2 U' B R U L D F2 B' U L B2 D R' F2 D2 L U F2 R2 U R D",
  "R2 L U' R2 L F R U B2 U R' F' U2 B2 F2 U L2 R' U L D U2 R2 D' B2",
  "U R2 L2 B' R2 L U2 D F D U2 F2 L2 U' D R' F U2 F2 D2 U B' F2 D' U2",
  "D' U L F L F' D U2 R' B2 F2 R2 B2 L' U F D2 B2 F D U2 B' F' U' F",
  "B L' U' L R' F' R B' D' F R D2 U F' L' R' D2 L B F' R2 F D2 U' L2",
  "U' D R D R2 U B' U F' U2 F2 D F' B U2 B2 D2 F' R B2 U' B' U B2 D'",
  "F2 B' U2 R B2 D' L F L' D2 F2 U2 L2 F B2 D2 U2 F' R' B' F U2 F' B R'",
  "L2 F U B2 D F2 B2 R F2 U F B R2 D' F' B2 L D' B2 R' B' R2 F D' F",
  "F2 L F U2 F2 B2 R' U2 F2 U2 D2 L2 B2 U' F' D' L D2 B2 U2 L' D' L2 R D'",
];
const METHODS = ['kociemba', 'beginner', 'cfop'];

const files = readdirSync(site);
const built = (name, ext) => {
  const found = files.find(file => new RegExp(`^${name}(\\.[0-9a-f]{16})?\\.${ext}$`).test(file));
  if (!found) throw new Error(`No ${name}.${ext} in ${site}`);
  return found;
};

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, timeout: 120000 });
const errors = [];
async function open(file, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(180000);
  page.on('pageerror', error => errors.push(`${page.url()}: ${error.message}`));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(origin)) return route.abort();
    return route.fulfill({ path: path.join(site, url.slice(origin.length).split(/[?#]/)[0] || 'index.html') });
  });
  await page.goto(origin + file);
  return page;
}
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { polling: 50 });

// The hold competitions scramble in, white on top and green in front, is this
// site's hold turned over (x2). The same cube here is the scramble with U and D,
// and F and B, swapped.
const COMPETITION = SCRAMBLES.map(scramble => scramble.replace(/[UDFB]/g, face => ({ U: 'D', D: 'U', F: 'B', B: 'F' })[face]));

// ---- The engine, as the site's own worker calls it ----
const worker = built('worker', 'js');
async function engineRun(scrambles = SCRAMBLES, methods = METHODS) {
  const page = await open('index.html');
  const rows = await page.evaluate(async ({ worker, scrambles, methods }) => {
    const engine = new Worker('./' + worker, { type: 'module' });
    let id = 0;
    const ask = request => new Promise((ok, no) => {
      const i = ++id;
      const hear = ({ data }) => {
        if (data.id !== i || data.type) return;
        engine.removeEventListener('message', hear);
        data.ok ? ok(data.data) : no(new Error(data.error));
      };
      engine.addEventListener('message', hear);
      engine.postMessage({ id: i, revision: 0, request });
    });
    const face = moves => moves.filter(move => !/^[xyz]/.test(move)).length;
    const rows = [];
    for (const scramble of scrambles) {
      const { cfen } = (await ask({ op: 'state', moves: scramble })).state, row = { cfen };
      for (const method of methods) {
        const result = await ask({ op: 'solve', cfen, method });
        row[method] = {
          moves: result.moves, turns: face(result.moves), all: result.moves.length,
          stages: result.stages.map(stage => ({ name: stage.name, cases: stage.cases ?? [], moves: stage.moves, turns: face(stage.moves),
            actions: (stage.actions ?? []).map(action => ({ name: action.name, moves: action.moves })) })),
        };
      }
      const lesson = await ask({ op: 'learn', cfen });
      row.learn = { moves: lesson.moves, turns: face(lesson.moves), all: lesson.moves.length,
        stages: lesson.steps.map(step => ({ name: step.title, moves: step.moves, turns: face(step.moves) })) };
      rows.push(row);
    }
    engine.terminate();
    return rows;
  }, { worker, scrambles, methods });
  await page.context().close();
  return rows;
}

// ---- What the pages show ----
const read = page => page.evaluate(() => {
  const text = id => document.querySelector(id)?.innerText.replace(/\s+/g, ' ').trim() ?? '';
  return {
    title: text('#sequence-title'), count: text('#sequence-count'), receipt: text('#result-moves'),
    checkpoints: [...document.querySelectorAll('#checkpoints button')].map(button => button.textContent),
    cards: [...document.querySelectorAll('#sequence-moves .sequence-stage')].map(card =>
      ({ heading: card.querySelector('h3').textContent, case: card.querySelector('.case-name')?.textContent ?? '' })),
  };
});
async function explorer(scramble, method) {
  const page = await open(built('explorer', 'html'), { reducedMotion: 'reduce' });
  await until(page, () => !document.querySelector('#solve').disabled);
  await page.locator('#algorithm').fill(scramble);
  await page.locator('#run-algorithm').click();
  const turns = scramble.split(' ').length;
  await until(page, n => document.querySelector('#progress').textContent === `${n} / ${n}` && !document.querySelector('#solve').disabled, turns);
  await page.locator('#solve-method').selectOption(method);
  await page.locator('#solve').click();
  await until(page, method => !document.querySelector('#result-receipt').hidden && !document.querySelector('#solve').disabled
    && (method !== 'cfop' || /^CFOP/.test(document.querySelector('#sequence-title').textContent)), method);
  const shown = await read(page);
  await page.context().close();
  return shown;
}
/** All the cubes by CFEN Import, one after another on one Explorer page. */
async function explorerImports(rows) {
  const page = await open(built('explorer', 'html'), { reducedMotion: 'reduce' });
  await until(page, () => !document.querySelector('#import').disabled && !document.querySelector('#solve').disabled);
  const shown = [];
  for (const row of rows) {
    for (const method of METHODS) {
      await page.locator('#cfen').fill(row.cfen);
      await page.locator('#import').click();
      // Solve is already enabled before the import lands, so wait for the cube too.
      await until(page, cfen => cubeExplorer.snapshot().log.states.at(-1) === cfen && document.querySelector('#result-receipt').hidden
        && !document.querySelector('#solve').disabled, row.cfen);
      await page.locator('#solve-method').selectOption(method);
      await page.locator('#solve').click();
      await until(page, method => !document.querySelector('#result-receipt').hidden && !document.querySelector('#solve').disabled
        && (method !== 'cfop' || /^CFOP/.test(document.querySelector('#sequence-title').textContent)), method);
      shown.push({ n: row.n, method, ...await read(page) });
    }
    console.log(`  Explorer: scramble ${row.n} read`);
  }
  await page.context().close();
  return shown;
}
/** The Solver page: turn the scramble in by keyboard, solve, compare, and start the guided lesson. */
async function solverPage(scramble) {
  const page = await open(built('solver', 'html'), { reducedMotion: 'reduce' });
  await until(page, () => ['Demo ready', 'Solved'].includes(document.querySelector('#status').textContent));
  let pressed = 0;
  for (const move of scramble.split(' ')) {
    const key = move.endsWith("'") ? `Shift+${move[0]}` : move[0];
    for (let i = 0; i < (move.endsWith('2') ? 2 : 1); i++) {
      await page.keyboard.press(key);
      pressed++;
      // The first key takes over from the demo and restarts the history at one entry.
      await until(page, length => cubeShowcase.snapshot().history.length === length && !cubeShowcase.snapshot().manualActive, pressed + 1);
    }
  }
  console.log(`  Solver page: ${pressed} keys turned in`);
  await until(page, () => document.querySelector('#status').textContent === 'Ready to solve');
  await page.locator('#solve').click();
  await until(page, () => document.querySelector('#status').textContent === 'Solved' && !cubeShowcase.snapshot().manualActive);
  const solve = await page.evaluate(() => document.querySelector('#moves').textContent);
  await page.locator('[data-compare-start]').click();
  await page.locator('[data-compare-use=beginner]:enabled').waitFor();
  const compare = await page.evaluate(() => [...document.querySelectorAll('[data-compare-method]')].map(section =>
    ({ method: section.dataset.compareMethod, outcome: section.querySelector('[data-compare-outcome]').textContent })));
  // The stage row before a lesson starts names Beginner's stages.
  const practice = await page.evaluate(() => [...document.querySelectorAll('#strategy-stages button')].map(button => button.textContent.replace(/^\s*\d+\s*/, '').trim()));
  // The lesson draws its scramble from Date.now(); hold the clock still for the
  // click so two runs read the same lesson.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => 7;
    try { document.querySelector('#start-guided').click(); } finally { Date.now = now; }
  });
  await until(page, () => document.querySelector('#guided-actions').textContent.trim());
  const guided = await page.evaluate(() => ({ stages: [...document.querySelectorAll('#strategy-stages button')].map(button => button.textContent.replace(/\s+/g, ' ').trim()),
    number: document.querySelector('#stage-number').textContent, title: document.querySelector('#stage-title').textContent }));
  await page.context().close();
  return { solve, compare, practice, guided };
}
/** Each algorithm page's own heading and its short list, for the cases the solves meet. */
async function casePages(ids) {
  const page = await open('index.html');
  const result = {};
  await page.locator('#groups li').first().waitFor({ state: 'attached' });
  for (const id of ids) {
    // Clear what the last case left behind, and wait for the whole list: the page
    // first shows only its common way ("Search 0 more ways"), and adds the others
    // when its file arrives.
    await page.evaluate(id => {
      for (const part of ['#case-name', '#best', '#widen']) document.querySelector(part).textContent = '';
      location.hash = id;
    }, id);
    await until(page, () => document.querySelector('#case-name').textContent && /[1-9][\d,]* more ways/.test(document.querySelector('#widen').textContent)
      && document.querySelector('#best li'));
    result[id] = await page.evaluate(() => ({ name: document.querySelector('#case-name').textContent, about: document.querySelector('#case-about').textContent,
      short: [...document.querySelectorAll('#best li')].map(item => item.dataset.way) }));
  }
  await page.context().close();
  return result;
}

// ---- Ways published on the site, and the one-algorithm finish ----
const engineText = moves => moves.join(' ').replace(/([RUFLDB])w/g, (_, letter) => letter.toLowerCase());
const faceTurns = moves => moves.filter(move => !/^[xyz]/.test(move.name)).length;
/** Turns at either end that only turn the top or the whole cube about it. */
const core = text => text.replace(/\([^)]*\)/g, '').trim().split(/\s+/).join(' ').replace(/^((U|y)(2|')? )+/, '').replace(/( (U|y)(2|')?)+$/, '');
const library = Object.fromEntries(libraryCases.map(c => [c.id, c]));
const waysFile = async id => JSON.parse(await readFile(path.join(repo, 'web/ways', `${id}.json`), 'utf8'));
const lastLayerWays = [];
for (const c of libraryCases.filter(c => c.kind !== 'F2L')) for (const [text, , , ease, known] of await waysFile(c.id))
  // A case page's short list is its common algorithm and the ways marked known.
  lastLayerWays.push({ id: c.id, text, ease, short: !!known || text === parse(c.moves).map(move => move.name).join(' '), moves: parse(text) });

// Tens of thousands of ways times four top turns times forty cubes, so turns are
// kept as permutations of the 54 sticker places: place[i] is where sticker i went.
const HOME = solved();
const spot = sticker => sticker.p.join() + '/' + sticker.n.join();
const PLACE = new Map(HOME.map((sticker, i) => [spot(sticker), i]));
const placesOf = state => Uint8Array.from(state, sticker => PLACE.get(spot(sticker)));
const then = (first, second) => first.map(place => second[place]);
const ROTATIONS = ['', 'x', 'x2', "x'", 'z', "z'"].flatMap(a => ['', 'y', 'y2', "y'"].map(b => `${a} ${b}`.trim()));
const rotations = ROTATIONS.map(turns => placesOf(apply(solved(), parse(turns))));
const centers = HOME.flatMap((sticker, i) => sticker.p.filter(v => v).length === 1 ? [i] : []);
/** The same cube held so the centers are home again. */
function recentred(places) {
  for (const rotation of rotations) { const turned = then(places, rotation); if (centers.every(i => turned[i] === i)) return turned; }
  throw new Error('No grip brings the centers home');
}
const upright = state => { const places = recentred(placesOf(state)); return HOME.map((sticker, i) => ({ ...sticker, p: HOME[places[i]].p, n: HOME[places[i]].n })); };
const layersSolvedAnyGrip = state => layersSolved(upright(state));
const topPlaces = TOP.map(turn => placesOf(apply(solved(), turn)));
const UP = HOME.map(sticker => sticker.n[1] === 1);
const oriented = places => HOME.every((sticker, i) => sticker.home[1] === 1 ? sticker.face !== 'U' || UP[places[i]] : places[i] === i);
const allHome = places => places.every((place, i) => place === i);
for (const way of lastLayerWays) way.places = recentred(placesOf(apply(solved(), way.moves)));

/** Every published way that finishes this cube, with the top turned before and after counted. */
function finishes(state) {
  const found = [], start = placesOf(state), turned = topPlaces.map(top => then(start, top));
  for (const way of lastLayerWays) for (const [b, before] of TOP.entries()) {
    const end = then(turned[b], way.places);
    if (!oriented(end)) continue;
    const a = topPlaces.findIndex(top => allHome(then(end, top)));
    if (a < 0) continue;
    const after = TOP[a];
    found.push({ id: way.id, text: way.text, ease: way.ease, short: way.short,
      shown: [...before.map(m => m.name), way.text, ...after.map(m => m.name)].join(' '), turns: mergedTurns([...before, ...way.moves, ...after].map(m => m.name)) });
  }
  return found;
}
/** Merge neighbouring turns of one layer, as the engine's optimizer does. */
function trim(moves) {
  const out = [];
  for (const move of moves) {
    const layer = move.replace(/[2']$/, ''), quarters = move.endsWith('2') ? 2 : move.endsWith("'") ? 3 : 1, last = out.at(-1);
    if (last?.[0] === layer) { out.pop(); const sum = (last[1] + quarters) % 4; if (sum) out.push([layer, sum]); } else out.push([layer, quarters]);
  }
  return out.map(([layer, quarters]) => layer + ['', '', '2', "'"][quarters]).join(' ');
}

const mergedTurns = moves => trim(moves).split(' ').filter(move => move && !/^[xyz]/.test(move)).length;
function lastLayer(scramble, cfop) {
  const beforeOLL = cfop.stages.filter(stage => !['OLL', 'PLL'].includes(stage.name)).flatMap(stage => stage.moves);
  const state = apply(solved(), parse(`${scramble} ${engineText(beforeOLL)}`));
  if (!layersSolvedAnyGrip(state)) throw new Error(`F2L is not solved after the F2L steps: ${scramble}`);
  const looks = cfop.stages.filter(stage => ['OLL', 'PLL'].includes(stage.name));
  const found = finishes(upright(state));
  const pick = (key, then) => [...found].sort((a, b) => a[key] - b[key] || a[then] - b[then] || a.text.localeCompare(b.text))[0];
  // What a.4 would offer: only a way with fewer turns than two looks, and of
  // those one on a case page's short list first, else the easiest.
  // Both sides are counted with neighbouring turns of one layer merged.
  const twoLookTurns = mergedTurns(looks.flatMap(stage => stage.moves));
  const fewer = found.filter(way => way.turns < twoLookTurns).sort((a, b) => b.short - a.short || a.ease - b.ease || a.turns - b.turns || a.text.localeCompare(b.text));
  return {
    offered: fewer[0] ?? null,
    cases: looks.map(stage => stage.cases[0]?.split(' · ')[0] ?? 'skip'),
    twoLookTurns,
    easiest: pick('ease', 'turns') ?? null, shortest: pick('turns', 'ease') ?? null,
    easiestShortList: found.filter(way => way.short).sort((a, b) => a.ease - b.ease || a.turns - b.turns)[0] ?? null,
  };
}
// ---- Measure ----
const first = await engineRun();
console.log('first run done');
const second = await engineRun();
console.log('second run done, in a new worker');
const held = await engineRun(COMPETITION, ['kociemba', 'cfop']);
const rows = SCRAMBLES.map((scramble, i) => ({ n: i + 1, scramble, ...first[i] }));
const sameTwice = Object.fromEntries([...METHODS, 'learn'].map(method =>
  [method, rows.filter((row, i) => row[method].moves.join(' ') === second[i][method].moves.join(' ')).length]));

const caseIDs = [...new Set(rows.flatMap(row => row.cfop.stages.flatMap(stage => stage.cases.map(name => name.split(' · ')[0])))
  .filter(id => /^(F2L|OLL|PLL)-/.test(id)))];
// An F2L step also has a slot: the pair the insertion solves.
function insertedSlot(before, after) {
  const solvedSlots = slots.filter((_, slot) => slotSolved(after, slot) && !slotSolved(before, slot));
  return solvedSlots[0];
}
function slotSolved(state, slot) {
  const code = slots[slot], x = code[1] === 'R' ? 1 : -1, z = code[0] === 'F' ? 1 : -1;
  return state.filter(s => s.home[1] < 1 && s.home[0] === x && s.home[2] === z).every(s => s.p.join() === s.home.join()
    && s.n.join() === { U: '0,1,0', D: '0,-1,0', R: '1,0,0', L: '-1,0,0', F: '0,0,1', B: '0,0,-1' }[s.face]);
}
const steps = [];
for (const row of rows) {
  let done = parse(row.scramble);
  for (const stage of row.cfop.stages) {
    const before = apply(solved(), done);
    done = done.concat(parse(engineText(stage.moves)));
    const after = apply(solved(), done);
    for (const name of stage.cases) {
      const id = name.split(' · ')[0];
      if (!/^(F2L|OLL|PLL)-/.test(id)) continue;
      const action = stage.actions.find(a => a.name === name) ?? stage.actions.at(-1);
      const slot = stage.name.startsWith('F2L') ? insertedSlot(upright(before), upright(after)) : null;
      steps.push({ n: row.n, stage: stage.name, id, name, slot: slot ?? null, turns: engineText(action.moves) });
    }
  }
}
console.log(`${caseIDs.length} cases in the CFOP solves; reading their pages`);
const pages = await casePages(caseIDs);
// A way is the step's way if it does the same to the cube, however it is written:
// held from any side, with any turn of the top before and after.
const effect = text => recentred(placesOf(apply(solved(), parse(text.replace(/[()]/g, '')))));
const SIDES = [['', ''], ['y', "y'"], ['y2', 'y2'], ["y'", 'y']];
const effects = new Map();
const effectsOf = text => effects.get(text) ?? effects.set(text, SIDES.map(([to, back]) => effect(`${to} ${text} ${back}`.trim()))).get(text);
function sameCube(turns, texts) {
  const want = effect(turns).join();
  return texts.some(text => effectsOf(text).some(way => topPlaces.some(before => topPlaces.some(after => then(then(before, way), after).join() === want))));
}
for (const step of steps) {
  const want = core(step.turns);
  const slot = step.slot ? slots.indexOf(step.slot) : 0;
  const known = step.id.startsWith('F2L') ? pairCases(slot).find(c => c.key === step.id.slice(4)).algorithms
    : [library[step.id].moves, ...(await waysFile(step.id)).map(way => way[0])];
  const short = step.id.startsWith('F2L') && step.slot !== 'FR' ? known.slice(0, 3) : pages[step.id].short;
  step.listed = sameCube(step.turns, known);
  step.onShortList = sameCube(step.turns, short);
  step.writtenAsListed = known.some(text => core(text) === want);
}

console.log('reading the Explorer: scramble 1 typed, then all twenty by CFEN Import');
const typed = [];
for (const method of METHODS) typed.push({ n: 1, method, ...await explorer(SCRAMBLES[0], method) });
const shown = await explorerImports(rows);
for (const route of typed) {
  const imported = shown.find(s => s.n === 1 && s.method === route.method);
  if (JSON.stringify(route) !== JSON.stringify(imported)) throw new Error(`Typing and importing show different things for ${route.method}: ${JSON.stringify([route, imported])}`);
}
console.log('typed and imported readings of scramble 1 agree');
const solver = await solverPage(SCRAMBLES[0]);
console.log('matching every published way against each last layer');
const layer = rows.map(row => ({ n: row.n, ...lastLayer(row.scramble, row.cfop) }));

const competition = held.map((row, i) => ({ n: i + 1, scramble: SCRAMBLES[i], sameCubeHere: COMPETITION[i], turns: row.cfop.turns, kociemba: row.kociemba.turns,
  stages: row.cfop.stages.map(({ name, cases, turns, moves }) => ({ name, cases, turns, moves })), lastLayer: lastLayer(COMPETITION[i], row.cfop) }));

// ---- Findings ----
const findings = [];
const finding = (id, title, items) => { if (items.length) findings.push({ id, title, scrambles: [...new Set(items.map(item => item.n))].sort((a, b) => a - b), items }); };
const range = method => { const list = rows.map(row => row[method].turns); return [Math.min(...list), Math.max(...list)]; };

finding('different-twice', 'The same scramble gave a different answer the second time',
  [...METHODS, 'learn'].flatMap(method => rows.filter((row, i) => row[method].moves.join(' ') !== second[i][method].moves.join(' ')).map(row => ({ n: row.n, method }))));

finding('two-counts', 'One solve is shown with two different move counts on one screen',
  shown.flatMap(s => {
    const header = Number(/^(\d+) moves/.exec(s.count)?.[1]), turns = Number(/^(\d+) turns/.exec(s.receipt)?.[1]);
    return header !== turns ? [{ n: s.n, method: s.method, header: s.count, receipt: s.receipt, title: s.title }] : [];
  }));

// Do what the Explorer shows and what the engine returned agree?
const explorerMismatch = shown.flatMap(s => {
  const engine = rows[s.n - 1][s.method];
  return s.count !== `${engine.all} moves` || Number(/^(\d+) turns/.exec(s.receipt)?.[1]) !== engine.turns || s.checkpoints.length !== engine.stages.length
    ? [{ n: s.n, method: s.method, count: s.count, receipt: s.receipt, engine: [engine.all, engine.turns, engine.stages.length] }] : [];
});
finding('page-differs-from-engine', 'The Explorer shows something other than what the solver returned', explorerMismatch);

finding('beginner-two-answers', 'Beginner gives two different solutions for one cube (Solve and the guided lesson)',
  rows.filter(row => row.beginner.moves.join(' ') !== row.learn.moves.join(' ')).map(row => ({ n: row.n,
    solveMoves: row.beginner.all, lessonMoves: row.learn.all, solveTurns: row.beginner.turns, lessonTurns: row.learn.turns,
    // Why: Solve trims each step on its own; the lesson's whole list also trims where one step meets the next.
    explainedByTrimmingAcrossSteps: trim(row.beginner.moves) === row.learn.moves.join(' ') })));

finding('beginner-step-counts', 'A Beginner step has a different turn count on Solve and in the lesson',
  rows.flatMap(row => row.beginner.stages.flatMap((stage, i) => {
    const lesson = row.learn.stages[i];
    return lesson && lesson.turns !== stage.turns ? [{ n: row.n, step: stage.name, solve: stage.turns, lesson: lesson.turns }] : [];
  })));

const sequences = {};
for (const row of rows) (sequences[row.beginner.stages.map(s => s.name).join(' | ')] ??= []).push(row.n);
finding('beginner-step-list', `Beginner's list of steps changes with the scramble (${Object.keys(sequences).length} different lists)`,
  Object.keys(sequences).length > 1 ? rows.map(row => ({ n: row.n, steps: row.beginner.stages.length })) : []);

finding('beginner-two-namings', `Beginner's stages have ${solver.practice.length} names on the Solver page and other names, ${Math.min(...rows.map(r => r.beginner.stages.length))} to ${Math.max(...rows.map(r => r.beginner.stages.length))} of them, in a solve`,
  [{ n: 1, practice: solver.practice, solve: rows[0].beginner.stages.map(s => s.name), lesson: solver.guided.stages }]);

finding('kociemba-no-steps', 'Kociemba shows no steps while CFOP and Beginner do',
  rows.filter(row => !row.kociemba.stages.length).map(row => ({ n: row.n })));

finding('compare-without-cfop', 'Compare methods offers Kociemba and Beginner and leaves out CFOP',
  solver.compare.some(row => row.method === 'cfop') ? [] : [{ n: 1, methods: solver.compare.map(row => row.method) }]);

const editorName = Object.fromEntries(editorNames.map(entry => [entry.caseID, entry.name]).reverse());
const nameRows = caseIDs.sort().map(id => ({
  id, cfop: steps.find(s => s.id === id).name.split(' · ')[1], page: pages[id].name,
  pageNickname: pages[id].about.includes(' · ') && !pages[id].about.startsWith('Moves') && !/^1 in/.test(pages[id].about) ? pages[id].about.split(' · ')[0] : '',
  editor: editorName[id] ?? '', scrambles: [...new Set(steps.filter(s => s.id === id).map(s => s.n))],
}));
const squash = text => (text ?? '').toLowerCase().replace(/permutation|perm|pll|oll|[^a-z0-9]/g, '');
const agrees = row => squash(row.cfop) === squash(row.page) || (row.pageNickname && squash(row.cfop) === squash(row.pageNickname));
const renamed = list => list.flatMap(row => row.scrambles.map(n => ({ n, id: row.id, cfop: row.cfop, page: [row.page, row.pageNickname].filter(Boolean).join(', '), editor: row.editor })));
for (const kind of ['F2L', 'OLL', 'PLL']) finding(`names-${kind.toLowerCase()}`, `${kind}: the CFOP step's name is not the name on its algorithm page`,
  renamed(nameRows.filter(row => row.id.startsWith(kind) && !agrees(row))));
finding('names-combination', 'A CFOP step is named "combination", which is not a name', renamed(nameRows.filter(row => / combination$/.test(row.cfop))));

// Turns a cuber would merge, printed apart.
const unmerged = rows.flatMap(row => row.cfop.stages.flatMap(stage => {
  const saved = stage.turns - mergedTurns(stage.moves);
  return saved ? [{ n: row.n, step: stage.name, turns: stage.moves.join(' '), saved }] : [];
}));
finding('unmerged-turns', 'A CFOP step prints neighbouring turns of one face that merge into fewer', unmerged);
finding('turns-written-differently', 'A CFOP step writes a way its page lists with another grip or wide turns',
  steps.filter(s => s.listed && !s.writtenAsListed).map(s => ({ n: s.n, id: s.id, slot: s.slot, turns: s.turns })));
finding('turns-not-listed', 'A CFOP step plays turns that its algorithm page does not list at all',
  steps.filter(s => !s.listed).map(s => ({ n: s.n, id: s.id, slot: s.slot, turns: s.turns })));
finding('turns-not-on-short-list', 'A CFOP step plays turns that are not on its algorithm page\'s short list',
  steps.filter(s => !s.onShortList).map(s => ({ n: s.n, id: s.id, slot: s.slot, turns: s.turns })));

const mean = list => Math.round(list.reduce((a, b) => a + b, 0) / list.length * 10) / 10;
/** The last-layer numbers for one hold, over the solves one published way finishes. */
function summary(layers) {
  const oneWay = layers.filter(row => row.easiest);
  return {
    finishedByOneWay: oneWay.length,
    twoLookTurns: mean(oneWay.map(row => row.twoLookTurns)),
    easiestTurns: mean(oneWay.map(row => row.easiest.turns)),
    shortestTurns: mean(oneWay.map(row => row.shortest.turns)),
    easiestShortList: oneWay.filter(row => row.easiestShortList).length,
    easiestShortListScrambles: oneWay.filter(row => row.easiestShortList).map(row => row.n),
    easiestFewerTurns: oneWay.filter(row => row.easiest.turns < row.twoLookTurns).map(row => row.n),
    someFewerTurns: oneWay.filter(row => row.offered).map(row => row.n),
  };
}
const unlisted = (key, list) => ({ all: list.filter(s => !s[key]).length,
  ...Object.fromEntries(['F2L', 'OLL', 'PLL'].map(kind => [kind, list.filter(s => !s[key] && s.id.startsWith(kind)).length])) });
const result = {
  scrambles: SCRAMBLES.length, sameTwice,
  turns: Object.fromEntries([...METHODS, 'learn'].map(method => [method, range(method)])),
  unmergedTurns: { steps: unmerged.length, savedPerSolve: rows.map(row => unmerged.filter(u => u.n === row.n).reduce((sum, u) => sum + u.saved, 0)) },
  namedSteps: steps.length, turnsNotListed: unlisted('listed', steps), turnsNotOnShortList: unlisted('onShortList', steps),
  lastLayer: { ...summary(layer), rows: layer },
  competitionHold: { ...summary(competition.map(row => ({ n: row.n, ...row.lastLayer }))), rows: competition },
  findings, names: nameRows, steps, shown, solver, rows,
};
await writeFile(path.join(out, 'consistency.json'), JSON.stringify(result, null, 1) + '\n');
await browser.close();

console.log(`\nsame answer twice, of ${SCRAMBLES.length}: ${Object.entries(sameTwice).map(([m, n]) => `${m} ${n}`).join(', ')}`);
console.log(`turns not on the page: ${result.turnsNotListed.all} of ${result.namedSteps} not listed, ${result.turnsNotOnShortList.all} off the short list`);
console.log(`turns: ${Object.entries(result.turns).map(([m, r]) => `${m} ${r.join('–')}`).join(', ')}`);
console.log(`one published way finishes the last layer for ${result.lastLayer.finishedByOneWay} of ${SCRAMBLES.length}: two looks ${result.lastLayer.twoLookTurns} turns, easiest way ${result.lastLayer.easiestTurns}, shortest ${result.lastLayer.shortestTurns}`);
console.log(`scrambled white on top, green in front: ${result.competitionHold.finishedByOneWay} of ${SCRAMBLES.length} finished by one way`);
console.log(`\n${findings.length} inconsistencies:`);
for (const f of findings) console.log(`[${f.id}] ${f.title}. Scrambles ${f.scrambles.join(', ')}. e.g. ${JSON.stringify(f.items[0]).slice(0, 220)}`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
