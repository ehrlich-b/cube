// Measures the built site for docs/UX.md: every page's size, controls and words,
// and what three kinds of visitor have to do to get what they came for.
//
//   node web/test/ux-paths.mjs [inventory|paths] [built-site-dir]
//
// Both modes by default. The site is the argument, else $UX_SITE, else dist/web.
// Results go to $UX_OUT (default evidence/ux). No server: files are answered from disk.
// Exits non-zero if a page throws or a page never reports it is ready.
import { mkdir, writeFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
const mode = ['inventory', 'paths'].includes(args[0]) ? args.shift() : 'all';
const site = path.resolve(args[0] ?? process.env.UX_SITE ?? path.join(repo, 'dist/web'));
const out = path.resolve(process.env.UX_OUT ?? path.join(repo, 'evidence/ux'));
const origin = 'http://localhost/cube/';
const SIZES = [[1440, 900], [390, 844]];
// Scramble 2 of the twenty in ux-consistency.mjs, the one the sketches show.
const SCRAMBLE = "R2 U' B2 U2 B' U R' L2 F' B' U2 D2 F2 L' D2 L2 U2 L' D2 R B2 L' R2 D2 R2";
const TURNS = SCRAMBLE.split(' ').length;

// Built pages may carry a content hash in their name.
const files = readdirSync(site);
const page_ = name => {
  const found = files.find(file => new RegExp(`^${name}(\\.[0-9a-f]{16})?\\.html$`).test(file));
  if (!found) throw new Error(`No ${name}.html in ${site}`);
  return found;
};

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, timeout: 120000 });
const errors = [];

