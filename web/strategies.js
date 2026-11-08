import { CubeView, colors } from './cube-view.js';
import { methods, notation, inverse, engineMoves } from './strategies-data.js';
import { lsePlan } from './strategies-coverage.js';
import { practiceMix } from './puzzle-adapter.js';
const $ = id => document.getElementById(id);
const view = new CubeView($('lesson-cube'), $('lesson-flat'), $('lesson-camera'), $('stage'));
view.orbitOnly = true;
let worker, requestID = 0, methodID = 'beginner', stageIndex = 0;
let state, frames = [], moves = [], position = 0, running = false, busy = false, guided = null, caseIndex = 0, expanded = false;
let base, pending = null, completeCases = null;
const stageAlgorithms = () => completeCases || methods[methodID].stages[stageIndex].algorithms;
const request = payload => new Promise((resolve, reject) => {
  if (pending) { reject(new Error('Wait for the current case to finish loading.')); return; }
  worker ??= new Worker(new URL('./worker.js', import.meta.url), {type:'module'});
  const id = ++requestID;
  const timer = setTimeout(() => { worker.terminate(); worker = null; finish(new Error('The cube took too long. Try again.')); }, 60000);
  const finish = (error, result) => {
    clearTimeout(timer); pending = null;
    if(error) reject(error); else resolve(result);
  };
  pending = {id};
  worker.onmessage = ({data}) => {
    if(data.id !== id || data.type) return;
    finish(data.ok ? null : new Error(data.error), data.data);
  };
  worker.onerror = event => { event.preventDefault(); worker.terminate(); worker = null; finish(new Error('The cube could not load. Try again.')); };
  worker.postMessage({id, revision:0, request:{...payload,...(payload.moves ? {moves:engineMoves(payload.moves)} : {})}});
});
function show(next) {
  state = next; view.render(next);
  $('lesson-state').textContent = next.solved ? 'Solved' : 'Mixed';
  $('lesson-state').dataset.solved = String(next.solved);
}
function controls() {
  for (const el of document.querySelectorAll('[data-method], #strategy-stages button, #strategy-cases button, #start-guided, #lesson-reset, #next-stage, #more-cases, #practice-lse')) el.disabled = busy || running || el.dataset.guidedLocked === 'true';
  $('lesson-back').disabled = busy || running || position === 0;
  $('lesson-step').disabled = busy || running || position === moves.length;
  $('lesson-play').disabled = !moves.length || (busy && !running);
  $('lesson-play').textContent = !moves.length ? 'Complete' : running ? 'Pause' : position === moves.length ? 'Replay turns' : 'Play turns';
  $('lesson-progress').textContent = `${position} / ${moves.length}`;
  $('next-stage').disabled = busy || running || (guided && position !== moves.length) || (!guided && stageIndex === methods[methodID].stages.length-1);
  $('next-stage').textContent = guided ? (stageIndex === guided.steps.length-1 ? 'Finish solve ✓' : 'Next checkpoint →') : 'Next stage →';
  for(const [i, el] of [...$('lesson-moves').children].entries()) {
    el.classList.toggle('done', i < position);
    if(i === position) el.setAttribute('aria-current','step'); else el.removeAttribute('aria-current');
  }
}
async function safe(action) {
  if(busy || running) return;
  busy = true; controls();
  try { await action(); }
  catch(error) { $('lesson-notice').textContent = error.message; }
  finally { busy = false; controls(); }
}
function notationPicture(faces) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 126 96'); svg.setAttribute('aria-label','Recognition net: U above L F R B, D below'); svg.setAttribute('role','img');
  for(const [face,[x,y]] of Object.entries({U:[3,0],L:[0,3],F:[3,3],R:[6,3],B:[9,3],D:[3,6]})) {
    for(const [i,color] of faces[face].entries()) {
      const tile = document.createElementNS(svg.namespaceURI,'rect');
      tile.setAttribute('x', String((x+i%3)*10+3)); tile.setAttribute('y',String((y+Math.floor(i/3))*10+3));
      tile.setAttribute('width','9'); tile.setAttribute('height','9'); tile.setAttribute('rx','1'); tile.setAttribute('fill',colors[color]); tile.setAttribute('stroke','#24352e'); tile.setAttribute('stroke-width','.5'); svg.append(tile);
    }
  }
  return svg;
}
function stageNavigation() {
  const stages = guided ? guided.steps : methods[methodID].stages;
  $('strategy-stages').replaceChildren(...stages.map((stage, i) => {
    const button = document.createElement('button'); button.textContent = `${String(i+1).padStart(2,'0')} ${stage.name || stage.title}`;
    button.setAttribute('aria-current', i === stageIndex ? 'step' : 'false');
    // Guided checkpoints remain sequential so skipping cannot silently replace a cube.
    button.disabled = !!guided && i !== stageIndex;
    button.dataset.guidedLocked = String(!!guided && i !== stageIndex);
    button.onclick = () => safe(async () => { stageIndex = i; expanded = false; completeCases = null; await openStage(); });
    return button;
  }));
}
async function prepare(start, tokens, title) {
  const prepared = [start];
  // The engine verifies at most 32 turns per batch. Long corner sweeps keep
  // every move and carry the verified ending state into the next batch.
  for(let offset = 0; offset < tokens.length; offset += 32) {
    const result = await request({op:'sequence', cfen:prepared.at(-1).cfen, moves:tokens.slice(offset,offset+32).join(' ')});
    prepared.push(...result.frames);
  }
  if(prepared.length !== tokens.length+1) throw new Error('The move sequence is incomplete. Try this case again.');
  base = start; moves = tokens; position = 0; frames = prepared; show(start);
  $('case-name').textContent = title;
  $('lesson-moves').replaceChildren(...tokens.map(token => { const el = document.createElement('span'); el.textContent = token; return el; }));
  $('lesson-notice').textContent = tokens.length ? 'Play the full group, or step through one turn at a time.' : 'This checkpoint is already complete. Continue to the next.';
}
async function openCase(index) {
  caseIndex = index;
  const algorithm = stageAlgorithms()[index];
  const start = algorithm.start || (await request({op:'state', size:3, moves:inverse(algorithm.moves)})).state;
  await prepare(start, algorithm.moves.split(/\s+/).filter(Boolean), algorithm.name);
  $('stage-look').textContent = algorithm.look;
  for(const [i, button] of [...$('strategy-cases').children].entries()) button.setAttribute('aria-pressed',String(i===index));
}
async function caseList() {
  const algorithms = stageAlgorithms();
  const list = [];
  for(const [index, algorithm] of algorithms.entries()) {
    const start = algorithm.start || (await request({op:'state',size:3,moves:inverse(algorithm.moves)})).state;
    const button = document.createElement('button'); button.className = 'strategy-case'; button.hidden = !expanded && index >= 3;
    button.dataset.case = String(index); button.setAttribute('aria-pressed',String(index===0));
    const copy = document.createElement('span'), title = document.createElement('strong'), code = document.createElement('code');
    title.textContent = algorithm.name; code.textContent = algorithm.moves || 'Already complete · continue'; copy.append(title,code); button.append(notationPicture(start.faces),copy);
    button.onclick = () => safe(() => openCase(index)); list.push(button);
  }
  $('strategy-cases').replaceChildren(...list);
  $('cases-count').textContent = `${algorithms.length} ${algorithms.length===1?'case':'cases'}`;
  $('more-cases').hidden = algorithms.length <= 3;
  $('more-cases').textContent = expanded ? 'Show fewer' : `+${algorithms.length-3} more cases`;
}
function instructions(name, goal, look, tip, index, count) {
  $('stage-title').textContent = name;
  $('stage-number').textContent = `${String(index+1).padStart(2,'0')} / ${String(count).padStart(2,'0')}`;
  $('stage-goal').textContent = goal; $('stage-look').textContent = look; $('stage-tip').textContent = tip;
}
async function openStage() {
  stageNavigation();
  $('practice-lse').hidden = methodID !== 'roux' || stageIndex !== 3;
  $('guided-actions').replaceChildren();
  $('strategy-cases').hidden = !!guided; $('more-cases').hidden = !!guided;
  $('cases-title').hidden = $('cases-count').hidden = !!guided;
  if(guided) {
    const step = guided.steps[stageIndex];
    const start = stageIndex ? guided.steps[stageIndex-1].after : guided.start;
    const title = step.title.toLowerCase();
    const topic = title.includes('middle edge') ? 2 : title.includes('yellow corners upright') ? 6 : title.includes('yellow corners') ? 5 : title.includes('match the yellow cross') ? 4 : title.includes('yellow cross') ? 3 : title.includes('corner') ? 1 : 0;
    instructions(step.title, step.check, methods.beginner.stages[topic].look, 'Keep white down and blue front. This is one continuous solve; finish the whole group before checking.', stageIndex,guided.steps.length);
    for(const action of step.actions) {
      const p = document.createElement('p'); p.textContent = action.instruction;
      const code = document.createElement('code'); code.textContent = action.moves.join(' '); p.append(code); $('guided-actions').append(p);
    }
    await prepare(start, step.moves, step.title);
    if(frames.at(-1).cfen !== step.after.cfen) throw new Error('This checkpoint could not be verified. Start a new scramble.');
  } else {
    const stage = methods[methodID].stages[stageIndex];
    instructions(stage.name, stage.goal, stage.look, stage.tip, stageIndex, methods[methodID].stages.length);
    await caseList(); await openCase(0);
  }
  controls();
}
async function selectMethod(id) {
  methodID = id; stageIndex = 0; guided = null; expanded = false; completeCases = null;
  for(const el of document.querySelectorAll('[data-method]')) el.setAttribute('aria-pressed',String(el.dataset.method===id));
  $('method-title').textContent = methods[id].name; $('method-summary').textContent = methods[id].subtitle;
  $('start-guided').hidden = id !== 'beginner';
  $('practice-note').textContent = id === 'beginner' ? 'Practice cases start independently. Choose “Start from a scramble” to follow a complete beginner solve.' : 'Practice cases start independently. Match the pictured grip before you play. Use the full F2L case set and two-look last layer for CFOP. Roux six-edge practice gives a complete recipe from any M/U scramble.';
  await openStage();
}
async function step(direction = 1) {
  if(position+direction < 0 || position+direction > moves.length) return;
  const token = direction===1 ? moves[position] : inverse(moves[position-1]);
  await view.animate(engineMoves(token), Number($('lesson-speed').value));
  position += direction; show(frames[position]); controls();
  if(position===moves.length) $('lesson-notice').textContent = guided ? 'Checkpoint reached. Compare the cube with the goal, then continue.' : 'Case complete. Replay it or choose another case.';
}
$('lesson-play').onclick = async () => {
  if(running) { running = false; controls(); return; }
  if(busy) return;
  if(position===moves.length) { position = 0; show(frames[0]); }
  running = true; controls();
  // Keep the frame in flight locked even after Pause is requested.
  busy = true;
  try { while(running && position<moves.length) await step(); }
  catch(error) { $('lesson-notice').textContent = error.message; }
  finally { running = false; busy = false; controls(); }
};
$('lesson-step').onclick = () => safe(() => step());
$('lesson-back').onclick = () => safe(() => step(-1));
$('lesson-reset').onclick = () => safe(async () => { position = 0; show(base); $('lesson-notice').textContent = 'Case reset. Ready when you are.'; });
$('practice-lse').onclick = () => safe(async () => {
  // A legal M/U mix preserves both blocks and the corner orientations.
  const choices = ['M', "M'", 'M2', 'U', "U'", 'U2'];
  const scramble = Array.from({length:16},()=>choices[Math.floor(Math.random()*choices.length)]).join(' ');
  let start = (await request({op:'state',size:3,moves:scramble})).state;
  const groups = lsePlan(start.faces);
  const names = ['1 · Orient six edges', '2 · Place UL and UR', '3 · Finish four middle edges'];
  const looks = [
    'Look at all six edges, including underneath. Finish with white/yellow on each U/D side and white/yellow centers on the U/D axis.',
    'Find the yellow-red and yellow-orange edges. Finish with both side edges matching their centers and top corners aligned; each full group restores edge orientation.',
    'Only four middle edges and the centers remain. M and U2 may disturb the top row mid-group; finish all turns to restore it and solve every face.'
  ];
  completeCases = [];
  for (let i=0;i<3;i++) {
    completeCases.push({name:names[i],moves:groups[i],look:looks[i],start});
    if(groups[i]) start = (await request({op:'state',cfen:start.cfen,moves:groups[i]})).state;
  }
  if(!start.solved)throw new Error('The six-edge recipe could not be verified.');
  expanded = true; await caseList(); await openCase(0);
  $('practice-note').textContent = `Six-edge scramble: ${scramble}. Play the three groups in order. An empty group means that checkpoint is already complete.`;
});
$('next-stage').onclick = () => safe(async () => {
  if(guided && stageIndex===guided.steps.length-1) {
    if(!state.solved) throw new Error('Finish the last checkpoint first.');
    $('lesson-notice').textContent = 'All six faces solved. You did it, one checkpoint at a time.';
    $('practice-note').textContent = 'Solve complete. Start another scramble or choose a method to keep exploring.';
    return;
  }
  stageIndex++; expanded = false; completeCases = null; await openStage();
});
$('more-cases').onclick = () => safe(async () => { expanded = !expanded; await caseList(); for(const [i,b] of [...$('strategy-cases').children].entries()) b.setAttribute('aria-pressed',String(i===caseIndex)); });
for(const el of document.querySelectorAll('[data-method]')) el.onclick = () => safe(() => selectMethod(el.dataset.method));
$('start-guided').onclick = () => safe(async () => {
  $('lesson-notice').textContent = 'Preparing your scramble…';
  const scramble = practiceMix(String(Date.now()),3).join(' ');
  const start = (await request({op:'state',size:3,moves:scramble})).state;
  const lesson = await request({op:'learn',cfen:start.cfen});
  guided = {...lesson,start,scramble}; stageIndex = 0;
  $('practice-note').textContent = `Your scramble: ${scramble}`;
  await openStage();
});
$('lesson-net').onclick = () => {
  const visible = $('lesson-flat').hidden;
  $('lesson-flat').hidden = !visible; $('stage').hidden = visible;
  $('lesson-net').setAttribute('aria-pressed',String(visible)); $('lesson-net').textContent = visible ? 'Show 3D' : 'Show net';
};
$('lesson-center').onclick = () => view.center();
// Each notation letter owns its little animated cube, so the animation stays
// beside the symbol. No synthetic sticker colors or downloaded recognition art.
let primerReady = false;
async function buildPrimer() {
  if(primerReady) return;
  const initial = (await request({op:'state',size:3})).state;
  for(const [name, symbols] of notation) {
    const group = document.createElement('section'), heading = document.createElement('h3'), row = document.createElement('div');
    heading.textContent = name; row.className = 'notation-row'; group.append(heading,row);
    for(const [token,meaning] of symbols) {
      const button = document.createElement('button'); button.className = 'notation-symbol cube-card strategy-view';
      const stage = document.createElement('div'); stage.className = 'stage notation-stage';
      const camera = document.createElement('div'); camera.className = 'camera';
      const cube = document.createElement('div'); cube.className = 'cube'; const net = document.createElement('div'); net.hidden = true;
      const letter = document.createElement('strong'); letter.textContent = token;
      const label = document.createElement('span'); label.textContent = meaning;
      const hint = document.createElement('small'); hint.textContent = 'Tap to animate ↻';
      button.setAttribute('aria-label',`${token}: ${meaning}. Animate turn`);
      camera.append(cube); stage.append(camera); button.append(stage,letter,label,hint); row.append(button);
      const mini = new CubeView(cube,net,camera,stage); mini.orbitOnly = true; mini.render(initial);
      button.onclick = async () => {
        if(button.disabled) return;
        button.disabled = true;
        try {
          mini.render(initial);
          const result = await request({op:'state',size:3,moves:token});
          await mini.animate(engineMoves(token),650); mini.render(result.state);
          button.dataset.played = token;
        } catch(error) { $('lesson-notice').textContent = error.message; }
        finally { button.disabled = false; }
      };
    }
    $('notation-groups').append(group);
  }
  primerReady = true;
}
$('notation-toggle').onclick = () => safe(async () => {
  const open = $('notation-primer').hidden;
  $('notation-primer').hidden = !open; $('notation-toggle').setAttribute('aria-expanded',String(open));
  if(open) { await buildPrimer(); $('notation-primer').scrollIntoView({block:'start'}); }
});
$('notation-close').onclick = () => { $('notation-primer').hidden = true; $('notation-toggle').setAttribute('aria-expanded','false'); $('notation-toggle').focus(); };
document.addEventListener('visibilitychange', () => { if(document.hidden) running = false; });
// Read-only diagnostics expose the very frames shown by the teaching surface.
globalThis.cubeStrategies = Object.freeze({snapshot:() => structuredClone({method:methodID,stage:stageIndex,case:caseIndex,state,base,position,moves,busy,running,guided:!!guided,checkpoints:guided?.steps.map(s=>({title:s.title,after:s.after.cfen})),scramble:guided?.scramble,completeCases:completeCases?.map(a=>({name:a.name,moves:a.moves,start:a.start.cfen}))})});
void safe(() => selectMethod('beginner'));
