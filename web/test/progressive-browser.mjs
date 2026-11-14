import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const output = process.env.CUBE_PROGRESSIVE_EVIDENCE;
assert.ok(output, "Set CUBE_PROGRESSIVE_EVIDENCE to an external evidence directory");
await mkdir(output, { recursive: true });
const server = spawn("python3", ["-m", "http.server", "0", "--bind", "127.0.0.1"], { env: { ...process.env, PYTHONUNBUFFERED: "1" }, stdio: ["ignore", "pipe", "pipe"] });
let browser;
try {
  const port = await new Promise((resolve, reject) => {
    let text = "";
    const data = chunk => { text += chunk; const match = text.match(/port (\d+)/); if (match) resolve(Number(match[1])); };
    server.stdout.on("data", data); server.stderr.on("data", data); server.once("error", reject);
  });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
  const fixtures = JSON.parse(await readFile("test/fixtures/progressive.json"));
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      const NativeWorker = Worker;
      globalThis.Worker = class extends NativeWorker {
        constructor(...args) { super(...args); globalThis.testWorker = this; }
        postMessage(data, ...args) { this.request = data; return super.postMessage(data, ...args); }
        set onmessage(handler) {
          this.handler = handler;
          super.onmessage = handler && (event => { if (event.data.type === "incumbent") this.incumbent = event.data; handler(event); });
        }
        get onmessage() { return this.handler; }
      };
    });
    await page.goto(`http://127.0.0.1:${port}/web/explorer.html`);
    await page.waitForFunction(() => !document.getElementById("solve").disabled);
    assert.equal(await page.locator("#keep-searching").isChecked(), false);
    // Realistic compact playback, including the empty state, one move and the
    // existing 64-move display limit with an inline overflow control.
    await page.screenshot({ fullPage: true, path: path.join(output, `empty-${width}.png`) });
    for (const [name, moves] of [["one", "R"], ["limit", Array(65).fill("R").join(" ")]]) {
      await page.goto(`http://127.0.0.1:${port}/web/explorer.html#alg=${encodeURIComponent(moves)}`);
      await page.waitForFunction(count => document.getElementById("sequence-count").textContent === `${count} moves`, moves.split(" ").length);
      await page.waitForFunction(() => !document.getElementById("reset").disabled);
      assert.equal(await page.locator("#play").textContent(), "Play");
      if (name === "limit") assert.equal(await page.locator("[data-more]").textContent(), "+1 more");
      await page.screenshot({ fullPage: true, path: path.join(output, `${name}-${width}.png`) });
    }
    await page.locator("#cfen").fill(fixtures[0]);
    await page.locator("#import").click();
    await page.locator("#keep-searching").check();
    await page.evaluate(() => {
      globalThis.frames = 0; globalThis.countFrames = true;
      const tick = () => { frames++; if (countFrames) requestAnimationFrame(tick); }; requestAnimationFrame(tick);
    });
    await page.locator("#solve").click();
    await page.waitForFunction(() => globalThis.testWorker?.incumbent && document.getElementById("sequence-title").textContent.includes("not proven shortest"));
    await page.waitForTimeout(1000);
    const frames = await page.evaluate(() => { countFrames = false; return globalThis.frames; });
    assert.ok(frames >= 5, `${width}: only ${frames} animation frames during progressive solve`);
    assert.match(await page.locator("#sequence-count").textContent(), /\d+ moves/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ fullPage: true, path: path.join(output, `searching-${width}.png`) });
    // Deliver a real incumbent with an obsolete revision and then an obsolete
    // request ID while the job is still active. Neither may reach playback.
    const before = await page.locator("#sequence-count").textContent();
    await page.evaluate(() => {
      const w = testWorker; const data = { ...w.incumbent, data: { ...w.incumbent.data, moves: [] } };
      w.handler({ data: { ...data, revision: w.request.revision - 1 } });
      w.handler({ data: { ...data, id: w.request.id - 1 } });
    });
    await page.waitForTimeout(30);
    assert.equal(await page.locator("#sequence-count").textContent(), before);
    await page.evaluate(() => { globalThis.lateHandler = testWorker.handler; globalThis.lateData = testWorker.incumbent; });
    const started = Date.now();
    await page.locator("#cancel-task").click();
    await page.waitForFunction(() => !document.getElementById("solve").disabled);
    assert.ok(Date.now() - started < 1000, "Cancel did not promptly release the UI");
    await page.locator("#reset").click();
    const current = await page.locator("#sequence-count").textContent();
    const cfen = await page.locator("#cfen").inputValue();
    await page.evaluate(() => lateHandler({ data: lateData }));
    await page.waitForTimeout(50);
    assert.equal(await page.locator("#sequence-count").textContent(), current);
    assert.equal(await page.locator("#cfen").inputValue(), cfen);
    // Let a subsequent request finish and verify that the retained path is
    // playable, with the same proof label after the budget ends.
    await page.locator("#cfen").fill(fixtures[1]);
    await page.locator("#import").click();
    await page.locator("#solve").click();
    await page.waitForFunction(() => !document.getElementById("solve").disabled);
    assert.match(await page.locator("#sequence-title").textContent(), /not proven shortest/);
    assert.equal(await page.locator("#play").isEnabled(), true);
    await page.locator("#scrubber").fill(await page.locator("#scrubber").getAttribute("max"));
    assert.equal(await page.locator("#cube").getAttribute("data-solved"), "true");
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px: ${frames} animation frames; prompt cancel; stale revision, request and terminated-job incumbents dropped`);
    await page.close();
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await once(server, "exit");
}
