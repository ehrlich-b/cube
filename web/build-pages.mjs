import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { gzipAsync } from "@gfx/zopfli";
import { solverAssetNames } from "./build-solver-assets.mjs";
import { cases } from "./library-data.js";

const root = fileURLToPath(new URL("../", import.meta.url));
export const runtimeAssets = ["index.html", "solver.html", "last-pair.html", "site.css", "finder.css", "library-finder.js", "library-pattern.js", "library-f2l.js", "library-pairs.js", "library.js", "library.css", "library-data.js", "library-cube.js", "library-ways.js", ...cases.map(({ id }) => `ways/${id}.json`), "case.html", "masked.css", "masked-cube.js", "masked-library.js", "masked-routes.js", "masked-search.js", "masked-worker.js", "masked-editor.js", "explorer.html", "strategies.css", "strategies.js", "strategies-data.js", "strategies-coverage.js", "showcase.css", "showcase.js", "four-pairs-worker.js", "showcase-demo.js", "showcase-experiments.js", "showcase-inspector.js", "showcase-compare.js", "solve-receipt.js", "showcase-data.js", "style.css", "icon.svg", "app.js", "follow-guide.js", "follow-recovery.js", "session.js", "cube-view.js", "cube-contract.js", "explorer-view.js", "puzzle-adapter.js", "hyper-view.js", "three.module.js", "three.core.js", "THREE-LICENSE.txt", "engine.js", "worker.js", "cube.wasm", "wasm_exec.js", "solver-assets.js", ...solverAssetNames];

export async function readRuntimeAssets(directory) {
  const assets = new Map();
  for (const name of runtimeAssets) assets.set(name, await readFile(path.join(directory, name)));
  return assets;
}

// Return relative regular-file paths, including the library directory index.
export async function exportedFiles(directory, prefix = "") {
  const files = [];
  for (const entry of await readdir(path.join(directory, prefix), { withFileTypes: true })) {
    const name = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await exportedFiles(directory, name));
    else if (entry.isFile()) files.push(name);
    else throw new Error(`Nonregular runtime file: ${name}`);
  }
  return files.sort();
}

