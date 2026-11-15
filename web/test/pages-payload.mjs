// The packed export must preserve every engine-owned case and recognition SVG.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cases } from "../library-data.js";
const { version } = JSON.parse(await readFile(new URL("../../dist/web/version.json", import.meta.url)));
const packed = await import(new URL(`../../dist/web/library-data.${version}.js`, import.meta.url));
assert.deepEqual(packed.cases, cases);
console.log(`PASS packed catalog: all ${cases.length} cases, moves, CFEN and recognition pictures preserved`);
