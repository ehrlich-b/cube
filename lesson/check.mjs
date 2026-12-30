// Give the independent Go engine a transcript of every displayed state,
// including the intermediate turns of both choices and the physical setup.
import {spawnSync} from 'node:child_process';
import {apply, parse, solved} from '../web/library-cube.js';
import {discover} from './cases.mjs';

function frame(state) {
  const tiles = Array(54);
  for (const {p:[x,y,z], n:[a,b,c], face} of state) {
    const [side, row, col] = c === 1 ? [0,-y,x] : c === -1 ? [1,-y,-x] :
      a === -1 ? [2,-y,z] : a === 1 ? [3,-y,-z] : b === 1 ? [4,z,x] : [5,-z,x];
    tiles[side*9 + 4 + 3*row + col] = face;
  }
  return tiles.join('');
}

function trace(start, word) {
  const frames = [];
  for (const move of parse(word)) {
    start = apply(start,[move]);
    frames.push(frame(start));
  }
  return frames;
}

const rows = discover().map(row => ({
  ...row,
  examples: row.setups.map(setup => {
    const start = apply(solved(),parse(setup));
    return [trace(solved(),setup), ...row.routes.map(word => trace(start,word))];
  })
}));
const run = spawnSync('go', ['run','./tools/check-last-pair'], {
  input:JSON.stringify(rows), stdio:['pipe','inherit','inherit']
});
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
