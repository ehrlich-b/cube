import { parseMove } from "./cube-contract.js";

const names = { U: "top", R: "right", F: "front", D: "bottom", L: "left", B: "back" };
const normals = { R: [1,0,0], L: [-1,0,0], U: [0,1,0], D: [0,-1,0], F: [0,0,1], B: [0,0,-1] };
export const colorNames = { W: "white", Y: "yellow", R: "red", O: "orange", B: "blue", G: "green" };
export function inverseTurn(move) { return move.endsWith("2") ? move : move.endsWith("'") ? move.slice(0,-1) : move + "'"; }

// All directions are described looking straight at the named face from outside.
// The same right-handed world coordinates are used for every renderer.
export function describeTurn(move, size) {
  const { base, depth, wide, suffix } = parseMove(move, size);
  const face = { M: "L", E: "D", S: "F", x: "R", y: "U", z: "F" }[base] || base[0];
  const direction = suffix === "2" ? "halfway around" : suffix === "'" ? "counterclockwise" : "clockwise";
  const part = /[xyz]/.test(base) ? `whole cube toward the ${names[face]} face` : /[MES]/.test(base) ? `middle slice from the ${names[face]} side` :
    wide ? `${depth} layers together from the ${names[face]} side` : depth > 1 ? `layer ${depth} from the ${names[face]} side` : `${names[face]} face`;
  const normal = normals[face];
  const h = (size - 1) / 2;
  const distance = /[MES]/.test(base) ? 0 : /[xyz]/.test(base) ? h + .7 : h + .65 - (depth - 1);
  const center = normal.map(v => v * distance);
  const u = normal[0] ? [0,1,0] : [1,0,0];
  const v = [normal[1]*u[2]-normal[2]*u[1], normal[2]*u[0]-normal[0]*u[2], normal[0]*u[1]-normal[1]*u[0]];
  const angle = (suffix === "'" ? 1 : -1) * (suffix === "2" ? Math.PI : Math.PI * 1.5);
  const points = Array.from({length:49}, (_, i) => center.map((c,j) => c + (h + .45) * (u[j]*Math.cos(angle*i/48) + v[j]*Math.sin(angle*i/48))));
  return { words: `Turn the ${part} ${direction}.`, face, direction, normal, center, points };
}
