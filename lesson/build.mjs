// No bundler or server needed. Keep the distributable in sync with the library.
import {readFile, writeFile} from 'node:fs/promises';
import {discover} from './cases.mjs';
import {pairCases, pairView} from '../web/library-f2l.js';

const load = name => readFile(new URL(name, import.meta.url), 'utf8');
const sheet = discover();
const script = [
  'const sheet = [\n' + sheet.map(row => '  ' + JSON.stringify(row)).join(',\n') + '\n];',
  await load('../web/library-cube.js'),
  await load('edges.mjs'),
  await load('play.js')
].join('\n');
const catalog = pairCases(0).map(({start, title}) =>
  `<button>${pairView(start,0)}${title}</button>`).join('\n');
const page = (await load('page.html'))
  .replace('<!-- CATALOG -->', () => catalog)
  .replace('/* PLAYER */', () => script);
if (process.argv.includes('--check')) {
  if (page !== await load('../web/last-pair.html')) throw Error('Run make last-pair to refresh web/last-pair.html');
} else {
  await writeFile(new URL('../web/last-pair.html', import.meta.url), page);
}
console.log(sheet.length, 'last pairs,', sheet.reduce((n,r) => n + r.setups.length, 0), 'setups');