async function fresh([width, height]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
  // Practice deals a random case; a fixed seed makes two inventories count the same page.
  await context.addInitScript(() => { let seed = 7; Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647; });
  const page = await context.newPage();
  page.setDefaultTimeout(300000);
  page.on('pageerror', error => errors.push(`${page.url()}: ${error.message}`));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(origin)) return route.abort();
    return route.fulfill({ path: path.join(site, url.slice(origin.length).split(/[?#]/)[0] || 'index.html') });
  });
  return page;
}

// ---- When is a page ready? ----
const text = (page, id) => page.evaluate(id => document.querySelector(id)?.textContent ?? '', id);
const has = (page, selector) => page.locator(selector).first().waitFor({ state: 'attached' });
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { polling: 50 });
// A wait can start on the page being left, so these tolerate a missing element.
const ready = {
  list: page => has(page, '#groups li'),
  finder: page => until(page, () => document.querySelector('#total').textContent.trim()),
  practice: page => until(page, () => document.querySelector('#drill-say').textContent.trim()),
  learn: page => has(page, '#path-first li'),
  case: page => until(page, () => /more ways/.test(document.querySelector('#widen').textContent)),
  // The front demo plays itself and the page grows; wait until it has finished.
  solver: page => until(page, () => ['Demo ready', 'Solved'].includes(document.querySelector('#status')?.textContent)),
  explorer: page => until(page, () => document.querySelector('#solve')?.disabled === false),
  editor: page => until(page, () => !/Checking/.test(document.querySelector('#route-count').textContent)),
};

async function compare(page) {
  await ready.solver(page);
  for (const key of ['u', 'f', 'r', 'f']) await page.keyboard.press(key);
  await until(page, () => document.querySelector('#status').textContent === 'Ready to solve');
  await page.locator('#solve').click();
  await until(page, () => document.querySelector('#status').textContent === 'Solved');
  await page.locator('[data-compare-start]').click();
  await page.locator('[data-compare-use=beginner]:enabled').waitFor();
  await page.locator('#method-compare').scrollIntoViewIfNeeded();
}

async function explorerSolve(page) {
  await ready.explorer(page);
  await page.locator('#algorithm').fill(SCRAMBLE);
  await page.locator('#run-algorithm').click();
  await until(page, n => document.querySelector('#progress').textContent === `${n} / ${n}` && !document.querySelector('#solve').disabled, TURNS);
  await page.locator('#solve-method').selectOption('cfop');
  await page.locator('#solve').click();
  await until(page, () => !document.querySelector('#checkpoints').hidden && /^CFOP/.test(document.querySelector('#sequence-title').textContent));
  await page.locator('#playback').scrollIntoViewIfNeeded();
}

async function editorPlay(page) {
  await ready.editor(page);
  await page.locator('#cycle').click();
  await ready.editor(page);
  await page.locator('#route-list button').first().click();
  await page.locator('#case-playback').waitFor();
  // Stop on a middle turn so two runs photograph the same cube.
  await until(page, () => /^([3-9]|\d\d) \//.test(document.querySelector('#playback-progress').textContent));
}

// ---- Inventory ----
// A control is a visible link, button, field, disclosure or ARIA button, slider or tab.
// Words are the page's innerText split on spaces.
const measure = () => {
  const shown = element => element.checkVisibility({ visibilityProperty: true }) && element.getClientRects().length > 0;
  const controls = [...document.querySelectorAll('a[href],button,select,input,textarea,summary,[role=button],[role=slider],[role=tab]')].filter(shown);
  const label = element => (element.getAttribute('aria-label') || (element.matches('select,input,textarea') && element.labels?.[0]?.firstChild?.textContent) || element.textContent
    || element.getAttribute('placeholder') || element.getAttribute('title') || element.id || element.type || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const counts = {};
  for (const element of controls) {
    const key = `${element.tagName.toLowerCase()} ${label(element)}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return {
    height: document.documentElement.scrollHeight,
    controls: controls.length,
    main: controls.filter(element => !element.closest('header.site,footer')).length,
    words: document.body.innerText.split(/\s+/).filter(Boolean).length,
    labels: Object.entries(counts).map(([key, n]) => n > 1 ? `${key} ×${n}` : key),
  };
};

const PAGES = [
  ['index', () => 'index.html', ready.list],
  ['index-F2L', () => 'index.html#F2L', ready.list],
  ['index-PLL', () => 'index.html#PLL', ready.list],
  ['index-OLL', () => 'index.html#OLL', ready.list],
  ['index-finder', () => 'index.html#finder', ready.finder],
  ['practice', () => 'index.html#practice', ready.practice],
  ['index-learn', () => 'index.html#learn', ready.learn],
  ['case-F2L-27', () => 'index.html#F2L-27', ready.case],
  ['case-PLL-T', () => 'index.html#PLL-T', ready.case],
  ['case-OLL-27', () => 'index.html#OLL-27', ready.case],
  ['solver', () => page_('solver'), ready.solver, true],
  ['comparison', () => page_('solver'), compare],
  ['explorer', () => page_('explorer'), ready.explorer, true],
  ['explorer-cfop', () => page_('explorer'), explorerSolve, true],
  ['editor', () => page_('case'), ready.editor],
  ['editor-playing', () => page_('case'), editorPlay],
];

async function inventory() {
  const result = {};
  for (const [name, file, prepare, full] of PAGES) for (const size of SIZES) {
    const started = Date.now(), page = await fresh(size), key = `${size[0]}x${size[1]}`;
    await page.goto(origin + file());
    await prepare(page);
    // Settled: the same height twice, half a second apart.
    await until(page, () => { const height = document.documentElement.scrollHeight, same = window.uxHeight === height; window.uxHeight = height; return new Promise(done => setTimeout(() => done(same), 500)); });
    (result[name] ??= { url: file().replace(/\.[0-9a-f]{16}/, '') })[key] = await page.evaluate(measure);
    await page.screenshot({ path: path.join(out, `${name}-${key}.png`) });
    if (full) await page.screenshot({ path: path.join(out, `${name}-${key}-full.png`), fullPage: true, scale: 'css' });
    const { height, controls, main, words } = result[name][key];
    console.log(`${name} ${key}: ${height} px, ${controls} controls (${main} without header and footer), ${words} words; ${((Date.now() - started) / 1000).toFixed(1)} s`);
    await page.context().close();
  }
  await writeFile(path.join(out, 'inventory.json'), JSON.stringify(result, null, 1) + '\n');
}

// ---- Paths ----
// Every step is one thing the visitor does (open, click, paste, pick from a menu),
// timed until the page shows the result. No fixed waits. Reading and hunting are not timed.
function recorder(page) {
  const steps = [];
  return {
    steps,
    async step(kind, what, act, wait) {
      const started = Date.now();
      if (act) await act();
      if (wait) await wait();
      steps.push({ kind, what, ms: Date.now() - started });
    },
    note(text) { steps.push({ kind: 'note', what: text, ms: 0 }); },
  };
}
const click = (page, selector) => () => page.locator(selector).first().click();
const paste = (page, selector, value) => () => page.locator(selector).fill(value);
// The guided lesson draws its scramble from Date.now(); hold the clock still for
// the click so every run gets the same lesson.
const startLesson = page => () => page.evaluate(() => {
  const now = Date.now;
  Date.now = () => 7;
  try { document.querySelector('#start-guided').click(); } finally { Date.now = now; }
});
const top = (page, selector) => page.locator(selector).first().evaluate(element => Math.round(element.getBoundingClientRect().top + scrollY));

async function cubfirst(page, r) {
  await r.step('open', 'front page', () => page.goto(origin), () => ready.list(page));
  await r.step('paste', 'the scramble into the search box', paste(page, '#search', SCRAMBLE), () => page.locator('#none').waitFor());
  r.note(`search answers: ${await text(page, '#none')}`);
  await r.step('click', 'Solver in the menu', click(page, 'header.site a[href*=solver]'), () => ready.solver(page));
  const boxes = await page.locator('input[type=text]:visible,input[type=search]:visible,textarea:visible').count();
  r.note(`Solver page has ${boxes} text boxes`);
  if (boxes) throw new Error('The Solver page now has a text box; this path is out of date.');
  await explorerFrom(page, r);
}
async function explorerFrom(page, r) {
  await r.step('click', 'Explorer in the menu', click(page, 'header.site a[href*=explorer]'), () => ready.explorer(page));
  const [at, seen] = await page.locator('#algorithm').evaluate(box => {
    const { top, height } = box.getBoundingClientRect();
    return [Math.round(top + scrollY), scrollY === 0 && top >= 0 && top + height <= innerHeight];
  });
  r.note(`"Play an algorithm" box is ${at} px down the page, ${seen ? 'on the first screen without scrolling' : 'not on the first screen'}`);
  await r.step('paste', 'the scramble into "Play an algorithm"', paste(page, '#algorithm', SCRAMBLE));
  await r.step('click', 'Play, then wait for the scramble to animate', click(page, '#run-algorithm'),
    () => until(page, n => document.querySelector('#progress').textContent === `${n} / ${n}` && !document.querySelector('#solve').disabled, TURNS));
  r.note(`method menu starts on ${await page.locator('#solve-method').evaluate(menu => menu.selectedOptions[0].textContent)}`);
  await r.step('pick', 'CFOP from the method menu', () => page.locator('#solve-method').selectOption('cfop'));
  await r.step('click', 'Solve this cube', click(page, '#solve'), () => until(page, () => !document.querySelector('#checkpoints').hidden));
  const answer = await top(page, '#checkpoints');
  r.note(`the named CFOP steps are ${answer} px down the page, ${answer > page.viewportSize().height ? 'below the first screen' : 'on the first screen'}`);
}
async function cubknows(page, r) {
  await r.step('open', 'front page', () => page.goto(origin), () => ready.list(page));
  await explorerFrom(page, r);
}
const onScreen = (page, words) => until(page, words => [...document.querySelectorAll('#groups li')].some(item => {
  const box = item.getBoundingClientRect();
  return item.textContent.includes(words) && box.top < innerHeight && box.bottom > 0;
}), words);
async function lookupSeen(page, r) {
  await r.step('open', 'front page; T perm and its moves are on the first screen', () => page.goto(origin), () => onScreen(page, 'T perm'));
  await r.step('click', 'the T perm card', click(page, '#groups a[href="#PLL-T"]'), () => ready.case(page));
}
async function lookupNamed(page, r) {
  await r.step('open', 'front page', () => page.goto(origin), () => ready.list(page));
  await r.step('paste', '"sune" into the search box', paste(page, '#search', 'sune'), () => onScreen(page, 'OLL 27'));
  await r.step('click', 'the OLL 27 card', click(page, '#groups a[href="#OLL-27"]'), () => ready.case(page));
}
async function solveOnce(page, r) {
  let landed;
  await r.step('open', 'front page', () => page.goto(origin), () => ready.list(page));
  await r.step('click', '"New to cubing? Learn to solve" at the foot of the page', click(page, 'footer a[href="#learn"]'), () => ready.learn(page));
  await r.step('click', '"Start the guided solve"', click(page, '#learn a[href*=solver]'), () => until(page, () => document.querySelector('#start-guided')?.disabled === false));
  landed = await top(page, '#walkthrough');
  await r.step('click', '"Start from a scramble"', startLesson(page), () => until(page, () => document.querySelector('#guided-actions').textContent.trim() && !document.querySelector('#lesson-play').disabled));
  // The page is still growing as the demo above the lesson plays: read it twice,
  // and the second time after the timed steps so it adds nothing to them.
  await ready.solver(page);
  r.note(`the lesson is ${landed} px down when its link lands and ${await top(page, '#walkthrough')} px once the demo above it has finished; the page opens on a different cube`);
  r.note(`first stage reads "${await text(page, '#stage-title')}", ${await text(page, '#stage-number')}`);
}

const PATHS = [
  ['cuber-first-visit', 'Cuber with a scramble, first visit', cubfirst],
  ['cuber-knows-explorer', 'Cuber with a scramble who already knows to open the Explorer', cubknows],
  ['lookup-on-screen', 'Looking up T perm', lookupSeen],
  ['lookup-by-name', 'Looking up Sune by name', lookupNamed],
  ['solve-once', 'Solving once, guided', solveOnce],
];
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

async function paths() {
  const result = {}, runs = Number(process.env.UX_RUNS ?? 3);
  for (const size of SIZES.slice(0, 1)) for (const [name, title, walk] of PATHS) {
    const taken = [];
    for (let run = 0; run < runs; run++) {
      const page = await fresh(size), r = recorder(page);
      await walk(page, r);
      taken.push(r.steps);
      await page.context().close();
    }
    const steps = taken[0].map((step, i) => ({ ...step, ms: median(taken.map(steps => steps[i].ms)) }));
    const actions = steps.filter(step => ['click', 'paste', 'pick'].includes(step.kind)).length;
    const total = taken.map(steps => steps.reduce((sum, step) => sum + step.ms, 0));
    result[name] = { title, actions, medianSeconds: Math.round(median(total) / 100) / 10, runSeconds: total.map(ms => Math.round(ms / 100) / 10), steps };
    console.log(`${title}: ${actions} actions after opening, ${result[name].medianSeconds} s median of ${result[name].runSeconds.join(', ')}`);
    for (const step of steps) console.log(`  ${step.kind === 'note' ? 'note ' : `${(step.ms / 1000).toFixed(2)} s ${step.kind}`} ${step.what}`);
  }
  const load = loadavg().map(n => Math.round(n));
  console.log(`load average ${load.join(', ')}`);
  await writeFile(path.join(out, 'paths.json'), JSON.stringify({ scramble: SCRAMBLE, viewport: '1440x900', runs, load, paths: result }, null, 1) + '\n');
}

try {
  if (mode !== 'paths') await inventory();
  if (mode !== 'inventory') await paths();
} finally {
  await browser.close();
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
