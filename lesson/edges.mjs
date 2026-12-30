// Two edge locations on the top, adjoining the front-right slot.
export const side = {front:[0,1,1], right:[1,1,0]};
export function read(state, spot) {
  return state.find(s => s.p.join() === side[spot].join() && s.n[1] === 1);
}

export function up(state) {
  return state.filter(s => s.face === 'U' && s.n[1] === 1 && s.p.filter(Boolean).length === 2);
}

export function shape(state) {
  const edges = up(state);
  if (edges.length === 0) return 'Dot';
  if (edges.length === 4) return 'Cross';
  return edges[0].p[0] === -edges[1].p[0] ? 'Line' : 'L';
}
