import { build } from "esbuild";
import { copyFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Bundle only the exports used by ExplorerView. Keep both public module URLs
// and the upstream license; do not ship the unused Three.js export surface.
const directory = fileURLToPath(new URL("./", import.meta.url));
const exports = ["WebGLRenderer", "Scene", "PerspectiveCamera", "Group", "Mesh",
  "BoxGeometry", "MeshBasicMaterial", "PlaneGeometry", "Vector3", "Raycaster",
  "Vector2", "WebGLRenderTarget", "SRGBColorSpace", "OrthographicCamera", "Color", "BufferGeometry", "Float32BufferAttribute", "DoubleSide", "NoColorSpace"];
await build({
  stdin: { contents: `export { ${exports.join(", ")} } from "three";`, resolveDir: directory, sourcefile: "cube-renderer.js" },
  bundle: true, minify: true, format: "esm", target: "es2022", legalComments: "inline",
  outfile: fileURLToPath(new URL("./three.core.js", import.meta.url)),
});
await writeFile(new URL("./three.module.js", import.meta.url), `import * as core from "./three.core.js";\nexport const { ${exports.join(", ")} } = core;\n`);
await copyFile(new URL("./node_modules/three/LICENSE", import.meta.url), new URL("./THREE-LICENSE.txt", import.meta.url));
