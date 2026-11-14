import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readlink, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import net from "node:net";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { exportPages, readRuntimeAssets, runtimeAssets, exportedFiles } from "../build-pages.mjs";
import { sealRelease, sha256 } from "../build-release.mjs";
import { checkReleaseBytes, measureReleaseBytes } from "./release-bytes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
assert.ok(process.env.RELEASE_EVIDENCE, "Set RELEASE_EVIDENCE to an output directory outside the checkout");
const evidence = path.resolve(process.env.RELEASE_EVIDENCE);
assert.ok(evidence !== root.slice(0, -1) && !evidence.startsWith(root), "Evidence must stay outside the checkout");
await mkdir(evidence, { recursive: true });
const output = await mkdtemp(path.join(evidence, "release-"));
process.env.TMPDIR = process.env.TMP = process.env.TEMP = output;
const mode = process.argv[2] || "all";
assert.ok(["all", "artifact", "hosting", "browser", "instructions"].includes(mode));
const run = (tool, args) => execFileSync(tool, args, { cwd: root, encoding: "utf8", env: process.env, stdio: ["ignore", "pipe", "pipe"] }).trim();
const helper = path.join(root, "web/deploy/release.py");
const deploy = (...args) => run("python3", [helper, ...args]);
const candidate = path.join(root, "dist/web");
const release = JSON.parse(await readFile(path.join(candidate, "release.json")));
const report = { source: run("git", ["rev-parse", "HEAD"]), mode, checks: [], output };
const pass = message => { report.checks.push(message); console.log(`PASS ${message}`); };
let nginx, browser;

