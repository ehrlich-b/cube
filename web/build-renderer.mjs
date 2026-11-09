import { build } from "esbuild";
import { copyFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

// Bundle only the exports used by ExplorerView. Keep both public module URLs
// and the upstream license; do not ship the unused Three.js export surface.
const directory = fileURLToPath(new URL("./", import.meta.url));
const exports = ["WebGLRenderer", "Scene", "PerspectiveCamera", "Group", "Mesh",
  "BoxGeometry", "MeshBasicMaterial", "PlaneGeometry", "Vector3", "Raycaster",
  "Vector2", "WebGLRenderTarget", "SRGBColorSpace", "OrthographicCamera", "Color", "BufferGeometry", "Float32BufferAttribute", "DoubleSide", "NoColorSpace"];
const result = await build({
  stdin: { contents: `export { ${exports.join(", ")} } from "three";`, resolveDir: directory, sourcefile: "cube-renderer.js" },
  bundle: true, minify: true, format: "esm", target: "es2022", legalComments: "inline",
  write: false,
});
// Compress the renderer itself, rather than shipping a second uncompressed copy.
// The browser decodes it locally; the fingerprint still covers the complete module.
const compressed = gzipSync(result.outputFiles[0].contents, { level: 9, mtime: 0 }).toString("base64");
const loader = `const bytes = Uint8Array.from(atob("${compressed}"), c => c.charCodeAt(0));
const source = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).blob();
const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
let core;
try { core = await import(url); } finally { URL.revokeObjectURL(url); }
export const { ${exports.join(", ")} } = core;
`;
await writeFile(new URL("./three.core.js", import.meta.url), loader);
await writeFile(new URL("./three.module.js", import.meta.url), `import * as core from "./three.core.js";\nexport const { ${exports.join(", ")} } = core;\n`);
await copyFile(new URL("./node_modules/three/LICENSE", import.meta.url), new URL("./THREE-LICENSE.txt", import.meta.url));
