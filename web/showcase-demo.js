// Ownership outlives a worker, playback timer, or a completed demonstration.
export function createDemoOwnership({ cancel, changed, reducedMotion = false, hidden = false }) {
  let state = 'loading', generation = 0, playing = !reducedMotion && !hidden, completed = false;
  const snapshot = () => ({ state, generation, playing, completed });
  const notify = () => changed(snapshot());
  const accepts = ticket => ticket === generation && state !== 'user' && state !== 'failed';
  return Object.freeze({
    snapshot,
    ticket: () => generation,
    accepts,
    ready(ticket) {
      if (!accepts(ticket)) return false;
      state = 'demo'; notify(); return true;
    },
    take() {
      if (state === 'user') return;
      generation++; state = 'user'; playing = false;
      cancel(); notify();
    },
    replay() {
      generation++; state = 'loading'; playing = true; completed = false;
      cancel(); notify();
      return generation;
    },
    pause() {
      if (state === 'user' || state === 'failed') return;
      // Loading paints the initial cube; only playback needs cancellation.
      if (state === 'loading') { playing = false; notify(); return; }
      generation++; playing = false;
      cancel(); notify();
    },
    complete(ticket) {
      if (!accepts(ticket)) return;
      completed = true; playing = false; notify();
    },
    fail(ticket) {
      if (!accepts(ticket)) return;
      state = 'failed'; playing = false;
      cancel(); notify();
    },
  });
}
