// Inspection changes only the existing view. The adapter, history and sequence
// remain owned by playback, so returning needs no undo or reconstructed state.
export function createShowcaseInspector(root, {decode, display, current, canInspect, pause = () => {}, changed = () => {}}) {
  const before = root.querySelector('[data-inspect-before]');
  const after = root.querySelector('[data-inspect-after]');
  const back = root.querySelector('[data-inspect-return]');
  const status = root.querySelector('[data-inspect-status]');
  let receipt = null, endpoints = null, inspecting = null;
  // Where the shown cube is in the solution: an inspected end, or playback.
  const place = (index, total) => inspecting === 'start' ? 0 : inspecting ? total : index;
  function refresh() {
    root.hidden = !receipt;
    before.disabled = after.disabled = !receipt || !canInspect();
    before.setAttribute('aria-pressed', String(inspecting === 'start'));
    after.setAttribute('aria-pressed', String(inspecting === 'solved'));
    back.hidden = !inspecting;
    status.textContent = inspecting === 'start' ? 'Inspecting start' : inspecting === 'solved' ? 'Inspecting solved' : 'Playback view';
  }
  function returnToPlayback() {
    if (!inspecting) return;
    inspecting = null;
    restoreView();
    refresh(); changed(inspecting);
  }
  // A canceled or rejected turn must redraw the selected endpoint without changing
  // either the inspection mode or the underlying playback state.
  function restoreView() {
    display(inspecting ? endpoints[inspecting] : current());
  }
  function clear() {
    returnToPlayback();
    receipt = endpoints = null;
    refresh();
  }
  function show(next) {
    clear();
    if (next?.replayStatus !== 'solved') return;
    // Retain the receipt's existing resultingCFEN field and never mutate it.
    const start = decode(next.initialCFEN), solved = decode(next.resultingCFEN);
    receipt = structuredClone(next);
    endpoints = {start, solved};
    refresh();
  }
  function inspect(endpoint) {
    if (!receipt || !canInspect()) return;
    pause();
    inspecting = endpoint;
    display(endpoints[endpoint]);
    refresh(); changed(inspecting);
  }
  before.onclick = () => inspect('start');
  after.onclick = () => inspect('solved');
  back.onclick = () => {returnToPlayback(); before.focus();};
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && inspecting) {event.preventDefault(); returnToPlayback(); before.focus();}
  });
  refresh();
  return Object.freeze({show, clear, refresh, restoreView, returnToPlayback, place, active: () => !!inspecting,
    snapshot: () => ({inspecting, receipt: structuredClone(receipt)})});
}
