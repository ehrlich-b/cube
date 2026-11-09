// Fixed, shallow recipes use the existing engine only after a door is opened.
// No stickers, renderer, worker or solver data are needed to show this shelf.
export const experimentPresets = Object.freeze([
  Object.freeze({id:'solve-3', name:'a 3x3', dimension:3, size:3, moves:'R U', action:'solve'}),
  Object.freeze({id:'turn-20', name:'a 20x20', dimension:3, size:20, moves:'R', action:'twist'}),
  Object.freeze({id:'step-4d', name:'4D (3^4)', dimension:4, size:3, moves:'X+:YZ', action:'twist'}),
]);

export function experimentDoor(preset, capabilities) {
  if (!capabilities.state || !capabilities.explorer || !capabilities.twist)
    return {label:preset.name, reason:'Unavailable in this build', available:false};
  if (preset.action === 'solve' && !capabilities.solve)
    return {label:preset.name, reason:'Solving unavailable in this build', available:false};
  const label = preset.action === 'solve' ? `Solve ${preset.name}`
    : preset.dimension === 4 ? `Step into ${preset.name}` : `Turn ${preset.name}`;
  return {label, available:true, reason:capabilities.solve ? 'Solve and turn' : 'Turn and explore · Solving unavailable'};
}

export function createExperimentShelf(root, {capabilities, open, presets = experimentPresets, limit = 3}) {
  const heading = document.createElement('h3'); heading.textContent = 'Try an experiment';
  const list = document.createElement('ul');
  for (const preset of presets.slice(0, limit)) {
    const door = experimentDoor(preset, capabilities(preset));
    const row = document.createElement('li'); row.dataset.experiment = preset.id;
    const label = document.createElement(door.available ? 'button' : 'span');
    label.textContent = door.available ? `${door.label} ↗` : door.label;
    if (door.available) {
      label.type = 'button';
      label.onclick = async () => {
        label.disabled = true;
        try { await open(preset); } finally { label.disabled = false; }
      };
    }
    const note = document.createElement('small'); note.textContent = door.reason;
    row.append(label, note); list.append(row);
  }
  root.replaceChildren(heading, list);
  if (presets.length > limit) {
    const more = document.createElement('p'); more.textContent = `+${presets.length - limit} more`;
    root.append(more);
  }
}

export function experimentSession(preset, engine, showcase) {
  const state = engine({op:'state', dimension:preset.dimension, size:preset.size, moves:preset.moves}).state;
  if (preset.dimension === 4) return {
    version:2, dimension:4, size:preset.size, base:state.cfen, moves:[], cursor:0,
    seed:preset.id, scramble:'', showcase,
    view:{angles:[0,0,0,0,0,0],cell:0,piece:null,faceShrink:.65,stickerShrink:.8,clip:0},
  };
  return {version:1,size:preset.size,history:[{cfen:state.cfen,move:null,position:-1}],cursor:0,
    draft:'',scramble:'',base:'',sequence:null,showcase,
    explorer:{seed:preset.id,labels:['Start'],camera:[-25,-33]}};
}
