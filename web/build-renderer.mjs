import { build } from "esbuild";
import { gzipAsync } from "@gfx/zopfli";
import assert from "node:assert/strict";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

// Bundle only the exports used by ExplorerView. Keep both public module URLs
// and the upstream license; do not ship the unused Three.js export surface.
const directory = fileURLToPath(new URL("./", import.meta.url));
const exports = ["Sphere", "InstancedMesh", "Matrix4", "Quaternion", "WebGLRenderer", "Scene", "PerspectiveCamera", "Group", "Mesh",
  "BoxGeometry", "MeshBasicMaterial", "PlaneGeometry", "Vector3", "Raycaster",
  "Vector2", "WebGLRenderTarget", "SRGBColorSpace", "OrthographicCamera", "Color", "BufferGeometry", "Float32BufferAttribute", "DoubleSide", "NoColorSpace"];

// JS minification leaves embedded GLSL untouched. Compact only comments and
// whitespace, retaining directive lines and spaces between adjacent operators.
function compactShaderModule(source) {
  const clean = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, comment => " " + comment.replace(/[^\r\n]/g, ""));
  let continuation = false;
  const compact = clean.split("\n").reduce((out, raw) => {
    const directive = raw.trimStart().startsWith("#") || continuation;
    continuation = raw.endsWith("\\");
    if (directive || continuation) return out + (out.endsWith("\n") ? "" : "\n") + raw + "\n";
    const line = raw.trim();
    if (!line) return out;
    const text = line.replace(/[ \t]+/g, " ")
      .replace(/\s*([{}()[\],;])\s*/g, "$1")
      .replace(/(?<=[\w.)\]]) +(?=[=<>!+*/%?:&|^-])/g, "")
      .replace(/(?<=[=<>!+*/%?:&|^-]) +(?=[\w.(\[])/g, "");
    const separator = /[\n{};,]$/.test(out) || /^[})\];,]/.test(text) ? "" : " ";
    return out + separator + text;
  }, "");
  const tokens = text => text.match(/\w+|<<=|>>=|\+\+|--|&&|\|\||<=|>=|==|!=|<<|>>|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|[^\s]/g);
  const directives = text => {
    let continued = false;
    return text.split("\n").filter(line => {
      const keep = continued || line.trimStart().startsWith("#") || line.endsWith("\\");
      continued = line.endsWith("\\");
      return keep;
    }).map(line => line.trimStart());
  };
  assert.deepEqual(tokens(compact), tokens(clean), "Shader compaction preserves every token");
  assert.deepEqual(directives(compact), directives(clean), "Shader compaction preserves preprocessor directives");
  return compact;
}
const result = await build({
  stdin: { contents: `export { ${exports.join(", ")} } from "three/src/Three.js";`, resolveDir: directory, sourcefile: "cube-renderer.js" },
  bundle: true, minify: true, format: "esm", target: "es2022", legalComments: "inline",
  write: false,
  plugins: [{ name: "compact-shaders", setup(builder) {
    builder.onLoad({ filter: /\.glsl\.js$/ }, async ({ path }) => ({
      contents: compactShaderModule(await readFile(path, "utf8")), loader: "js",
    }));
  } }],
});
// Compress the renderer itself, rather than shipping a second uncompressed copy.
// The browser decodes it locally; the fingerprint still covers the complete module.
const bundle = result.outputFiles[0].contents;
const packed = await gzipAsync(bundle, { numiterations: 15 });
assert.deepEqual(gunzipSync(packed), Buffer.from(bundle), "Renderer compression preserves the complete module");
const compressed = Buffer.from(packed).toString("base64");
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
