import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Bundle just the renderer and geometry used by the explorer. Both runtime
// modules remain in the fingerprinted graph; no library bytes are deferred.
await build({
  stdin: {
    contents: `export { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial,
      OrthographicCamera, PerspectiveCamera, PlaneGeometry, Raycaster,
      SRGBColorSpace, Scene, Vector2, Vector3, WebGLRenderTarget,
      WebGLRenderer } from "three";`,
    resolveDir: fileURLToPath(new URL("./", import.meta.url)),
  },
  bundle: true,
  minify: true,
  format: "esm",
  legalComments: "inline",
  outfile: fileURLToPath(new URL("./three.core.js", import.meta.url)),
});
await writeFile(new URL("./three.module.js", import.meta.url),
  '// Three.js MIT; see THREE-LICENSE.txt.\nimport * as THREE from "./three.core.js";\nexport const { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Raycaster, SRGBColorSpace, Scene, Vector2, Vector3, WebGLRenderTarget, WebGLRenderer } = THREE;\n');
