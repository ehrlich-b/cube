import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, readdir, writeFile, lstat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { runtimeAssets } from "./build-pages.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const run = (tool, args) => execFileSync(tool, args, { cwd: root, encoding: "utf8" }).trim();
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// Packaging never downloads or generates solver tables. Their containers remain
// byte-for-byte intact; only HTTP-compressible files get gzip companions.
export async function sealRelease(directory, { fixture = false } = {}) {
  const source = run("git", ["rev-parse", "HEAD"]);
  if (run("git", ["status", "--porcelain"])) throw new Error("Release requires clean committed source");
  const { version } = JSON.parse(await readFile(path.join(directory, "version.json")));
  const inputs = {};
  for (const name of run("git", ["ls-files"]).split("\n")) inputs[name] = sha256(await readFile(path.join(root, name)));
  const files = {};
  for (const name of (await readdir(directory)).sort()) {
    const file = path.join(directory, name);
    if (!(await lstat(file)).isFile()) throw new Error(`Nonregular runtime file: ${name}`);
    const bytes = await readFile(file);
    files[name] = { bytes: bytes.length, sha256: sha256(bytes), lazy: /\.bin\.[a-f0-9]{16}\.gz$/.test(name) };
    if (name === "library" || /\.(html|css|js|svg|wasm|json|txt)$/.test(name)) {
      const zipped = gzipSync(bytes, { level: 9, mtime: 0 });
      await writeFile(`${file}.gz`, zipped);
      files[name].gzipBytes = zipped.length;
    }
  }
  const release = {
    source, tree: run("git", ["rev-parse", "HEAD^{tree}"]), version,
    release: `${source.slice(0, 12)}-${version}`, fixture,
    toolchain: { go: run("go", ["version"]), node: process.version,
      npm: run("npm", ["--version"]), platform: `${process.platform}/${process.arch}`,
      wasm: JSON.parse(await readFile(path.join(root, ".scratch/wasm-build.json"))) },
    inputs, files,
    bytes: { runtime: Object.values(files).reduce((n, f) => n + f.bytes, 0),
      lazy: Object.values(files).filter(f => f.lazy).reduce((n, f) => n + f.bytes, 0),
      initialGzip: Object.values(files).filter(f => !f.lazy).reduce((n, f) => n + (f.gzipBytes ?? f.bytes), 0) },
    capabilities: { solve: [2, 3, 4, 5, 6, 7], runtime: "same-origin static files", renderer: "explorer-view.js, cube-view.js and hyper-view.js", hypercube: [2, 3],
      explore: Array.from({ length: 19 }, (_, i) => i + 2), sharedDlCubeMigration: "blocked; separate infrastructure work" },
    runtimeAssets,
  };
  const metadata = Buffer.from(JSON.stringify(release, null, 2) + "\n");
  await writeFile(path.join(directory, "release.json"), metadata);
  await writeFile(path.join(directory, "release.json.gz"), gzipSync(metadata, { level: 9, mtime: 0 }));
  const rows = [];
  for (const name of (await readdir(directory)).sort()) rows.push(`${sha256(await readFile(path.join(directory, name)))}  ${name}`);
  await writeFile(path.join(directory, "SHA256SUMS"), rows.join("\n") + "\n");
  console.log(`Sealed ${release.release}: ${release.bytes.runtime} runtime bytes; ${release.bytes.initialGzip} initial gzip bytes`);
  return release;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await sealRelease(path.join(root, "dist/web"));
