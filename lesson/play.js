// Inlined as a module by build.mjs. No fetches, workers or persistent state.
const $ = id => document.getElementById(id);
const buttons = [$('yes'), $('no'), $('moves')];
const play = '<svg viewBox="0 0 24 24"><path d="M6 3v18l15-9Z"/></svg>';
const pause = '<svg viewBox="0 0 24 24"><path d="M5 4h5v16H5zM14 4h5v16h-5z"/></svg>';
const player = new Player(document.querySelector('canvas'), render);
player.pace = 500;
const setupIndex = 2;
const initial = solved();
const catalog = Array.from($('cases').children);
let pair, sample, row, start, marked, recommended, active, words, ends;
let finding = false, mark = () => false;

// Ring the marked sticker on its own plane, even during a slice turn.
player.over = (sticker, corner, context, width) => {
  if (!mark(sticker)) return;
  context.beginPath();
  for (let i = 0; i <= 48; i++) {
    const t = Math.PI * i / 24;
    context.lineTo(...corner(Math.cos(t), Math.sin(t), .28));
  }
  context.closePath();
  for (const [ink, scale] of [['#fff', .025], ['#10151b', .014]]) {
    context.strokeStyle = ink;
    context.lineWidth = Math.max(1, width * scale);
    context.stroke();
  }
};
// While finding the pair, only its edge and corner keep their colors.
player.quiet = ([x,y,z]) => finding && !(x === 1 && z === 1 && y <= 0);

function diagram(state) {
  const lit = up(state).map(s => 4 + s.p[0] + s.p[2]*3);
  const tiles = Array.from({length:9}, (_,i) => {
    const paint = i === 4 || lit.includes(i) ? 'lit' : i%2 ? '' : 'corner';
    return '<i class="'+paint+'"></i>';
  });
  return '<span class="outcome"><span>'+shape(state)+'<small>'+lit.length+' edges</small></span>' +
    '<span class="grid" aria-hidden="true">'+tiles.join('')+'</span></span>';
}

function selectCase(number, example) {
  pair = (number + sheet.length) % sheet.length;
  row = sheet[pair];
  sample = example % row.setups.length;
  $('browse').lastElementChild.textContent = 'Pair ' + (pair+1) + ' of ' + sheet.length;
  catalog.forEach((el,i) => el.setAttribute('aria-current',String(i===pair)));
  words = [...row.routes, row.setups[sample]];
  start = apply(initial,parse(words[setupIndex]));
  marked = read(start,row.spot);
  recommended = marked.face === 'U' ? 0 : 1;
  ends = row.routes.map(word => apply(start,parse(word)));
  for (const [i,button] of buttons.entries()) {
    const caption = ['If yellow','Any other color','Set up from solved'][i];
    const output = i === setupIndex ? '' : diagram(ends[i]);
    const moves = words[i].split(' ').map(w => '<span>'+w+'</span>').join('');
    button.classList.toggle('match',i===recommended);
    button.innerHTML = '<span class="round"></span><span>' +
      (output ? '<span class="when">'+caption+'</span>' : '') +
      '<code class="word">'+moves+'</code></span>'+output;
  }
  reset();
}

function focusPair(on) {
  finding = on;
  $('locate').setAttribute('aria-pressed',String(on));
  $('locate').firstElementChild.textContent = on ? 'All colors' : 'Find pair';
  player.draw();
}

function load(index) {
  focusPair(false);
  active = index;
  player.load(active === setupIndex ? initial : start, parse(words[active]), 'PLL');
}

function reset() {
  // At rest mark the top sticker. During insertion follow the yellow side
  // of that same physical edge. Each sticker owns its own home array.
  mark = sticker => {
    if (finding || active === setupIndex && player.index < player.moves.length) return false;
    const turning = active !== setupIndex && (player.index !== 0 || player.playing);
    return same(sticker.home,marked.home) && sticker.face === (turning ? 'U' : marked.face);
  };
  player.resetView();
  load(recommended);
}

function render() {
  const {index, moves, playing, state} = player;
  const end = index === moves.length;
  const ready = active === setupIndex ? end : index === 0 && !playing;
  $('back').disabled = index === 0 && !playing;
  $('step').disabled = end && active !== setupIndex;
  const status = finding ? 'Blue–red pair' : ready ? 'Last pair' : end ? isSolved(state) ? 'Cube solved' : shape(state)+' · '+up(state).length+' yellow edges'
    : (active === setupIndex ? 'Setup' : 'Insert')+' · '+index+' / '+moves.length;
  $('status').textContent = status;
  const center = row.spot === 'front' ? 'blue' : 'red';
  const color = {U:'yellow', R:'red', L:'orange', F:'blue', B:'green'}[marked.face];
  player.canvas.setAttribute('aria-label',finding ? 'Blue–red edge and white–blue–red corner in color.' : ready ? 'Last pair. The circled top sticker above '+center+' is '+color+'.' : status);
  const tied = up(ends[0]).length === up(ends[1]).length;
  if (finding) {
    $('feedback').textContent = 'These two pieces go between blue and red.';
  } else if (end && active !== setupIndex) {
    const undo = invert(moves).map(m => m.name).join(' ');
    $('feedback').innerHTML = 'Undo on your cube<code>'+undo+'</code>';
  } else if (!ready && active !== setupIndex) {
    $('feedback').textContent = 'Watch where yellow lands.';
  } else {
    $('feedback').textContent = tied ? 'Both give two yellow edges.' :
      'Above '+center+', the top sticker is '+color+'.';
  }
  for (const [i,button] of buttons.entries()) {
    const running = i===active && playing;
    const action = running ? 'Pause' : i===active && index && !end ? 'Resume' : 'Play';
    const name = ['if yellow', 'any other color', 'setup'][i];
    button.setAttribute('aria-label',action+' '+name+', '+words[i]+(i===setupIndex ? '' : ', '+shape(ends[i])+', '+up(ends[i]).length+' yellow edges'));
    button.querySelector('.round').innerHTML = running ? pause : play;
    button.querySelectorAll('.word span').forEach((token,j) => {
      token.classList.toggle('current', i === active && j === (playing ? index : index-1) && !ready);
    });
  }
}

buttons.forEach((button,i) => button.onclick = () => {
  if (active !== i || finding) load(i);
  player.toggle();
});
$('locate').onclick = () => {
  const show = !finding;
  reset();
  focusPair(show);
  render();
};
$('back').onclick = () => player.step(-1);
$('step').onclick = () => {
  focusPair(false);
  if (active === setupIndex && player.index === player.moves.length) load(recommended);
  player.step(1);
};
$('reset').onclick = reset;
$('view').onclick = () => player.resetView();
$('next').onclick = () => selectCase(pair,sample+1);
$('nextPair').onclick = () => selectCase(pair+1,0);
$('prevPair').onclick = () => selectCase(pair-1,0);
const picker = document.querySelector('dialog');
$('browse').onclick = () => {
  player.seek(player.index);
  picker.showModal();
  catalog[pair].scrollIntoView({block:'center'});
};
$('close').onclick = () => picker.close();
catalog.forEach((button,i) => button.onclick = () => {
  picker.close();
  selectCase(i,0);
});
document.addEventListener('keydown',event => {
  if (picker.open || event.altKey || event.ctrlKey || event.metaKey) return;
  const action = {ArrowRight:'step',ArrowLeft:'back',Home:'reset'}[event.key];
  if (action) {
    event.preventDefault();
    $(action).click();
  }
});
selectCase(0,0);