// One fingerprint covers the whole module graph, including Go's matching runtime.
// An unchanged worker cannot accidentally import a newer engine or WASM binary.
export async function exportPages(assets, destination) {
  const prepared = new Map(assets);
  // Keep static import declarations readable for graph auditing. The module
  // body sees these bindings as external names, so their spelling is retained.
  // Include the masked-puzzle modules in the same minified runtime graph.
  // Runtime source files remain readable; only the immutable export is minified.
  for (const name of ["wasm_exec.js", "solver-assets.js", "masked-cube.js", "masked-library.js", "masked-routes.js", "masked-search.js", "masked-worker.js", "masked-editor.js", "library-finder.js", "library-pattern.js", "library-f2l.js", "library-pairs.js", "library.js", "library-cube.js", "library-ways.js", "library-data.js", "strategies.js", "strategies-data.js", "strategies-coverage.js", "showcase.js", "four-pairs-worker.js", "showcase-demo.js", "showcase-experiments.js", "showcase-inspector.js", "showcase-compare.js", "solve-receipt.js", "showcase-data.js", "app.js", "follow-guide.js", "follow-recovery.js", "cube-view.js", "cube-contract.js", "explorer-view.js", "hyper-view.js", "engine.js", "puzzle-adapter.js", "session.js", "worker.js"]) {
    const imports = [];
    const body = assets.get(name).toString("utf8").replace(/^import [^\n]+;[ \t]*$/gm, declaration => {
      imports.push(declaration);
      return "";
    });
    const { code } = await transform(body, { loader: "js", format: "esm", target: "es2022", minify: true, legalComments: "none" });
    const license = name === "wasm_exec.js" ? assets.get(name).toString("utf8").match(/^(?:\/\/[^\n]*\n)+/)?.[0] || "" : "";
    if (name === "library-pairs.js") {
      // Move search needs all 41 lists. Compress their repeated turns together.
      const { pairs } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
      const compressed = Buffer.from(await gzipAsync(Buffer.from(JSON.stringify(pairs)), { numiterations: 15 })).toString("base64");
      prepared.set(name, Buffer.from(`const bytes = Uint8Array.from(atob("${compressed}"), c => c.charCodeAt(0));
export const pairs = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
`));
    } else if (name === "library-data.js") {
      const { cases } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
      // Pack like fields together so the repeated SVG markup doesn't push
      // names, moves and recognition text out of the compression window.
      const fields = Object.keys(cases[0]).map(key => [key, cases.map(c => c[key])]);
      const compressed = Buffer.from(await gzipAsync(Buffer.from(JSON.stringify(fields)), { numiterations: 15 })).toString("base64");
      prepared.set(name, Buffer.from(`const bytes = Uint8Array.from(atob("${compressed}"), c => c.charCodeAt(0));
const fields = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
export const cases = fields[0][1].map((_, i) => Object.fromEntries(fields.map(([key, values]) => [key, values[i]])));
`));
    } else if (name === "strategies-data.js") {
      const compressed = Buffer.from(await gzipAsync(Buffer.from(code), { numiterations: 15 })).toString("base64");
      prepared.set(name, Buffer.from(`const coverage = new URL("./strategies-coverage.js", import.meta.url).href;
const bytes = Uint8Array.from(atob("${compressed}"), c => c.charCodeAt(0));
const source = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
const url = URL.createObjectURL(new Blob([\`import { f2lCases } from "\${coverage}";\n\`, source], { type: "text/javascript" }));
let data;
try { data = await import(url); } finally { URL.revokeObjectURL(url); }
export const { methods, notation, inverse, engineMoves } = data;
`));
    } else prepared.set(name, Buffer.from(license + imports.join("\n") + "\n" + code));
  }
  for (const [name, bytes] of assets) if (name.endsWith(".css")) {
    const { code } = await transform(bytes.toString("utf8"), { loader: "css", target: "es2022", minify: true, legalComments: "none" });
    prepared.set(name, Buffer.from(code));
  }
  for (const [name, bytes] of prepared) if (name.endsWith(".html")) {
    prepared.set(name, Buffer.from(bytes.toString("utf8").replace(/^[ \t]+(?=<)/gm, "")));
  }
  const hash = createHash("sha256");
  for (const name of runtimeAssets) hash.update(name).update("\0").update(assets.get(name)).update("\0").update(prepared.get(name)).update("\0");
  const version = hash.digest("hex").slice(0, 16);
  const names = new Map(runtimeAssets.map(name => [name, name === "index.html" || name === "solver.html" ? name : `${path.parse(name).name}.${version}${path.extname(name)}`]));
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  // The algorithms were published at library/ first. Those links keep working.
  for (const [name, bytes, file, base] of [...[...prepared].map(([name, bytes]) => [name, bytes, names.get(name), "./"]), ["index.html", prepared.get("index.html"), "library/index.html", "../"]]) {
    let body = bytes;
    if (/\.(html|css|js|svg)$/.test(name)) {
      body = bytes.toString("utf8").replace(/\.\/([\w.-]+\.(?:html|css|js|svg|wasm|gz|txt)|ways\/[\w-]+\.json)\b/g, (reference, asset) => {
        if (!names.has(asset)) throw new Error(`Unknown runtime asset ${asset} in ${name}`);
        return asset === "index.html" ? base : `${base}${names.get(asset)}`;
      });
    }
    await mkdir(path.dirname(path.join(destination, file)), { recursive: true });
    await writeFile(path.join(destination, file), body);
  }
  await writeFile(path.join(destination, "version.json"), JSON.stringify({ version }) + "\n");
  await writeFile(path.join(destination, ".nojekyll"), "");
  return version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = await exportPages(await readRuntimeAssets(path.join(root, "web")), path.join(root, "dist/web"));
  console.log(`Pages artifact: dist/web (release ${version})`);
}