async function artifact() {
  deploy("verify", candidate);
  assert.equal(release.source, report.source);
  assert.equal(release.fixture, false);
  assert.equal(run("git", ["status", "--porcelain"]), "");
  for (const [name, digest] of Object.entries(release.inputs)) assert.equal(sha256(await readFile(path.join(root, name))), digest, name);
  const expected = path.join(output, "expected-runtime");
  await exportPages(await readRuntimeAssets(path.join(root, "web")), expected);
  assert.equal(JSON.parse(await readFile(path.join(expected, "version.json"))).version, release.version);
  for (const name of await exportedFiles(expected)) assert.deepEqual(await readFile(path.join(candidate, name)), await readFile(path.join(expected, name)), name);
  assert.equal(Object.keys(release.files).length, runtimeAssets.length + 2);
  assert.equal(release.bytes.lazy, Object.values(release.files).filter(file => file.lazy).reduce((sum, file) => sum + file.bytes, 0));
  const measured = measureReleaseBytes(new Map(await Promise.all(Object.keys(release.files).map(async name => [name, await readFile(path.join(candidate, name))]))));
  assert.deepEqual(release.bytes, measured.bytes, "independent release asset byte totals");
  checkReleaseBytes(measured.bytes);
  const listed = new Set(await exportedFiles(candidate));
  for (const [name, receipt] of Object.entries(release.files)) {
    if (!/\.(html|css|js|svg)$/.test(name)) continue;
    const body = await readFile(path.join(candidate, name), "utf8");
    assert.doesNotMatch(body.replaceAll('https://gitlab.com/ehrlich-b/cube', ''), /(?:\b(?:fetch|importScripts)\s*\(|\bnew URL\s*\(|\bfrom\s+|\bimport\s+|\b(?:src|href)=)["'](?:https?:)?\/\//, `${name}: no runtime CDN/API`);
    for (const [, asset] of body.matchAll(/\.\/([\w.-]+\.(?:html|css|js|svg|wasm|gz|json))\b/g)) assert.ok(listed.has(asset), `${name} -> ${asset}`);
    assert.ok(receipt.bytes > 0);
  }
  await cp(candidate, path.join(output, "candidate"), { recursive: true });
  await writeFile(path.join(output, "source-toolchain-bytes.json"), JSON.stringify(release, null, 2) + "\n");
  pass("complete candidate, source/toolchain/byte receipts, exact same-source runtime graph and SHA256SUMS");
}

function request(url, encoding = "identity") {
  return new Promise((resolve, reject) => {
    http.get(url, { headers: { "Accept-Encoding": encoding } }, response => {
      const chunks = [];
      response.on("data", bytes => chunks.push(bytes));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on("error", reject);
    }).on("error", reject);
  });
}

async function fixture() {
  const host = path.join(output, "host");
  deploy("init", host);
  const assets = await readRuntimeAssets(path.join(root, "web"));
  const fixtures = [];
  for (const label of ["previous", "concurrent"]) {
    const altered = new Map(assets);
    altered.set("app.js", Buffer.concat([assets.get("app.js"), Buffer.from(`\n// ${label} release fixture\n`)]));
    const directory = path.join(output, label);
    await exportPages(altered, directory);
    fixtures.push({ directory, meta: await sealRelease(directory, { fixture: true }) });
  }
  const [a, c] = fixtures;
  deploy("stage", host, a.directory);
  deploy("activate", host, a.meta.release);
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const nginxBin = process.env.NGINX_BIN || "nginx";
  const version = spawnSync(nginxBin, ["-V"], { encoding: "utf8" });
  assert.equal(version.status, 0, version.error?.message || version.stderr);
  report.nginx = version.stdout + version.stderr;
  report.python = run("python3", ["--version"]);
  report.browserExecutable = process.env.CHROMIUM_PATH || chromium.executablePath();
  let server = await readFile(path.join(root, "web/deploy/cube.conf"), "utf8");
  server = server.slice(server.indexOf("server {", server.indexOf("server {") + 1))
    .replace("listen 443 ssl;", `listen 127.0.0.1:${port};`)
    .replace(/^\s*ssl_(?:certificate|certificate_key|protocols).*;\n/gm, "")
    .replaceAll("@CUBE_ROOT@", host)
    .replace("@MIME_TYPES@", path.join(output, "mime.types"))
    .replaceAll("@IMMUTABLE_CONFIG@", path.join(root, "web/deploy/cube-immutable.conf"))
    .replaceAll("@SERVER_NAME@", "localhost");
  await writeFile(path.join(output, "mime.types"), "types { text/html html; text/css css; text/javascript js; application/json json; image/svg+xml svg; }\n");
  const config = path.join(output, "nginx.conf");
  await writeFile(config, `daemon off;\nworker_processes 1;\npid ${output}/nginx.pid;\nerror_log ${output}/nginx-error.log;\nevents { worker_connections 128; }\nhttp { access_log ${output}/nginx-access.log; client_body_temp_path ${output}/body; proxy_temp_path ${output}/proxy; fastcgi_temp_path ${output}/fastcgi; uwsgi_temp_path ${output}/uwsgi; scgi_temp_path ${output}/scgi; ${server} }\n`);
  run(nginxBin, ["-t", "-p", output, "-c", config]);
  nginx = spawn(nginxBin, ["-p", output, "-c", config], { stdio: ["ignore", "pipe", "pipe"] });
  const nginxErrors = [];
  nginx.stderr.on("data", data => nginxErrors.push(data.toString()));
  nginx.on("error", error => nginxErrors.push(error.message));
  for (let i = 0; ; i++) {
    try { assert.equal((await request(origin + "/")).status, 200); break; }
    catch (error) { if (i === 100) throw new Error(`nginx startup: ${nginxErrors.join("")} ${error}`); await new Promise(resolve => setTimeout(resolve, 30)); }
  }
  return { host, origin, a, c };
}

async function headers({ origin, a }) {
  const rows = [];
  const redirect = await request(`${origin}/library`);
  assert.equal(redirect.status, 308);
  assert.equal(new URL(redirect.headers.location, origin).pathname, '/library/');
  for (const name of ["", "index.html", "library/", "library/index.html", "version.json", "release.json"]) {
    for (const encoding of ["identity", "gzip"]) {
      const response = await request(`${origin}/${name}`, encoding);
      assert.equal(response.status, 200);
      assert.equal(response.headers["cache-control"], "no-cache");
      assert.equal(response.headers["x-content-type-options"], "nosniff");
      assert.match(response.headers["content-type"], /html|json/);
      assert.equal(response.headers["content-encoding"], encoding === "gzip" ? "gzip" : undefined);
      if (encoding === "gzip") assert.match(response.headers.vary, /Accept-Encoding/);
      const body = encoding === "gzip" ? gunzipSync(response.body) : response.body;
      assert.deepEqual(body, await readFile(path.join(a.directory, name === 'library/' ? 'library/index.html' : name || "index.html")));
      rows.push({ name, encoding, status: response.status, headers: response.headers });
    }
  }
  for (const name of Object.keys(a.meta.files).filter(name => name.includes(a.meta.version))) {
    const type = name.endsWith(".html") ? "text/html" : name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
    for (const encoding of ["identity", "gzip"]) {
      const response = await request(`${origin}/${name}`, encoding);
      assert.equal(response.status, 200);
      assert.equal(response.headers["content-type"], type);
      assert.equal(response.headers["cache-control"], "public, max-age=31536000, immutable");
      const zipped = encoding === "gzip" && !name.endsWith(".gz");
      assert.equal(response.headers["content-encoding"], zipped ? "gzip" : undefined);
      if (zipped) assert.match(response.headers.vary, /Accept-Encoding/);
      assert.deepEqual(zipped ? gunzipSync(response.body) : response.body, await readFile(path.join(a.directory, name)));
      rows.push({ name, encoding, status: response.status, headers: response.headers });
    }
  }
  for (const name of ["missing.js", `missing.${a.meta.version}.wasm`, `missing.${a.meta.version}.gz`, `missing.${a.meta.version}.js`, "nested/path", "app.js"]) {
    const response = await request(`${origin}/${name}`);
    assert.equal(response.status, 404);
    assert.doesNotMatch(response.headers["cache-control"] || "", /immutable/);
    rows.push({ name, status: response.status, headers: response.headers });
  }
  await writeFile(path.join(output, "headers.json"), JSON.stringify(rows, null, 2) + "\n");
  pass("actual nginx / and /index.html, MIME/cache/gzip/Vary/container bytes and missing-asset 404");
}

async function transactions({ host, origin, a, c }) {
  const initial = await readlink(path.join(host, "current"));
  const refused = [];
  const refusal = (...args) => {
    assert.throws(() => {
      try { deploy(...args); }
      catch (error) { refused.push({ args, status: error.status, stderr: error.stderr.toString() }); throw error; }
    });
  };
  // An interrupted upload is left intact for diagnosis and must not activate.
  const partial = path.join(host, "staging", release.release);
  await mkdir(partial);
  await cp(path.join(candidate, "index.html"), path.join(partial, "index.html"));
  refusal("activate", host, release.release);
  assert.equal(await readlink(path.join(host, "current")), initial);
  // A separate root tests collision refusal without repairing/removing a file.
  const collisionHost = path.join(output, "collision-host");
  deploy("init", collisionHost);
  deploy("stage", collisionHost, candidate);
  const collision = `app.${release.version}.js`;
  await writeFile(path.join(collisionHost, "assets", collision), "deliberate immutable collision\n");
  refusal("activate", collisionHost, release.release);
  assert.equal(await readlink(path.join(collisionHost, "current")), "releases/maintenance");
  // Concurrent transactions use another root; the interrupted upload is retained.
  const concurrentHost = path.join(output, "concurrent-host");
  const oldUmask = process.umask(0o077);
  try { deploy("init", concurrentHost); }
  finally { process.umask(oldUmask); }
  for (const name of ["assets", "staging", "releases", "releases/maintenance"]) assert.equal((await stat(path.join(concurrentHost, name))).mode & 0o777, 0o755);
  assert.equal((await stat(path.join(concurrentHost, "releases/maintenance/index.html"))).mode & 0o777, 0o644);
  for (const item of [candidate, a.directory, c.directory]) deploy("stage", concurrentHost, item);
  deploy("activate", concurrentHost, a.meta.release);
  const activate = id => new Promise((resolve, reject) => {
    const child = spawn("python3", [helper, "activate", concurrentHost, id]);
    let log = "";
    child.stdout.on("data", data => log += data);
    child.stderr.on("data", data => log += data);
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve(log) : reject(new Error(log)));
  });
  const results = await Promise.all([activate(release.release), activate(c.meta.release)]);
  const current = await readlink(path.join(concurrentHost, "current"));
  assert.equal((await stat(path.join(concurrentHost, current))).mode & 0o777, 0o755);
  for (const name of ["index.html", "release.json", "PREVIOUS"]) assert.equal((await stat(path.join(concurrentHost, current, name))).mode & 0o777, 0o644);
  const previous = (await readFile(path.join(concurrentHost, current, "PREVIOUS"), "utf8")).trim();
  assert.ok([`releases/${release.release}`, `releases/${c.meta.release}`].includes(current));
  assert.equal(previous, current.endsWith(release.release) ? `releases/${c.meta.release}` : `releases/${release.release}`);
  deploy("rollback", concurrentHost, path.basename(current));
  assert.equal(await readlink(path.join(concurrentHost, "current")), previous);
  refusal("rollback", concurrentHost, path.basename(current));
  await writeFile(path.join(output, "transactions.json"), JSON.stringify({ initial, interrupted: partial, collisionHost, refused, results, current, previous }, null, 2) + "\n");
  assert.equal((await request(origin + "/release.json")).status, 200);
  pass("interrupted upload and immutable collision refuse activation; concurrent activations serialize; guarded rollback");
}

async function browserTests({ host, origin, a }) {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  report.browser = browser.version();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const requests = [], external = [], errors = [], deniedProbes = [];
  let corrupt = false, corruptions = 0;
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    if (url.href === "https://runtime-denied.invalid/control") { deniedProbes.push(url.href); return route.abort("blockedbyclient"); }
    if (url.origin !== origin || route.request().method() !== "GET") { external.push(url.href); return route.abort("blockedbyclient"); }
    if (corrupt && /^\/coordinates-web-v1\.bin\./.test(url.pathname)) {
      const response = await route.fetch();
      const body = Buffer.from(await response.body());
      body[body.length - 1] ^= 1;
      corruptions++;
      return route.fulfill({ response, body });
    }
    return route.continue();
  });
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  const page = await context.newPage();
  const idle = async (page, size = 3) => page.waitForFunction(size => !document.getElementById("reset").disabled && document.querySelectorAll(".sticker").length === size * size * 6, size, { timeout: 120000 });
  const solve = async page => {
    const before = await page.locator("#cfen").inputValue();
    await page.locator("#solve").click();
    await page.waitForFunction(() => document.getElementById("notice").textContent.startsWith("Solution ready"), null, { timeout: 120000 });
    const moves = (await page.locator("#sequence-moves button").allTextContents()).join(" ");
    assert.ok(moves.length);
    const replay = await page.evaluate(({ cfen, moves }) => JSON.parse(globalThis.cubeAPI(JSON.stringify({ op: "twist", cfen, moves }))), { cfen: before, moves });
    assert.equal(replay.ok, true);
    assert.equal(replay.data.state.solved, true);
    return { start: before, moves, solved: replay.data.state.cfen };
  };
  await page.goto(origin + "/#size=7&scramble=R+U");
  await idle(page, 7);
  assert.equal(await page.evaluate(() => fetch("https://runtime-denied.invalid/control").then(() => false, () => true)), true);
  assert.deepEqual(deniedProbes, ["https://runtime-denied.invalid/control"], "external denial control is intercepted before network");
  assert.equal(requests.some(url => /\.bin\./.test(url)), false, "old tab leaves all solver data lazy");
  // Warm the old worker without loading tables, then retain it across switch.
  await page.evaluate(async version => {
    globalThis.retainedWorker = new Worker(`./worker.${version}.js`, { type: "module" });
    await new Promise((resolve, reject) => {
      retainedWorker.onmessage = ({ data }) => { if (data.ok === true) resolve(); else if (data.ok === false) reject(new Error(data.error)); };
      retainedWorker.onerror = event => reject(new Error(event.message));
      retainedWorker.postMessage({ id: 1, request: { op: "state", size: 7 } });
    });
  }, a.meta.version);
  assert.equal(requests.some(url => /\.bin\./.test(url)), false);
  deploy("stage", host, candidate);
  const oldBefore = requests.length;
  deploy("activate", host, release.release);
  assert.equal(JSON.parse((await request(origin + "/release.json")).body).release, release.release);
  const retained = await page.evaluate(async () => new Promise((resolve, reject) => {
    retainedWorker.onmessage = ({ data }) => { if (data.ok === true) resolve(data.data); else if (data.ok === false) reject(new Error(data.error)); };
    retainedWorker.postMessage({ id: 2, request: { op: "solve", size: 7, moves: "R U" } });
  }));
  assert.equal(retained.state.solved, true);
  const oldSolve = await solve(page);
  assert.ok(requests.slice(oldBefore).some(url => url.includes(`nxn-7-v1.bin.${a.meta.version}.gz`)));
  assert.ok(requests.slice(oldBefore).some(url => url.includes(`coordinates-web-v1.bin.${a.meta.version}.gz`)));
  const candidatePage = await context.newPage();
  await candidatePage.goto(origin + "/index.html#scramble=R+U");
  await idle(candidatePage);
  assert.ok((await candidatePage.locator('script[type="module"]').getAttribute("src")).includes(release.version));
  const beforeFault = await candidatePage.locator("#cfen").inputValue();
  corrupt = true;
  await candidatePage.locator("#solve").click();
  await candidatePage.locator("#notice.error").waitFor();
  await idle(candidatePage);
  assert.match(await candidatePage.locator("#notice").textContent(), /Solver data.*verified/);
  assert.equal(await candidatePage.locator("#cfen").inputValue(), beforeFault);
  assert.ok(corruptions > 0);
  corrupt = false;
  const retry = await solve(candidatePage);
  const solves = [];
  for (const size of [2, 3, 4, 5, 6, 7]) {
    await candidatePage.goto(`${origin}/#size=${size}&scramble=R+U`);
    await idle(candidatePage, size);
    solves.push({ size, ...await solve(candidatePage) });
  }
  // Exercise real worker pattern search as well as the UI solve path.
  const search = await candidatePage.evaluate(async version => {
    const start = JSON.parse(cubeAPI(JSON.stringify({ op: "state", size: 3, moves: "R" }))).data.state.cfen;
    const target = JSON.parse(cubeAPI(JSON.stringify({ op: "state", size: 3 }))).data.state.cfen;
    const worker = new Worker(`./worker.${version}.js`, { type: "module" });
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => { if (data.ok !== undefined) { worker.terminate(); data.ok ? resolve(data.data) : reject(new Error(data.error)); } };
      worker.onerror = event => reject(new Error(event.message));
      worker.postMessage({ id: 1, request: { op: "find", cfen: start, target, maxDepth: 1 } });
    });
  }, release.version);
  assert.equal(search.state.solved, true);
  await candidatePage.screenshot({ path: path.join(output, "release-390.png"), fullPage: true });
  await candidatePage.setViewportSize({ width: 1440, height: 900 });
  await candidatePage.screenshot({ path: path.join(output, "release-1440.png"), fullPage: true });
  // Roll back while both generations of tabs remain alive. All B assets stay.
  const atomicSamples = [];
  const rollback = new Promise((resolve, reject) => {
    const child = spawn("python3", [helper, "rollback", host, release.release]);
    let log = "";
    child.stdout.on("data", data => log += data);
    child.stderr.on("data", data => log += data);
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve(log) : reject(new Error(log)));
  });
  const polling = (async () => {
    for (let index = 0; index < 40; index++) {
      const name = ["", "index.html", "library/index.html", "version.json", "release.json"][index % 5];
      const response = await request(`${origin}/${name}`);
      assert.equal(response.status, 200, "document stays available throughout rollback");
      const allowed = await Promise.all([candidate, a.directory].map(directory => readFile(path.join(directory, name || "index.html"))));
      assert.ok(allowed.some(body => body.equals(response.body)), "each document is one complete generation");
      atomicSamples.push({ name, status: response.status, sha256: sha256(response.body) });
    }
  })();
  const [rollbackLog] = await Promise.all([rollback, polling]);
  assert.equal(JSON.parse((await request(origin + "/release.json")).body).release, a.meta.release);
  const assetRows = [];
  for (const meta of [a.meta, release]) for (const [name, receipt] of Object.entries(meta.files).filter(([name]) => name.includes(meta.version))) {
    const response = await request(`${origin}/${name}`);
    assert.equal(response.status, 200);
    assert.equal(sha256(response.body), receipt.sha256);
    assetRows.push({ name, sha256: receipt.sha256 });
  }
  await candidatePage.goto(`${origin}/index.html#scramble=R+U`);
  await idle(candidatePage);
  assert.ok((await candidatePage.locator('script[type="module"]').getAttribute("src")).includes(a.meta.version));
  assert.deepEqual(external, [], "no external runtime request permitted");
  assert.deepEqual(errors, [], "no uncaught browser errors");
  await writeFile(path.join(output, "browser.json"), JSON.stringify({ requests, external, deniedProbes, errors, corruptions, oldSolve, retry, solves, search, assetRows, rollbackLog, atomicSamples }, null, 2) + "\n");
  await context.close();
  pass("external requests denied; real 2–7 solves and Search replay; corrupt table refused with input preserved and retry succeeds");
  pass("pre-switch 7x7 tab and warmed worker fetch old lazy bytes; atomic rollback retains both fingerprint generations");
}

async function instructions() {
  const text = await readFile(path.join(root, "docs/hosting-design.md"), "utf8");
  for (const term of ["CUBE_ORIGIN", "CUBE_HOST", "Full (strict)", "Proxied", "rollback", "release.py", "dl-cube", "30 days", "--resolve"]) assert.ok(text.includes(term), `Runbook includes ${term}`);
  assert.match(await readFile(path.join(root, "Makefile"), "utf8"), /test-explorer-release: web-release/);
  pass("test-explorer-release target and DNS/deploy/verify/rollback runbook; shared dl-cube remains separate");
}

try {
  await artifact();
  if (["all", "hosting", "browser"].includes(mode)) {
    const host = await fixture();
    await headers(host);
    await browserTests(host);
    // Browser lifecycle leaves the host at A; interrupted transaction stays there.
    await transactions(host);
  }
  await instructions();
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`Release evidence: ${output}`);
} finally {
  if (browser) await browser.close();
  if (nginx && nginx.exitCode === null) {
    const closed = new Promise(resolve => nginx.once("exit", resolve));
    nginx.kill("SIGQUIT");
    await closed;
  }
}
