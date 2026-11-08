import { validateReceipt, sourceAssetID, MOVE_PREVIEW_LIMIT } from './solve-receipt.js';

const methods = [
  ['kociemba', 'Kociemba', 'Kociemba solves in two phases using coordinate search.'],
  ['beginner', 'Beginner', 'Beginner solves the cube in layer-by-layer stages.'],
];

// A comparison owns its worker and immutable starting position, independently of
// the editable cube. Only an explicit selection may install one of its answers.
export function createShowcaseCompare(root, {currentReceipt, available, canSelect, select, module = () => undefined,
  workerFactory = () => new Worker(new URL('./worker.js', import.meta.url), {type:'module'}), timeoutMs = 30000}) {
  root.innerHTML = '<h3>One cube, two approaches</h3><p>This cube, this run · Two methods from the same start.</p><button type="button" data-compare-start>Compare methods</button> <button type="button" data-compare-cancel hidden>Cancel comparison</button><p data-compare-status role="status" aria-live="polite">Solve a 3 × 3 to compare its starting cube.</p><div data-compare-results></div>';
  const start = root.querySelector('[data-compare-start]'), cancelButton = root.querySelector('[data-compare-cancel]');
  const status = root.querySelector('[data-compare-status]'), results = root.querySelector('[data-compare-results]');
  let rows = [], active = false, worker, pending, serial = 0, generation = 0, initialCFEN = null;
  const canceled = () => Object.assign(new Error('Canceled'), {name:'AbortError'});
  function stop() {
    generation++;
    pending?.(canceled());
    worker?.terminate(); worker = null;
    for (const row of rows) if (['waiting','running'].includes(row.status)) row.status = 'canceled';
    active = false; refresh();
  }
  function refresh() {
    start.disabled = active || !available() || currentReceipt()?.size !== 3;
    cancelButton.hidden = !active;
    for (const button of results.querySelectorAll('[data-compare-use]')) button.disabled = active || !canSelect();
  }
  function render() {
    results.replaceChildren();
    for (const row of rows) {
      const section = document.createElement('section'); section.dataset.compareMethod = row.method;
      const title = document.createElement('h4'); title.textContent = row.label;
      const explanation = document.createElement('p'); explanation.textContent = row.explanation;
      const summary = document.createElement('p'); summary.dataset.compareOutcome = '';
      section.append(title, explanation, summary);
      if (row.receipt) {
        const r = row.receipt;
        summary.textContent = `${r.counts.faceTurns} turns · ${r.counts.gripRotations} grips · ${r.computeMs.toFixed(2)} ms compute`;
        const moves = document.createElement('p'); moves.className = 'compare-moves';
        moves.textContent = r.moves.slice(0,MOVE_PREVIEW_LIMIT).join(' ') || 'No moves needed';
        if (r.moves.length > MOVE_PREVIEW_LIMIT) {
          const more = document.createElement('button'); more.type = 'button'; more.textContent = `+${r.moves.length-MOVE_PREVIEW_LIMIT} more`;
          more.onclick = () => {moves.textContent = r.moves.join(' ');}; moves.append(' ', more);
        }
        const use = document.createElement('button'); use.type = 'button'; use.dataset.compareUse = row.method;
        use.textContent = `Use ${row.label} result`;
        use.onclick = async () => {
          if (active || !canSelect()) return;
          try { await select(structuredClone(row)); status.textContent = `${row.label} result selected.`; }
          catch (error) {status.textContent = error.message;}
          finally {refresh();}
        };
        section.append(moves,use);
      } else summary.textContent = ({waiting:'Waiting',running:'Solving…',canceled:'Canceled',timeout:'Time limit reached',error:'No verified result'})[row.status];
      results.append(section);
    }
    refresh();
  }
  function request(request, revision) {
    const id = ++serial;
    return new Promise((resolve,reject) => {
      let done = false;
      const finish = (error, result) => {
        if (done) return; done = true; clearTimeout(timer); pending = null;
        if (error) reject(error); else resolve(result);
      };
      const timer = setTimeout(() => finish(Object.assign(new Error('Time limit reached'),{name:'TimeoutError'})), timeoutMs);
      pending = finish;
      worker.onmessage = ({data}) => {
        if (data.id !== id || data.type) return;
        if (data.revision !== revision || data.sourceAssetID !== sourceAssetID) {finish(new Error('Unverified solve')); return;}
        finish(data.ok ? null : new Error(data.error),data.data);
      };
      worker.onerror = event => {event.preventDefault(); finish(new Error('Solver unavailable'));};
      worker.onmessageerror = () => finish(new Error('Solver unavailable'));
      try {worker.postMessage({id, revision, request, module:module()});} catch (error) {finish(error);}
    });
  }
  async function run() {
    const source = currentReceipt();
    if (active || !available() || source?.size !== 3) return;
    initialCFEN = source.initialCFEN;
    const ticket = ++generation;
    rows = methods.map(([method,label,explanation]) => ({method,label,explanation,status:'waiting'}));
    active = true; status.textContent = 'Comparing the same starting cube…'; render();
    try {
      worker = workerFactory();
      const initial = (await request({op:'state',cfen:initialCFEN},ticket)).state;
      for (const row of rows) {
        if (ticket !== generation) return;
        row.status = 'running'; render();
        const result = await request({op:'solve',cfen:initialCFEN,method:row.method},ticket);
        const frames = [initial];
        for (let index=0; index<result.moves.length; index+=32) {
          const replay = await request({op:'sequence',cfen:frames.at(-1).cfen,moves:result.moves.slice(index,index+32).join(' ')},ticket);
          frames.push(...replay.frames);
        }
        if (ticket !== generation) return;
        const receipt = validateReceipt(result.receipt,{initialCFEN,size:3,method:row.method,revision:ticket,moves:result.moves,replay:frames.at(-1)});
        row.receipt = structuredClone(receipt); row.frames = frames; row.status = 'solved'; render();
      }
      status.textContent = 'Two verified results · This cube, this run. These runs do not establish a speed ranking.';
    } catch (error) {
      if (ticket !== generation) return;
      const unfinished = rows.find(row => row.status === 'running') || rows.find(row => row.status === 'waiting');
      if (unfinished) unfinished.status = error.name === 'TimeoutError' ? 'timeout' : 'error';
      for (const row of rows) if (row.status === 'waiting') row.status = 'canceled';
      status.textContent = 'Comparison incomplete. Completed results are kept.';
    } finally {
      if (ticket === generation) {worker?.terminate(); worker = null; active = false; render();}
    }
  }
  start.onclick = () => {void run();};
  cancelButton.onclick = () => {stop(); status.textContent = 'Comparison canceled. Completed results are kept.'; render(); start.focus();};
  render();
  return Object.freeze({refresh, cancel:stop, snapshot:() => ({active,initialCFEN,rows:structuredClone(rows)})});
}
