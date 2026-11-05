// Validate provisioned browser inputs without package installation or table export.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = name => readFile(path.join(root, name));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
try {
  const manifest = JSON.parse(await read("web/browser-inputs.json"));
  const lockBytes = await read("web/package-lock.json");
  assert.equal(sha(lockBytes), manifest.packageLockSha256, "browser input manifest must match the package lock");
  const lock = JSON.parse(lockBytes);
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name || entry.optional && (entry.os && !entry.os.includes(process.platform) || entry.cpu && !entry.cpu.includes(process.arch))) continue;
    const installed = JSON.parse(await read(`web/${name}/package.json`));
    assert.equal(installed.version, entry.version, `provisioned ${name} must match the lock`);
  }
  assert.equal(sha(await read("internal/cube/tables/coordinates-v5.bin.gz")), manifest.nativeCoordinatesSha256,
    "browser coordinates must correspond to the checked native table");
  const destination = path.join(root, "web/coordinates-web-v1.bin.gz");
  const coordinates = path.resolve(process.env.WEB_COORDINATES || destination);
  assert.equal(sha(await readFile(coordinates)), manifest.browserCoordinatesSha256, "browser coordinate export checksum");
  if (coordinates !== destination) await copyFile(coordinates, destination);
  console.log("PASS locked browser dependencies and precomputed coordinate input; no install or table export");
} catch (error) {
  throw new Error("Browser checks need provisioned web/node_modules and the existing coordinate export (WEB_COORDINATES). See docs/explorer.md. " + error.message, { cause: error });
}
