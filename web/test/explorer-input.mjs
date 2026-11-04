import {execFileSync} from 'node:child_process';
import {historyRestore} from './history-restore.mjs';
import {manualDuringCompute,historyDuringCompute,queuedPlayback} from './input-availability.mjs';
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const root = path.resolve(new URL("../../", import.meta.url).pathname);
// Keep the default receipts beside the checkout, as with the other browser gates.
const evidence = process.env.EXPLORER_EVIDENCE || path.resolve(root, "../evidence/explorer-input");
assert.ok(path.isAbsolute(evidence), "EXPLORER_EVIDENCE must be an absolute directory outside the checkout");
assert.ok(path.resolve(evidence) !== root && !path.resolve(evidence).startsWith(root + path.sep));
if (!process.env.EXPLORER_WIDTH) {
  for (const width of [390, 1440]) execFileSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit', env: { ...process.env, EXPLORER_WIDTH: String(width),
      EXPLORER_EVIDENCE: path.join(evidence, String(width)) },
  });
  process.exit(0);
}
const width = Number(process.env.EXPLORER_WIDTH);
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: true });
const only = process.argv.find(arg => arg.startsWith("--only="))?.split("=")[1];
assert.ok(!only || ["A1", "A2", "A3", "A4"].includes(only));
const results = [], metrics = [], errors = [], events = [];
await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
await context.addInitScript(() => {
  globalThis.inputTrace = [];
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture", "focusout", "keydown", "blur"]) {
    window.addEventListener(type, event => inputTrace.push({ type, time: performance.now(), id: event.pointerId,
      pointer: event.pointerType, key: event.key, x: event.clientX, y: event.clientY,
      target: event.target.id || event.target.dataset?.face || event.target.nodeName,
      cfen: document.getElementById("cfen")?.value }), true);
  }
});
await context.route("http://cube.local/**", async route => {
  const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
  if (name.includes("/") || name.includes("..")) return route.fulfill({ status: 404 });
  const types = { html: "text/html", js: "text/javascript", css: "text/css", wasm: "application/wasm", svg: "image/svg+xml" };
  try { await route.fulfill({ body: await readFile(path.join(root, "web", name)), contentType: types[name.split(".").at(-1)] || "application/octet-stream" }); }
  catch { await route.fulfill({ status: 404 }); }
});
const page = await context.newPage();
page.on("pageerror", error => errors.push(error.message));
const state = () => page.locator("#cfen").inputValue();
const idle = () => page.waitForFunction(() => !document.getElementById("reset").disabled);
const api = request => page.evaluate(request => {
  const result = JSON.parse(cubeAPI(JSON.stringify(request)));
  if (!result.ok) throw Error(result.error);
  return result.data;
}, request);
const expected = async (cfen, moves) => (await api({ op: "twist", cfen, moves })).state.cfen;
const shot = name => page.screenshot({ path: path.join(evidence, name + ".png"), fullPage: true });
const check = async (name, run) => {
  if (only && !name.startsWith(only)) return;
  const before = await state();
  const detail = await run();
  results.push({ name, status: "passed", before, after: await state(), ...detail });
  events.push(...await page.evaluate(() => inputTrace.splice(0)));
  console.log(`PASS ${name}`);
};
async function focusPoint() {
  await page.locator("#focus-grid").scrollIntoViewIfNeeded();
  const box = await page.locator("#focus-grid").boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function startPreview() {
  const p = await focusPoint();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  // A large target beside the rail avoids aiming at a five-pixel sticker.
  await page.mouse.move(p.x, p.y - 65, { steps: 6 });
  assert.equal(await page.locator('[data-turning="true"]').count(), 80, "exactly one inner ring is previewed");
  return p;
}
async function unchanged(before) {
  await idle();
  assert.equal(await state(), before);
  assert.equal(await page.locator("#undo").isDisabled(), true, "cancellation records zero turns");
}
try {
  await page.goto("http://cube.local/explorer.html");
  await idle();
  // Observe geometry only to construct a balanced ambiguous trace. State
  // expectations come independently from the public Wasm bridge.
  await page.evaluate(async () => {
    const { ExplorerView } = await import("./explorer-view.js");
    const original = ExplorerView.prototype.dragCandidates;
    ExplorerView.prototype.dragCandidates = function (...args) {
      globalThis.inputView = this;
      return original.apply(this, args);
    };
  });
  await page.locator("#size").selectOption("20");
  await page.locator("#turn-layer").selectOption("10");
  await check("A1 all sizes 2–20 and 2400 stickers", async () => {
    const samples = [];
    for (let size = 2; size <= 20; size++) {
      const start = Date.now();
      await page.locator("#size").selectOption(String(size));
      await idle();
      assert.equal(await page.locator("#cube .sticker").count(), 6 * size * size);
      assert.equal(await page.locator("#net span").count(), 6 * size * size);
      const home = await state();
      assert.equal((await api({ op: "state", cfen: home })).state.size, size);
      const moved = await api({ op: "twist", cfen: home, moves: `${size}R` });
      assert.equal(await expected(moved.state.cfen, `${size}R'`), home);
      samples.push({ size, selectMs: Date.now() - start });
    }
    assert.equal(await page.locator("#solve").isDisabled(), true);
    for (const moves of ["10R", "10R'", "10R2", "10Rw", "20U", "20Fw2"]) {
      const home = await state(), next = await expected(home, moves);
      const inverse = moves.endsWith("2") ? moves : moves.endsWith("'") ? moves.slice(0, -1) : moves + "'";
      assert.equal(await expected(next, inverse), home);
    }
    return { samples };
  });
  await check("A1 rail, magnifier, layer 10 preview, commit, exact undo/redo at 390px", async () => {
    const home = await state();
    // Use the rail's keyboard path, which is also accessible without dragging.
    await page.locator("#slice-rail").focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#turn-layer").inputValue(), "10");
    assert.equal(await page.locator("#focus-grid .selected").count(), 5);
    assert.equal(await page.locator("#cube [data-focus]").count(), 20);
    await shot("20x20-rail-390");
    await startPreview();
    assert.equal(await state(), home, "preview does not change the puzzle");
    await shot("20x20-preview-390");
    await page.mouse.up();
    await idle();
    const changed = await expected(home, "10R");
    assert.equal(await state(), changed);
    await page.locator("#undo").click();
    assert.equal(await state(), home);
    await page.locator("#redo").click();
    assert.equal(await state(), changed);
    await shot("20x20-committed-390");
    await page.locator("#reset").click();
    return { token: "10R", previewStickers: 80, exactUndoRedo: true };
  });
  await check("A1 single-touch layer 10 commits once and replays exactly", async () => {
    const home = await state(), p = await focusPoint();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...p, id: 31 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: p.x, y: p.y - 65, id: 31 }] });
    assert.equal(await state(), home);
    assert.equal(await page.locator('[data-turning="true"]').count(), 80);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await idle();
    const changed = await expected(home, "10R");
    assert.equal(await state(), changed);
    await page.locator("#undo").click(); assert.equal(await state(), home);
    assert.equal(await page.locator("#undo").isDisabled(), true);
    await page.locator("#redo").click(); assert.equal(await state(), changed);
    await page.locator("#reset").click();
    await cdp.detach();
  });
  await check("A1 magnifier selects every R layer including the far half", async () => {
    const home = await state();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#slice-rail").focus(); await page.keyboard.press("Home");
    for (let depth = 1; depth <= 20; depth++) {
      const p = await focusPoint();
      await page.mouse.move(p.x, p.y); await page.mouse.down();
      await page.mouse.move(p.x, p.y - 65, { steps: 3 });
      const wanted = depth === 1 || depth === 20 ? 480 : 80;
      assert.equal(await page.locator('[data-turning="true"]').count(), wanted);
      await page.mouse.up(); await idle();
      assert.equal(await state(), await expected(home, `${depth}R`), `magnifier R layer ${depth}`);
      await page.locator("#reset").click();
      await page.locator("#slice-rail").focus(); await page.keyboard.press("ArrowRight");
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator("#turn-layer").selectOption("10");
    return { layers: 20 };
  });
  await check("A1 orbit over stickers preserves state and history", async () => {
    const home = await state();
    await page.locator("#orbit-mode").click();
    const p = await focusPoint();
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    await page.mouse.move(p.x + 60, p.y - 35, { steps: 5 }); await page.mouse.up();
    await unchanged(home);
    await page.locator("#orbit-mode").click();
    await page.locator("#stage").focus();
    for (const key of ["ArrowRight", "ArrowUp", "ArrowLeft", "ArrowDown"]) await page.keyboard.press(key);
    await unchanged(home);
    await page.locator("#home-view").click();
  });
  for (const cancellation of ["pointercancel", "lost capture", "window blur", "focus loss", "Escape", "back to start"]) {
    await check(`A2 canceled ${cancellation} commits zero turns`, async () => {
      const home = await state(), p = await startPreview();
      if (cancellation === "pointercancel") await page.locator("#stage").dispatchEvent("pointercancel", { pointerId: 1, pointerType: "mouse" });
      if (cancellation === "lost capture") await page.locator("#stage").evaluate(node => node.releasePointerCapture(1));
      if (cancellation === "window blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      if (cancellation === "focus loss") await page.locator("#home-view").focus();
      if (cancellation === "Escape") await page.keyboard.press("Escape");
      if (cancellation === "back to start") await page.mouse.move(p.x, p.y, { steps: 5 });
      await page.mouse.up();
      await unchanged(home);
    });
  }
  await check("A2 ambiguous diagonal commits zero turns", async () => {
    const home = await state();
    await page.locator("#stage").scrollIntoViewIfNeeded();
    const p = await page.evaluate(async () => {
      const { Vector3 } = await import('./three.module.js');
      const tile=inputView.glStickers.find(t=>t.face==='F' && t.index===210);
      inputView.scene.updateMatrixWorld(true);
      const q=inputView.model.localToWorld(new Vector3().setFromMatrixPosition(tile.matrix)).project(inputView.glCamera);
      const b=inputView.stage.getBoundingClientRect(); return {x:b.x+(q.x+1)*b.width/2,y:b.y+(1-q.y)*b.height/2};
    });
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    const delta = await page.evaluate(() => {
      const [a, b] = inputView.drag.candidates.map(candidate => candidate.direction);
      return { x: (a[0] + b[0]) * 80, y: (a[1] + b[1]) * 80 };
    });
    await page.mouse.move(p.x + delta.x, p.y + delta.y, { steps: 6 });
    assert.equal(await page.locator('[data-turning="true"]').count(), 0);
    await page.mouse.up(); await unchanged(home);
    return { delta };
  });
  await check("A2 real multi-pointer pinch cancels preview", async () => {
    const home = await state(), p = await focusPoint();
    const cdp = await context.newCDPSession(page);
    const touch = (id, x, y) => ({ id, x, y, radiusX: 5, radiusY: 5, force: 1 });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touch(11, p.x, p.y)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [touch(11, p.x, p.y - 55)] });
    assert.equal(await page.locator('[data-turning="true"]').count(), 80);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touch(11, p.x, p.y - 55), touch(12, p.x + 30, p.y)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [touch(11, p.x - 20, p.y - 65), touch(12, p.x + 50, p.y)] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await unchanged(home);
    await cdp.detach();
  });
  await check("A2 numeric slice and wide keys, queued rapid turns, exact history", async () => {
    const home = await state();
    await page.locator("#stage").focus();
    await page.keyboard.type("10");
    assert.equal(await page.locator("#turn-layer").inputValue(), "10");
    await page.keyboard.press("w");
    assert.equal(await page.locator("#turn-width").inputValue(), "wide");
    await page.keyboard.type("ruf");
    const end = await expected(home, "10Rw 10Uw 10Fw");
    await page.waitForFunction(end => document.getElementById("cfen").value === end && !document.getElementById("reset").disabled, end);
    for (let count = 2; count >= 0; count--) {
      await page.locator("#undo").click();
      assert.equal(await state(), await expected(home, ["10Rw", "10Uw", "10Fw"].slice(0, count).join(" ")));
    }
    assert.equal(await page.locator("#undo").isDisabled(), true);
    for (let count = 1; count <= 3; count++) {
      await page.locator("#redo").click();
      assert.equal(await state(), await expected(home, ["10Rw", "10Uw", "10Fw"].slice(0, count).join(" ")));
    }
    assert.equal(await state(), end);
    await page.locator("#reset").click();
    await page.locator("#turn-width").selectOption("single");
    return { tokens: ["10Rw", "10Uw", "10Fw"], commits: 3 };
  });
  await check("A2 enabled manual turns interrupt computation", async () => {
    const records = await manualDuringCompute(page);
    await page.locator('#reset').click();
    return { records };
  });
  await check("A2 enabled Undo and Redo interrupt computation", async () => {
    const records = await historyDuringCompute(page);
    await page.locator('#reset').click();
    return { records };
  });
  await check("A2 pending manual turns exclude playback", async () => {
    const record = await queuedPlayback(page);
    await page.locator('#reset').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    return record;
  });
  await check("A2 pending history restore preserves committed moves", async () => {
    const result = await historyRestore(page);
    await page.locator("#reset").click();
    return result;
  });
  await check("A2 reduced motion follows preference changes", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => inputView.reducedMotion);
    await page.locator("#stage").focus();
    await page.keyboard.press("r"); await idle();
    assert.equal(await page.evaluate(() => inputView.preview), null);
    assert.equal(await page.locator("#cube .turn-surface").count(), 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => !inputView.reducedMotion);
    await page.locator("#reset").click();
  });
  await check("A3 original constant frame-work budget at 7×7 and 20×20", async () => {
    await page.evaluate(async () => {
      const { ExplorerView } = await import("./explorer-view.js");
      const draw = ExplorerView.prototype.setLayerAngle;
      globalThis.frameWork = [];
      ExplorerView.prototype.setLayerAngle = function (...args) {
        if (!this.preview) return draw.apply(this, args);
        const observer = new MutationObserver(() => {});
        observer.observe(this.root, { subtree: true, attributes: true, childList: true });
        const start = performance.now();
        const result = draw.apply(this, args);
        const records = observer.takeRecords(); observer.disconnect();
        frameWork.push({ ms: performance.now() - start, mutations: records.length,
          points: records.filter(r => r.attributeName === "points").length,
          nodes: records.reduce((n, r) => n + r.addedNodes.length + r.removedNodes.length, 0) });
        return result;
      };
    });
    for (const size of [7, 20]) {
      await page.locator("#size").selectOption(String(size));
      await page.locator("#speed").selectOption("460", { force: true });
      await page.locator("#stage").scrollIntoViewIfNeeded();
      await page.evaluate(() => { frameWork.length = 0; document.getElementById("cube").dataset.measureFrames = "true"; });
      for (const key of ["r", "u", "f", "l", "b"]) { await page.locator("#stage").focus(); await page.keyboard.press(key); await idle(); }
      const samples = await page.evaluate(() => frameWork);
      assert.ok(samples.length >= 10);
      assert.ok(samples.every(s => s.mutations <= 2 && s.points === 0 && s.nodes === 0), "two writes per frame; no geometry writes or DOM rebuilds");
      const times = samples.map(s => s.ms).sort((a,b) => a-b);
      metrics.push({ size, width, samples: samples.length, p95Ms: times[Math.floor(times.length * .95)], maxMs: times.at(-1), maxMutations: Math.max(...samples.map(s => s.mutations)), points: 0, nodes: 0 });
      await page.locator("#cube").evaluate(node => node.removeAttribute("data-measure-frames"));
    }
    return { metrics, realDevice: "not_measured", timingBudgets: "diagnostic; deterministic original frame-work budget enforced" };
  });
  await check("A3 desktop and phone screenshots with long sequences and empty/single/limit states", async () => {
    await page.locator("#turn-layer").selectOption("10");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.locator("#reset").click();
      await shot(`20x20-empty-${width}`);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.locator("#stage").focus(); await page.keyboard.press("r"); await idle();
      await shot(`20x20-single-${width}`);
      await page.locator("#algorithm").fill("10Rw 11Uw' 12Fw2 13Lw 14Dw' 15Bw2 16Rw 17Uw' 18Fw2 19Lw 20Dw' 10B");
      await page.locator("#run-algorithm").click(); await idle();
      await page.waitForFunction(() => document.getElementById("progress").textContent === "12 / 12");
      assert.equal(await page.locator("#sequence-moves button").count(), 12);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await shot(`20x20-sequence-limit-${width}`);
      await page.locator("#view-net").click(); await shot(`20x20-net-${width}`); await page.locator("#view-3d").click();
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    return { sequenceItems: 12, sizeLimit: 20, listLimit: "existing scroll region; no item cap" };
  });
  await check("A4 session size boundary and 20×20 reload", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#algorithm").fill("10Rw U 20F");
    await page.locator("#run-algorithm").click(); await idle();
    await page.waitForFunction(() => document.getElementById("progress").textContent === "3 / 3");
    for (const request of [{ op: "state", size: 21 }, { op: "twist", size: 20, moves: "21R" },
      { op: "state", cfen: "YB|Y401/R400/B400/W400/O400/G400" }, { op: "solve", size: 20 }]) {
      const rejected = await page.evaluate(request => JSON.parse(cubeAPI(JSON.stringify(request))), request);
      assert.equal(rejected.ok, false);
    }
    const before = await state(), url = page.url();
    events.push(...await page.evaluate(() => inputTrace.splice(0)));
    await page.reload(); await idle();
    assert.equal(await state(), before);
    assert.equal(await page.locator("#size").inputValue(), "20");
    assert.equal(page.url(), url);
    const validation = await page.evaluate(async () => {
      const { sessionSize } = await import("./session.js");
      return ["0", "1", "21", "020", "2x"].map(text => { try { sessionSize(text); return false; } catch { return true; } });
    });
    assert.ok(validation.every(Boolean));
  });
  await check("A4 rejected replacement preserves playback and selected net survives size changes", async () => {
    await page.locator("#size").selectOption("3"); await idle();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#algorithm").fill("R U");
    await page.locator("#run-algorithm").click(); await idle();
    await page.waitForFunction(() => document.getElementById("progress").textContent === "2 / 2");
    await page.locator("#algorithm").fill(Array(4097).fill("R").join(" "));
    await page.locator("#run-algorithm").click();
    await page.waitForFunction(() => document.getElementById("notice").textContent.includes("4096"));
    assert.equal(await page.locator("#playback").isVisible(), true);
    assert.equal(await page.locator("#sequence-moves button").count(), 2);
    await page.locator("#algorithm").fill("R");
    await page.reload(); await idle();
    assert.equal(await page.locator("#sequence-moves button").count(), 2);
    assert.equal(await page.locator("#playback").isVisible(), true);
    await page.locator("#view-net").click();
    for (const size of ["4", "h2", "3"]) {
      await page.locator("#size").selectOption(size); await idle();
      // The first 4D selection awaits a lazy module while Reset remains enabled.
      await page.waitForFunction(value => {
        const snapshot = cubeExplorer.snapshot();
        return snapshot.dimension === (value.startsWith("h") ? 4 : 3) &&
          snapshot.state.size === Number(value.replace("h", ""));
      }, size);
      assert.equal(await page.locator("#view-net").getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator("#net").isVisible(), size !== "h2");
      assert.equal(await page.locator("#stage").isVisible(), false);
    }
    await page.locator("#view-3d").click();
  });
  assert.deepEqual(errors, []);
} finally {
  await writeFile(path.join(evidence, "interaction-traces.json"), JSON.stringify({ results, events: [...events, ...await page.evaluate(() => inputTrace).catch(() => [])], metrics, realDevice: "not_measured", errors }, null, 2) + "\n");
  await context.tracing.stop({ path: path.join(evidence, "pointer-trace.zip") });
  await browser.close();
}
