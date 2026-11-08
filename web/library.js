import { cases } from './library-data.js';
import { loadEngine } from './engine.js';
const $ = id => document.getElementById(id);
const colors = {W:'#fffcef',Y:'#f3d45d',R:'#e7604c',O:'#f3a44d',B:'#6aa7db',G:'#81c388'};
export const PAGE_SIZE = 12;
let limit = PAGE_SIZE, engine, selected, frames = [], moves = [], index = 0, playing = false, ticket = 0;
function filtered() {
  const query = $('search').value.trim().toLowerCase();
  return cases.filter(c => (!$('kind').value || c.kind === $('kind').value) && (!$('pattern').value || c.pattern === $('pattern').value) && `${c.id} ${c.name} ${c.pattern} ${c.recognition}`.toLowerCase().includes(query));
}
function renderList() {
  const matches = filtered();
  $('count').textContent = `${matches.length} ${matches.length === 1 ? 'case' : 'cases'}`;
  $('empty').hidden = matches.length > 0;
  $('more').hidden = matches.length <= limit;
  $('more').textContent = `+${Math.max(0,matches.length-limit)} more · show next ${PAGE_SIZE}`;
  $('cases').replaceChildren(...matches.slice(0,limit).map(c => {
    const button = document.createElement('button');
    button.className = 'case'; button.dataset.id = c.id;
    button.setAttribute('aria-pressed',String(c.id === selected?.id));
    button.setAttribute('aria-label',`Play ${c.id} ${c.name}`);
    // SVG is generated from engine stickers by tools/export-library.
    button.innerHTML = c.svg;
    const body = document.createElement('div');
    for (const [tag,cls,text] of [['span','tag',c.id],['h3','',c.name],['span','pattern',c.pattern],['code','',c.moves],['span','cta','Play case ↗']]) {
      const node=document.createElement(tag); node.className=cls; node.textContent=text; body.append(node);
    }
    button.append(body); button.addEventListener('click',() => selectCase(c,true));
    return button;
  }));
}
function stop() { playing=false; ticket++; }
function renderFrame() {
  const frame=frames[index];
  for (const face of document.querySelectorAll('[data-face]')) {
    face.replaceChildren(...frame.faces[face.dataset.face].map(color => {
      const tile=document.createElement('span');tile.style.background=colors[color];return tile;
    }));
  }
  $('cube').dataset.cfen=frame.cfen; $('cube').dataset.solved=String(frame.solved);
  $('position').textContent=`${index} / ${moves.length}`;
  $('position-slider').value=String(index);
  $('status').textContent=frame.solved?'Solved':index===0?'Case ready':`Move ${index} · ${moves[index-1]}`;
  $('algorithm').replaceChildren(...moves.map((move,i)=>{
    const token=document.createElement('span');token.textContent=move;
    if(i===index) token.setAttribute('aria-current','step');return token;
  }));
  controls();
}
function controls() {
  $('play').disabled=!engine; $('play').textContent=playing?'Pause':index===moves.length?'Replay':'Play';
  $('step').disabled=!engine||index===moves.length;
  $('back').disabled=!engine||index===0;
  $('restart').disabled=!engine;
  $('position-slider').disabled=!engine;
}
async function play() {
  if(playing){stop();controls();return;}
  if(index===moves.length) index=0;
  playing=true;const run=++ticket;renderFrame();
  while(playing && run===ticket && index<moves.length){
    await new Promise(resolve=>setTimeout(resolve,Number($('speed').value)));
    if(!playing||run!==ticket)return;
    index++;renderFrame();
  }
  if(run===ticket){playing=false;controls();}
}
function selectCase(c,autoplay=false) {
  if(!engine)return;
  stop(); selected=c;
  const start=engine({op:'state',cfen:c.cfen}).state;
  moves=engine({op:'twist',moves:c.moves}).moves;
  frames=[start,...engine({op:'sequence',cfen:c.cfen,moves:c.moves}).frames];index=0;
  $('selected-name').textContent=c.name; $('selected-id').textContent=c.id;
  $('recognition').textContent=c.recognition;
  $('position-slider').max=String(moves.length);
  history.replaceState(null,'',`#${c.id}`);
  renderFrame(); renderList();
  if(autoplay){
    if(matchMedia('(max-width:700px)').matches)$('player').scrollIntoView({block:'start'});
    void play();
  }
}
for(const id of ['search','kind','pattern'])$(id).addEventListener(id==='search'?'input':'change',()=>{limit=PAGE_SIZE;renderList();});
$('more').addEventListener('click',()=>{limit+=PAGE_SIZE;renderList();});
$('play').addEventListener('click',()=>void play());
$('step').addEventListener('click',()=>{stop();index=Math.min(index+1,moves.length);renderFrame();});
$('back').addEventListener('click',()=>{stop();index=Math.max(0,index-1);renderFrame();});
$('restart').addEventListener('click',()=>{stop();index=0;renderFrame();});
$('position-slider').addEventListener('input',()=>{stop();index=Number($('position-slider').value);renderFrame();});
addEventListener('hashchange',()=>{const c=cases.find(c=>`#${c.id}`===location.hash);if(c)selectCase(c);});
document.addEventListener('visibilitychange',()=>{if(document.hidden){stop();controls();}});
renderList();
try {
  engine=await loadEngine();
  selectCase(cases.find(c=>`#${c.id}`===location.hash)||cases.find(c=>c.id==='PLL-T'));
  $('player').setAttribute('aria-busy','false');
} catch(error){$('status').textContent=`Cube unavailable: ${error.message}`;}
