import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../../", import.meta.url));
const evidence = process.env.EXPLORER_EVIDENCE || path.resolve(root, "../explorer-evidence");
await mkdir(evidence, { recursive: true });
process.env.TMPDIR = process.env.TMP = process.env.TEMP = evidence;
const fixtures = JSON.parse(await readFile(path.join(root, "test/fixtures/explorer-sessions.json")));
const legacy = JSON.parse(await readFile(path.join(root, "test/fixtures/explorer-legacy-links.json")));
const mode = process.argv.find(arg => arg.startsWith("--only="))?.slice(7) || "all";
const run = name => mode === "all" || mode === name;
const retained = "d7c4e784e2a6b27cc8ba8fc1479049a31ef250f9";
const baselineFiles = new Set(execFileSync("git", ["ls-tree", "-r", "--name-only", retained, "web"], { cwd: root, encoding: "utf8" }).trim().split("\n"));
const server = createServer(async (req, res) => {
  let name = new URL(req.url, "http://localhost").pathname;
  const baseline = name.startsWith("/baseline/web/");
  if (baseline) name = name.slice("/baseline".length);
  const file = path.join(root, name === "/web/" ? "web/index.html" : name);
  if (!file.startsWith(path.join(root, "web/"))) { res.writeHead(404).end(); return; }
  try {
    // Execute the retained exporter itself; only generated runtime assets
    // (Wasm, Three.js and solver manifests) come from the local build.
    const body = baseline && baselineFiles.has(path.relative(root, file))
      ? execFileSync("git", ["show", `${retained}:${path.relative(root, file)}`], { cwd: root })
      : await readFile(file);
    res.setHeader("Content-Type", ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml" })[path.extname(file)] || "application/octet-stream");
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/web/`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ["--disable-gpu"] });
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
// Delayed worker callbacks are saved even after terminate/handler removal so
// tests reproduce a queued late delivery, not just a cooperative cancellation.
await context.addInitScript(() => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async value => { window.copied = value; } } });
  const NativeWorker = Worker;
  window.workerMessages = [];
  window.Worker = class {
    constructor(...args) {
      if (!window.holdWorkers) return new NativeWorker(...args);
    }
    postMessage(message) {
      const receive = this.onmessage, failure = this.onerror;
      window.workerMessages.push({ message, receive, failure });
    }
    terminate() {}
  };
});
const page = await context.newPage();
const errors = [];
context.on("page", p => p.on("pageerror", error => errors.push(error.message)));
page.on("pageerror", error => errors.push(error.message));
const results = [];
async function check(name, action) {
  const started = Date.now();
  await action();
  results.push({ name, elapsedMs: Date.now() - started });
  console.log(`PASS ${name} (${Date.now() - started} ms)`);
}
async function idle(p = page) {
  await p.waitForFunction(() => !document.getElementById("reset")?.disabled && !document.getElementById("cancel-task")?.checkVisibility(), null, { timeout: 120000 });
}
async function fresh(n = 3) {
  await page.goto(`${base}#size=${n}`);
  await idle();
  await page.locator("#speed").selectOption("70", { force: true });
}
const saved = (p = page) => p.evaluate(() => JSON.parse(sessionStorage.getItem("cube-session-v1")));
async function expectFrame(frame, p = page) {
  assert.equal(await p.locator("#cfen").inputValue(), frame.cfen, "canonical CFEN");
  const stickers = await p.locator("#cube .sticker").evaluateAll(nodes => {
    const faces = {};
    for (const node of nodes) (faces[node.dataset.face] ??= [])[Number(node.dataset.index)] = node.dataset.color;
    return Object.fromEntries(Object.entries(faces).map(([face, colors]) => [face, colors.join("")]));
  });
  assert.deepEqual(stickers, frame.stickers, "every sticker, in face/index order");
}
async function move(token) {
  const match = /^(\d+)?([URFDLB])(w)?(')?$/.exec(token);
  if (!match) {
    if (!await page.locator(`[data-move="${token}"]`).isVisible()) await page.locator(".advanced summary").click();
    await page.locator(`[data-move="${token}"]`).click();
  }
  else {
    const [, depth, face, wide, prime] = match;
    await page.locator("#turn-layer").selectOption(depth || "1");
    await page.locator("#turn-width").selectOption(wide ? "wide" : "single");
    await page.locator(`[data-move="${face}${prime || ""}"]`).click();
  }
  await idle();
}
async function open(source) {
  await page.locator("#notice").evaluate(node => { node.textContent = ""; });
  await page.locator("#session-file").setInputFiles({ name: "experiment.json", mimeType: "application/json", buffer: Buffer.from(typeof source === "string" ? source : JSON.stringify(source)) });
  await page.waitForFunction(() => document.getElementById("notice").textContent.length > 0, null, { timeout: 120000 });
  await idle();
}
async function download() {
  const pending = page.waitForEvent("download");
  await page.locator("#share").click();
  const item = await pending;
  assert.equal(item.suggestedFilename(), "cube-session.json");
  const stream = await item.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}
async function expectedLegacy(fixture) {
  // Legacy inputs use the same independent geometry, exported for only these
  // fixed paths rather than deriving expected stickers from the application.
  const { spawnSync } = await import("node:child_process");
  const code = `import sys,json;sys.path.insert(0,'test');from nxn_oracle import Geometry;from explorer_session_fixtures import canonical;g=Geometry(${fixture.size || 3});s=g.replay(g.home,${JSON.stringify((fixture.start + " " + fixture.moves.split(" ").slice(0, fixture.cursor).join(" ")).trim())});print(json.dumps({'cfen':canonical(g,s),'stickers':{f:''.join(s[i*g.n*g.n:(i+1)*g.n*g.n]) for i,f in enumerate('FBLRUD')}}))`;
  const result = spawnSync("python3", ["-c", code], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

try {
  if (run("history")) {
    for (const fixture of fixtures) await check(`${fixture.size}x${fixture.size}: independent states, undo/redo, reload and share/file import`, async () => {
      await fresh(fixture.size);
      await expectFrame(fixture.frames[0]);
      const durations = [];
      for (const [i, token] of fixture.moves.entries()) {
        const started = Date.now();
        await move(token);
        durations.push(Date.now() - started);
        await expectFrame(fixture.frames[i + 1]);
      }
      for (const index of [7, 6]) { await page.locator("#undo").click(); await expectFrame(fixture.frames[index]); }
      await page.locator("#algorithm").fill("Unfinished draft\nR U ' keep this exact text");
      const before = await saved();
      assert.equal(before.cursor, fixture.cursor);
      assert.deepEqual(before.history.map(entry => entry.cfen), fixture.frames.map(frame => frame.cfen));
      assert.deepEqual(before.history.map(entry => entry.move), [null, ...fixture.moves]);
      await page.reload(); await idle();
      await expectFrame(fixture.frames[6]);
      assert.deepEqual(await saved(), before);
      await page.locator("#redo").click(); await expectFrame(fixture.frames[7]);
      await page.locator("#undo").click();
      const fits = await page.evaluate(() => new TextEncoder().encode(location.href.split("#")[0] + "#" + new URLSearchParams({ session: sessionStorage.getItem("cube-session-v1") })).length <= 8192);
      if (fits) {
        await page.locator("#share").click();
        const link = await page.evaluate(() => copied);
        assert.ok(Buffer.byteLength(link) <= 8192);
        const recipient = await context.newPage();
        await recipient.goto(link); await idle(recipient);
        await expectFrame(fixture.frames[6], recipient);
        assert.deepEqual(await saved(recipient), before);
        await recipient.locator("#redo").click(); await expectFrame(fixture.frames[7], recipient);
        await recipient.close();
      } else {
        const file = await download();
        assert.deepEqual(JSON.parse(file), before);
        await fresh(2); await open(file);
        await expectFrame(fixture.frames[6]);
        assert.deepEqual(await saved(), before);
        await page.locator("#redo").click(); await expectFrame(fixture.frames[7]);
      }
      if (fixture.size === 20) {
        assert.equal(Object.values(fixture.frames[6].stickers).join("").length, 2400);
        assert.ok(Math.max(...durations) < 1000, `20x20 turn/control budget: ${durations}`);
        await writeFile(path.join(evidence, "20x20-performance.json"), JSON.stringify({ stickersCompared: 2400, turnAndControlMs: durations, perTurnBudgetMs: 1000 }, null, 2));
      }
    });
    await check("prepared playback preserves redo branch, cursor, empty draft and scrub history", async () => {
      const f = fixtures[1];
      await fresh(3);
      await page.locator("#algorithm").fill(f.moves.join(" "));
      await page.locator("#run-algorithm").click(); await idle();
      await expectFrame(f.frames[8]);
      await page.locator("#scrubber").fill("6");
      await expectFrame(f.frames[6]);
      await page.locator("#undo").click(); await expectFrame(f.frames[8]);
      await page.locator("#algorithm").fill("");
      const before = await saved();
      assert.equal(before.sequence.index, 8);
      assert.equal(before.history.at(-1).position, 6);
      await page.reload(); await idle(); assert.deepEqual(await saved(), before);
      await page.locator("#redo").click(); await expectFrame(f.frames[6]);
      await page.locator("#step").click(); await idle(); await expectFrame(f.frames[7]);
      assert.equal((await saved()).history.length, before.history.length + 1);
      const file = JSON.stringify(await saved());
      await fresh(2); await open(file); await expectFrame(f.frames[7]);
      await move("F");
      assert.equal((await saved()).sequence, null);
    });
    await check("portable beginner checkpoint restores instructions", async () => {
      await fresh(3); await move("R"); await move("U");
      await page.locator("#tab-lesson").click(); await page.locator("#start-lesson").click(); await idle();
      const instructions = await page.locator("#lesson-content").textContent();
      const before = await saved();
      await page.reload(); await idle();
      assert.equal(await page.locator("#lesson-content").textContent(), instructions);
      assert.deepEqual(await saved(), before);
    });
    for (const fixture of legacy) await check(`legacy link: ${fixture.name}`, async () => {
      await page.goto(`${base}#${fixture.hash}`); await idle();
      await expectFrame(await expectedLegacy(fixture));
      await page.reload(); await idle();
      await expectFrame(await expectedLegacy(fixture));
    });
  }
  if (run("imports")) {
    for (const width of [390, 1440]) for (const scenario of ["manual", "large manual", "large playback"]) {
      await check(`retained baseline download imports at ${width}px: ${scenario}`, async () => {
        await page.setViewportSize({ width, height: 1000 });
        const old = await context.newPage();
        await old.setViewportSize({ width, height: 1000 });
        await old.goto(base.replace("/web/", "/baseline/web/")); await idle(old);
        await old.locator("#speed").selectOption("70", { force: true });
        if (scenario.includes("playback")) {
          await old.locator("#algorithm").fill("R U F");
          await old.locator("#run-algorithm").click(); await idle(old);
          await old.locator("#back-step").click();
        } else {
          for (const token of ["R", "U"]) { await old.locator(`[data-move="${token}"]`).click(); await idle(old); }
          await old.locator("#undo").click();
        }
        const draft = scenario.startsWith("large") ? "Unfinished draft ".repeat(600) : "R U ' unfinished";
        await old.locator("#algorithm").fill(draft);
        const before = await old.evaluate(() => cubeExplorer.snapshot());
        const pending = old.waitForEvent("download");
        await old.locator("#save-session").click();
        const item = await pending, chunks = [];
        for await (const chunk of await item.createReadStream()) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        const envelope = JSON.parse(bytes);
        assert.deepEqual(Object.keys(envelope).sort(), ["hash", "version"]);
        assert.equal(envelope.version, 1);
        if (scenario.startsWith("large")) assert.ok(Buffer.byteLength(envelope.hash) > 8192, "legacy file exceeds URL cap");
        await writeFile(path.join(evidence, `baseline-${scenario.replaceAll(" ", "-")}-${width}.json`), bytes);
        await old.close();
        await fresh(2); await open(bytes.toString());
        assert.equal(await page.locator("#notice.error").count(), 0);
        const after = await page.evaluate(() => cubeExplorer.snapshot());
        for (const key of ["state", "log", "camera", "seed", "historyIndex", "historyLength"]) assert.deepEqual(after[key], before[key], key);
        assert.equal(await page.locator("#algorithm").inputValue(), draft);
        const currentFrame = scenario.includes("playback") ? 2 : 1;
        await expectFrame(fixtures[1].frames[currentFrame]);
        const migrated = await saved();
        if (scenario.includes("playback")) {
          assert.equal(migrated.sequence.index, 2);
          assert.deepEqual(migrated.sequence.moves, ["R", "U", "F"]);
          await page.locator("#step").click(); await idle();
          const f = await expectedLegacy({ start: "", moves: "R U F", cursor: 3 });
          await expectFrame(f);
        } else {
          await page.locator("#redo").click(); await expectFrame(fixtures[1].frames[2]);
        }
        await page.locator("#undo").click(); await expectFrame(fixtures[1].frames[currentFrame]);
        const restored = await saved();
        await page.reload(); await idle();
        assert.deepEqual(await saved(), restored);
      });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await check("invalid legacy file envelopes and bounded fields preserve state and redo", async () => {
      await fresh(3); await move("R"); await move("U"); await page.locator("#undo").click();
      const before = await saved();
      const wrap = params => ({ version: 1, hash: `#${new URLSearchParams(params)}` });
      const explorer = { version: 1, history: before.history.map(entry => entry.cfen), labels: before.explorer.labels,
        index: before.cursor, seed: before.explorer.seed, camera: before.explorer.camera, positions: [-1, -1, -1] };
      const params = { state: before.history[1].cfen, current: before.history[1].cfen, explorer: JSON.stringify(explorer) };
      const invalid = [{ version: 2, hash: "#alg=R" }, { version: 1, hash: 3 }, { version: 1, hash: "alg=R" },
        { version: 1, hash: "#local" }, { version: 1, hash: "#session={}" }, { ...wrap(params), extra: true },
        { version: 1, hash: "#alg=R&alg=U" }, wrap({ draft: "a".repeat(65537) }), wrap({ alg: "R ".repeat(2048) }),
        { version: 1, hash: "#draft=" + "a".repeat(16 * 1024 * 1024) }];
      for (const edit of [e => e.history[1] = "bad", e => e.history = Array(2049).fill(e.history[0]),
        e => e.labels[0] = "a".repeat(257), e => e.index = 3, e => e.positions[1] = 10, e => e.camera[0] = null]) {
        const e = structuredClone(explorer); edit(e); invalid.push(wrap({ ...params, explorer: JSON.stringify(e) }));
      }
      for (const data of invalid) {
        await open(data);
        assert.equal(await page.locator("#notice.error").count(), 1);
        assert.deepEqual(await saved(), before);
        await expectFrame(fixtures[1].frames[1]);
      }
      await page.locator("#redo").click(); await expectFrame(fixtures[1].frames[2]);
    });
    await check("malformed and oversized imports preserve the entire open session", async () => {
      await fresh(3); await move("R"); await move("U"); await page.locator("#undo").click();
      const before = await saved();
      const clone = () => structuredClone(before);
      const invalid = ["{", "null", "[]"];
      for (const [key, value] of [["version", 2], ["size", 21], ["cursor", -1], ["cursor", 100], ["draft", "a".repeat(65537)], ["macros", []], ["history", []]]) {
        const data = clone(); data[key] = value; invalid.push(data);
      }
      for (const edit of [d => d.history[0].cfen = "YB|Y999999999/R9/B9/W9/O9/G9", d => d.history[1].move = "F", d => d.history[1].move = "R U", d => d.history[1].move = "", d => d.history[1].position = 0,
        d => d.history[0].position = -2, d => d.history[0].extra = true, d => d.history[0].cfen = fixtures[0].frames[0].cfen,
        d => d.history = Array(2049).fill(d.history[0]), d => d.explorer.camera = [NaN, 0], d => d.explorer.labels = [], d => d.explorer.seed = "s".repeat(101)]) { const d = clone(); edit(d); invalid.push(d); }
      for (const data of invalid) {
        await open(data);
        await page.waitForFunction(() => document.getElementById("notice").classList.contains("error"));
        assert.deepEqual(await saved(), before);
        await expectFrame(fixtures[1].frames[1]);
      }
      await page.locator("#session-file").setInputFiles({ name: "bad-utf8.json", mimeType: "application/json", buffer: Buffer.from([0x7b, 0xff, 0x7d]) });
      await page.waitForFunction(() => document.getElementById("notice").classList.contains("error"));
      assert.deepEqual(await saved(), before);
      await open(" ".repeat(16 * 1024 * 1024 + 1));
      assert.match(await page.locator("#notice").textContent(), /16 MiB/);
      assert.deepEqual(await saved(), before);
      await page.evaluate(() => { location.hash = "x=" + "a".repeat(8192); });
      await page.waitForFunction(() => document.getElementById("notice").textContent.includes("too large"));
      assert.deepEqual(await saved(), before);
      await page.locator("#redo").click(); await expectFrame(fixtures[1].frames[2]);
    });
    await check("exact 8192-byte link boundary falls back to file at 8193", async () => {
      await fresh(3);
      const boundary = await saved();
      const initialLength = Buffer.byteLength(base + "#" + new URLSearchParams({ session: JSON.stringify(boundary) }));
      boundary.draft = "a".repeat(8192 - initialLength);
      await open(boundary); await page.locator("#share").click();
      const link = await page.evaluate(() => copied);
      assert.equal(Buffer.byteLength(link), 8192);
      await page.goto(link); await idle(); assert.deepEqual(await saved(), boundary);
      await page.locator("#algorithm").fill(boundary.draft + "a");
      const file = await download();
      assert.equal(JSON.parse(file).draft, boundary.draft + "a");
      assert.equal(new URL(page.url()).hash, "#local");
      await page.reload(); await idle(); assert.deepEqual(await saved(), JSON.parse(file));
      await fresh(2); await open(file); assert.deepEqual(await saved(), JSON.parse(file));
    });
    await check("full history stops new entries without truncation and permits branching after undo", async () => {
      await fresh(2); const data = await saved();
      data.history = Array.from({ length: 2048 }, () => structuredClone(data.history[0]));
      data.cursor = 2047;
      data.explorer.labels = Array(2048).fill("Start");
      await open(data); await move("R");
      assert.deepEqual(await saved(), data);
      assert.match(await page.locator("#notice").textContent(), /History is full/);
      await page.locator("#undo").click(); await move("R");
      assert.equal((await saved()).history.length, 2048);
      await expectFrame(fixtures[0].frames[1]);
    });
    await check("local fallback is isolated between tabs and storage failures retain input", async () => {
      await fresh(3); await page.locator("#algorithm").fill("a".repeat(9000));
      const before = await saved();
      assert.equal(new URL(page.url()).hash, "#local");
      const other = await context.newPage(); await other.goto(base); await idle(other); await other.close();
      await page.reload(); await idle(); assert.deepEqual(await saved(), before);
      await page.evaluate(() => { window.originalSetItem = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error("controlled quota failure"); }; });
      await move("R"); await expectFrame(fixtures[1].frames[1]);
      assert.equal(new URL(page.url()).hash, "#file-required");
      const exported = JSON.parse(await download());
      assert.equal(exported.history.at(-1).cfen, fixtures[1].frames[1].cfen);
      assert.equal(exported.draft, before.draft);
      await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
    });
    await check("invalid playback metadata and 4097 moves are rejected atomically", async () => {
      await fresh(3);
      const data = await saved(), f = fixtures[1];
      data.sequence = { base: f.frames[0].cfen, moves: f.moves, index: 0, kind: "ALGORITHM", title: "Independent playback", stages: [], selectedStage: null };
      data.history[0].position = 0;
      await open(data); const before = await saved();
      for (const edit of [d => d.sequence.index = 1, d => d.sequence.kind = "SOLUTION", d => d.sequence.moves = Array(4097).fill("R"),
        d => d.sequence.title = "x".repeat(257), d => d.sequence.stages = [{ name: "bad", moves: ["F"], turns: 1, cases: [] }],
        d => d.sequence.stages = [{ name: "bad", moves: d.sequence.moves, turns: 8, cases: [], after: { cfen: f.frames[0].cfen } }],
        d => d.sequence.macros = [], d => d.sequence.selectedStage = 1]) {
        const invalid = structuredClone(before); edit(invalid); await open(invalid);
        assert.deepEqual(await saved(), before);
        assert.equal(await page.locator("#playback").isVisible(), true);
      }
    });
  }
  if (run("workers")) {
    await check("checkpoint files cancel an active solve before rebuilding lesson text", async () => {
      await fresh(3); await move("R"); await move("U");
      await page.locator("#tab-lesson").click(); await page.locator("#start-lesson").click(); await idle();
      const checkpoint = await saved();
      assert.equal(checkpoint.sequence.kind, "CHECKPOINT");
      const instructions = await page.locator("#lesson-content").textContent();
      const s = checkpoint.sequence;
      const legacyCheckpoint = { version: 1, hash: `#${new URLSearchParams({ state: s.base, alg: s.moves.join(" "), index: String(s.index), kind: s.kind, title: s.title })}` };
      for (const file of [checkpoint, legacyCheckpoint]) {
        await fresh(3); await page.locator("#tab-practice").click(); await move("F");
        await page.evaluate(() => { holdWorkers = true; });
        const count = await page.evaluate(() => workerMessages.length);
        await page.locator("#solve").click();
        await page.waitForFunction(count => workerMessages.length > count, count);
        // Keep the old callback but let the replacement learn job run for real.
        await page.evaluate(() => { holdWorkers = false; });
        await open(file);
        assert.equal(await page.locator("#notice.error").count(), 0);
        assert.equal(await page.locator("#lesson-content").textContent(), instructions);
        const imported = await saved();
        if (file === checkpoint) assert.deepEqual(imported, checkpoint);
        else assert.deepEqual(imported.sequence.moves, s.moves);
        await page.evaluate(() => {
          const { message, receive } = workerMessages.at(-1);
          receive({ data: { id: message.id, revision: message.revision, ok: true, data: { moves: [], state: { cfen: "YB|Y9/R9/B9/W9/O9/G9" } } } });
        });
        assert.deepEqual(await saved(), imported);
      }
      await page.locator("#tab-practice").click();
    });
    await check("late/mismatched worker replies, cancellation and failure preserve input/history", async () => {
      await fresh(3);
      await page.locator("#algorithm").fill("R U"); await page.locator("#run-algorithm").click(); await idle();
      await page.locator("#back-step").click();
      await page.evaluate(() => { holdWorkers = true; });
      const startJob = async () => {
        const count = await page.evaluate(() => workerMessages.length);
        await page.locator("#solve").click();
        await page.waitForFunction(count => workerMessages.length > count, count);
      };
      const late = () => page.evaluate(() => {
        const { message, receive } = workerMessages.at(-1);
        receive({ data: { id: message.id, revision: message.revision, ok: true, data: { moves: [], state: { cfen: "YB|Y9/R9/B9/W9/O9/G9" } } } });
      });
      let before = await saved();
      await startJob();
      await page.evaluate(() => {
        const { message, receive } = workerMessages.at(-1);
        receive({ data: { id: message.id + 1, revision: message.revision, ok: false, error: "wrong request" } });
        receive({ data: { id: message.id, revision: message.revision - 1, ok: false, error: "wrong revision" } });
      });
      assert.equal(await page.locator("#cancel-task").isVisible(), true);
      await page.locator("#cancel-task").click(); await idle(); await late();
      assert.deepEqual(await saved(), before);
      await startJob();
      await page.evaluate(() => workerMessages.at(-1).failure({ preventDefault() {}, message: "controlled failure" }));
      await idle(); await late(); assert.deepEqual(await saved(), before);
      await startJob(); await move("F"); before = await saved(); await late();
      assert.deepEqual(await saved(), before); assert.equal(before.sequence, null);
      await startJob(); await page.locator("#size").selectOption("4"); await idle(); before = await saved(); await late();
      assert.deepEqual(await saved(), before); assert.equal(before.size, 4);
      await startJob();
      await page.locator("#cfen").fill(fixtures[1].frames[1].cfen); await page.locator("#import").click(); await idle(); before = await saved(); await late();
      assert.deepEqual(await saved(), before); assert.equal(before.size, 3);
      await startJob();
      const imported = structuredClone(before); imported.draft = "new imported experiment";
      await open(imported); before = await saved(); await late(); assert.deepEqual(await saved(), before);
      await page.evaluate(() => { holdWorkers = false; });
    });
    for (const n of [2, 3, 4, 5, 6, 7]) await check(`real ${n}x${n} solve/playback reaches solved after session reload`, async () => {
      await fresh(n); await move("R"); await move("U");
      const input = await saved();
      await page.locator("#solve").click(); await idle();
      const result = await saved();
      assert.ok(result.sequence.moves.length > 0);
      assert.deepEqual(result.history.map(entry => entry.cfen), input.history.map(entry => entry.cfen));
      await page.locator("#step").click(); await idle();
      const checkpoint = await saved();
      await page.reload(); await idle(); assert.deepEqual(await saved(), checkpoint);
      await page.locator("#scrubber").fill(await page.locator("#scrubber").getAttribute("max"));
      assert.equal(await page.locator("#cube").getAttribute("data-solved"), "true");
      const home = fixtures.find(f => f.size === n).frames[0];
      await expectFrame(home);
      await page.locator("#undo").click();
      assert.equal((await saved()).sequence.index, checkpoint.sequence.index);
      await page.locator("#redo").click(); await expectFrame(home);
    });
  }
  if (run("screens")) {
    for (const count of [0, 1, 8, 4096]) await check(`screenshots: ${count} moves at 390 and 1440 pixels`, async () => {
      await fresh(2); const data = await saved();
      if (count) {
        data.sequence = { base: data.history[0].cfen, moves: Array(count).fill("R"), index: 0, kind: "ALGORITHM", title: "A long experiment title with repeated right turns and a saved starting position", stages: [], selectedStage: null };
        data.history[0].position = 0;
      }
      if (count === 8) data.sequence.stages = Array.from({ length: 8 }, (_, index) => ({
        name: `Experiment ${index + 1}: compare a saved right-turn checkpoint`, turns: 1,
        moves: ["R"], cases: ["A long checkpoint description for the repeated-turn experiment"] }));
      await open(data);
      if (count === 8) {
        await page.locator("#checkpoints button").nth(2).click();
        const selected = await saved();
        assert.equal(selected.sequence.selectedStage, 2);
        await page.reload(); await idle();
        assert.deepEqual(await saved(), selected);
        assert.match(await page.locator("#checkpoint-state").textContent(), /^Experiment 3:/);
      }
      if (count === 4096) {
        assert.equal(await page.locator("#sequence-moves button:visible").count(), 65);
        assert.equal(await page.getByText("+4032 more", { exact: true }).count(), 1);
      }
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: path.join(evidence, `sessions-${count}-${width}.png`), fullPage: true });
      }
    });
  }
  assert.deepEqual(errors, [], "No browser runtime errors");
  await writeFile(path.join(evidence, `results-${mode}.json`), JSON.stringify({ mode, results, errors }, null, 2) + "\n");
  console.log(`PASS explorer P0 sessions: ${results.length} cases; evidence ${evidence}`);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
