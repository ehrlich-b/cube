import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.resolve(process.argv[2] || path.join(root, "../evidence/explorer-bridge/browser"));
assert.ok(!output.startsWith(root), "screenshots belong outside the checkout");
await mkdir(output, { recursive: true });
process.env.TMPDIR ||= output;
const receipt = JSON.parse(await readFile(path.join(output, "../all/receipt.json")));
const fixture = receipt.adapter.find(item => item.size === 20);
const expected = Object.fromEntries(Object.entries(receipt.replay.find(item => item.size === 20).frames[0].faces));
const types = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".wasm": "application/wasm", ".svg": "image/svg+xml" };
const server = createServer(async (request, response) => {
  try {
    const name = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = path.resolve(root, "." + (name.endsWith("/") ? name + "index.html" : name));
    assert.ok(file.startsWith(root + "web/"));
    response.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const base = `${origin}/web/explorer.html`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"], headless: true });
const context = await browser.newContext({ reducedMotion: "reduce" });
const errors = [], requests = [], screenshots = [], samples = [];
await context.route("**/*", route => {
  const url = route.request().url();
  requests.push(url);
  if (!url.startsWith(origin + "/web/")) return route.abort();
  return route.continue();
});
const page = await context.newPage();
page.on("pageerror", error => errors.push(error.message));
async function idle() { await page.waitForFunction(() => !document.getElementById("reset")?.disabled); }
async function shot(name) {
  const file = `${name}-${page.viewportSize().width}.png`;
  await page.screenshot({ path: path.join(output, file), fullPage: true });
  screenshots.push(file);
}
try {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const begun = performance.now();
    await page.goto(base);
    await idle();
    await page.locator("#size").selectOption("20");
    await idle();
    assert.equal(await page.locator("#cube .sticker").count(), 2400);
    assert.equal(await page.locator("#solve").isDisabled(), true);
    const visibleArea = await page.locator("#cube .svg-tile").evaluateAll(nodes => {
      const area = node => {
        const p = [...node.points];
        return Math.abs(p.reduce((sum, a, i) => {
          const b = p[(i + 1) % p.length]; return sum + a.x*b.y - b.x*a.y;
        }, 0)) / 2;
      };
      return Math.min(...nodes.filter(node => getComputedStyle(node).display !== "none").map(node =>
        area(node.querySelector(".sticker")) / area(node.querySelector(".plastic"))));
    });
    assert.ok(visibleArea >= .25, `colored sticker area vanished: ${visibleArea}`);
    samples.push({ width, minColoredAreaRatio: visibleArea });
    await page.locator("#turn-layer").selectOption("10");
    await shot("empty-20x20");
    samples.push({ width, initial20Ms: performance.now() - begun });

    for (const count of [1, 8, 32]) {
      const moves = Array.from({ length: count }, (_, index) => ["20R", "10Rw'", "20Fw2", "10L", "U2", "10B'", "20Dw", "x'"][index % 8]);
      const params = new URLSearchParams({ size: "20", state: fixture.inputCFEN,
        alg: moves.join(" "), index: "1", title: "Twenty-layer corner and center experiment with far-face replay" });
      await page.goto(base + "#" + params);
      await idle();
      assert.equal(await page.locator("#size").inputValue(), "20");
      assert.equal(await page.locator("#sequence-moves button").count(), count);
      assert.equal(await page.locator("#progress").textContent(), `1 / ${count}`);
      // All 2400 displayed colors must match the independently replayed first move.
      const actual = await page.locator("#cube .sticker").evaluateAll(nodes => Object.fromEntries(
        nodes.map(node => [`${node.dataset.face}:${node.dataset.index}`, node.dataset.color])));
      const wanted = Object.fromEntries(Object.entries(expected).flatMap(([face, values]) => values.map((color, i) => [`${face}:${i}`, color])));
      assert.deepEqual(actual, wanted);
      assert.equal(await page.locator("#solve").isDisabled(), true);
      await page.locator("#turn-layer").selectOption("10");
      await shot(`sequence-${count}`);
      const cfen = await page.locator("#cfen").inputValue();
      await page.reload();
      await idle();
      assert.equal(await page.locator("#cfen").inputValue(), cfen, "exact reload");
    }
    const before = await page.locator("#cfen").inputValue();
    await page.locator("#algorithm").fill("R U 21R");
    await page.locator("#run-algorithm").click();
    await idle();
    assert.match(await page.locator("#notice").textContent(), /invalid/i);
    assert.equal(await page.locator("#cfen").inputValue(), before);
    await shot("invalid-batch");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const timing = await page.evaluate(cfen => {
      const samples = [];
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        const result = JSON.parse(cubeAPI(JSON.stringify({ op: "twist", cfen, moves: "10R" })));
        if (!result.ok) throw new Error(result.error);
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      return { samples, p95Ms: samples[95], maxMs: samples.at(-1) };
    }, fixture.inputCFEN);
    assert.ok(timing.p95Ms < 100, `20x20 headless API p95 ${timing.p95Ms}ms exceeds 100ms regression ceiling`);
    samples.push({ width, twist: timing });
  }
  assert.deepEqual(errors, []);
  assert.ok(requests.every(url => url.startsWith(origin + "/web/")), "all requests local");
  assert.equal(requests.filter(url => /\.bin\.gz/.test(url)).length, 0, "large cubes never fetch solver tables");
  await writeFile(path.join(output, "receipt.json"), JSON.stringify({ head: receipt.head,
    browser: browser.version(),
    question: "Which layer will turn, and can I replay this exact cube?", screenshots, requests, errors, samples,
    qualification: "headless Chromium regression checks; named-device frame/memory budgets are not measured" }, null, 2) + "\n");
  console.log(`PASS browser: 390/1440px, 2400 stickers, 0/1/8/32 moves, invalid batch, reload, no solver fetches; ${output}`);
} finally {
  await context.close();
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
