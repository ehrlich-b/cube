import { f2lCases } from './strategies-coverage.js';
// Explanations are written for this walkthrough. Recognition states are generated
// by applying the inverse of each practice algorithm with the cube engine.
const a = (name, moves, look) => ({name, moves, look});
const s = (name, goal, look, tip, algorithms) => ({name, goal, look, tip, algorithms});
const sune = "R U R' U R U2 R'";
const anti = "R U2 R' U' R U' R'";
const t = "R U R' U' R' F R2 U' R' U' R U R' F'";
const ua = "R U' R U R U R U' R' U' R2";
const ub = "R2 U R U R' U' R' U' R' U R'";
const twist = "R' D' R D";
export const methods = {
  beginner: {name:'Beginner', subtitle:'Layer by layer', description:'One piece. One checkpoint. A whole cube.', stages:[
    s('White cross', 'Four white edges around the white center, with side colors matched.', 'Find an edge with white on it. Its second color tells you which side center it belongs beside.', 'Hold white down and blue front. Build each arm separately; protect the arms you already placed. This case needs just a half turn.', [a('Aligned edge · half turn', 'F2', 'A white-blue edge sits above the blue center. F2 takes it home.')]),
    s('White corners', 'Finish the white face and its matching side row.', 'Find a white corner above the slot between its other two centers.', 'Put the target slot at front-right. Repeat the trigger until the corner is seated; use U to bring the next corner over its home.', [a('Right corner insertion', "R U R' U'", 'A corner waits over the front-right slot. Watch all three stickers.')]),
    s('Middle edges', 'Finish two layers without disturbing white.', 'Choose a top edge without yellow. Match its front sticker to the center below.', 'The other sticker tells you left or right. If the edge is trapped, use an insertion to bring it up, then align it again.', [a('Insert to the right', "U R U' R' U' F' U F", 'The top edge belongs in the front-right slot.'), a('Insert to the left', "U' L' U L U F U' F'", 'The top edge belongs in the front-left slot.')]),
    s('Yellow cross', 'Make four yellow arms on top; corners can wait.', 'Look only at the four top edges: a dot, an L, a line, or a cross.', 'Hold a line horizontally, or the L at back-left. Apply the algorithm and look again; a dot needs more than one pass.', [a('Orient top edges', "F R U R' U' F'", 'Two yellow edge stickers point up. The other two need to flip.')]),
    s('Match yellow edges', 'Match all four yellow edges to their side centers.', 'Turn U and count how many edge side stickers match. The yellow corners are still free to move.', 'Keep white down. Top turns and this cycle arrange the edges; recheck after each complete group. The guided solve gives the exact setup.', [a('Cycle top edges', sune, 'Top edges need to move around the cross; corners may twist.')]),
    s('Place yellow corners', 'Put each corner between its three matching centers.', 'Ignore the direction of yellow for now. Compare each corner’s three colors with its surrounding centers.', 'Hold a correctly placed corner at front-right. Cycle the other three; repeat if needed. With none placed, do one cycle first.', [a('Cycle three corners', "U R U' L' U R' U' L", 'One corner stays home while the other three change places.')]),
    s('Turn yellow corners', 'Finish every face, then align the top layer.', 'Find a corner with yellow facing sideways. Bring it to top-front-right with U.', 'Repeat R′ D′ R D until yellow points up, then turn only U to the next corner. The lower layers look broken mid-sweep. Finish every corner before checking.', [a('Complete two-corner sweep', `${twist} ${twist} U ${twist} ${twist} ${twist} ${twist} U'`, 'Two corners need opposite twists. Watch the entire sweep restore the lower layers.')])
  ]},
  cfop: {name:'CFOP', subtitle:'Cross · F2L · OLL · PLL', description:'Pair pieces, then solve the last layer.', stages:[
    s('Cross', 'Solve four down-face edges with matching side centers.', 'Track white edges and their destinations before you turn.', 'Plan the cross as a group. This single-edge case is a starting point; the goal is to combine insertions efficiently.', [a('Cross edge insertion', 'F2', 'The white-blue edge is aligned with its side center.')]),
    s('F2L', 'Pair each white corner with its middle edge and insert both.', 'Find the white corner and middle edge sharing your open slot’s two side colors. Hold that slot at front-right. Practice nets use white down, blue front and red right; compare all five stickers.', 'All 41 pair cases are here, including pieces trapped in the slot. Turn U to match the net. If a target piece is in another unfinished slot, hold that slot at front-right and lift it out with R U R′; return your grip. Solve one pair, rotate y to the next open slot, and repeat. Completed pairs stay intact after each group.', [...f2lCases, a('Left pair insertion · alternate grip', "U' L' U L", 'A paired corner and edge can drop into the front-left slot.')]),
    s('OLL', 'Make the entire top face yellow while preserving F2L.', 'Read the top edge pattern first, then the yellow corner pattern.', 'Start with two-look OLL: make the cross, then orient corners. Turn U to match the pictured case. These seven corner cases cover a yellow cross.', [
      a('Edge line → cross', "F R U R' U' F'", 'Hold the yellow edge line horizontally.'),
      a('Edge L → cross', "F U R U' R' F'", 'Hold the two yellow arms at back and left. A dot needs both edge algorithms.'),
      a('Sune · one yellow corner', sune, 'One corner is yellow on top; compare side stickers with the picture.'),
      a('Anti-Sune · mirrored corner', anti, 'The one-corner pattern twists in the opposite direction.'),
      a('Headlights · two adjacent corners', "R2 D R' U2 R D' R' U2 R'", 'Two adjacent top corners share a yellow side direction.'),
      a('Bowtie · diagonal corners', "F' r U R' U' r' F R", 'Two diagonally opposite corners show yellow on top.'),
      a('Chameleon · adjacent corners', "r U R' U' r' F R F'", 'Two adjacent corners point up, with different yellow side directions.'),
      a('Pi · no yellow corners', "R U2 R2 U' R2 U' R2 U2 R", 'No corners point up; one side has two yellow corner stickers.'),
      a('H · no yellow corners', "R U R' U R U' R' U R U2 R'", 'No corners point up; look for two opposing yellow bars.')]),
    s('PLL', 'Move last-layer pieces into place without losing yellow.', 'Read the side colors of the top row. Find paired corner stickers and any solved edge.', 'For two-look PLL, place corners with T (adjacent swap) or Y (diagonal swap), then cycle edges with Ua or Ub. H and Z are shortcuts. Finish with a U alignment.', [
      a('T perm · adjacent corner swap', t, 'An adjacent pair of corners and a pair of edges exchange places.'),
      a('Ua perm · clockwise edge cycle', ua, 'Corners stay put; three edges cycle. Compare the solved bar with the picture.'),
      a('Ub perm · counterclockwise edge cycle', ub, 'The same three-edge pattern runs the other way.'),
      a('Y perm · diagonal corner swap', "F R U' R' U' R U R' F' R U R' U' R' F R F'", 'Diagonal corners swap along with two edges.'),
      a('H perm · opposite edges', "M2 U M2 U2 M2 U M2", 'All corners match; opposite edges must trade places.'),
      a('Z perm · adjacent edge pairs', "M2 U M2 U M' U2 M2 U2 M' U2", 'All corners match; two adjacent pairs of edges must trade places.')])
  ]},
  roux: {name:'Roux', subtitle:'Two blocks · corners · six edges', description:'Build blocks. Finish with M and U.', stages:[
    s('First block', 'Build a 1 × 2 × 3 block on the left around its center.', 'Find the down-left edge, then pair the two neighboring corners with their edges.', 'Work intuitively: match a corner-edge pair and attach it to the left block. This insertion demonstrates the last pair of an almost finished block.', [a('Left block pair insertion', "L' U L", 'A corner-edge pair sits above the left block’s open slot.')]),
    s('Second block', 'Build the matching block on the right, preserving the left.', 'Use the open top and middle slice to pair right-side pieces without breaking the first block.', 'The two blocks leave the top layer and middle slice free. This case shows a final right pair insertion.', [a('Right block pair insertion', "R U' R'", 'The right block has one open corner-edge slot.')]),
    s('CMLL', 'Orient and position all four top corners; ignore the six free edges.', 'Read yellow on the corners and their side-color pairs. Ignore top edge colors.', 'Start with two-look corners: use the corner OLL cases from CFOP to orient, then T or Y to permute. Full CMLL combines both looks; these are starter cases.', [a('Orient corners · Sune', sune, 'One yellow corner points up; compare its side stickers.'),a('Orient corners · Anti-Sune', anti, 'The mirrored one-corner case.'),a('Position corners · adjacent swap', t, 'Yellow corners are upright but two neighboring corners must trade places.'),a('Position corners · diagonal swap', "F R U' R' U' R U R' F' R U R' U' R' F R F'", 'Upright corners need a diagonal exchange.')]),
    s('Last six edges', 'Orient six edges, solve UL and UR, then finish the middle slice.', 'Keep both blocks on the left and right. With the corners upright, align their side colors using U. Inspect all six free edges, including the two underneath.', 'Choose a six-edge scramble for a complete three-step recipe. First put yellow or white on the U/D side of every free edge and align the centers to that axis. Then place UL and UR, using U, M2 and M U2 M groups; these groups restore orientation. Finally use M and U2 to finish the four middle edges and centers. Finish each full group before checking.', [a('Orient six edges · example', "M' U M' U M' U2 M U M U M U2", 'Read the top and down middle edges; this case has unoriented edges.'),a('Three-edge finish · example', "M2 U M U2 M' U M2", 'Three top edges cycle while both blocks stay intact.'),a('Opposite-edge finish · example', "M2 U M2 U2 M2 U M2", 'Opposite edges exchange with M2 and U turns.'),a('Middle slice alignment', 'M2', 'The middle slice is one half turn from its home position.')])
  ]}
};
// Two-look Roux corners reuse corner orientation only; edges are deliberately free.
methods.roux.stages[2].algorithms = [
  ...methods.cfop.stages[2].algorithms.slice(2),
  ...methods.roux.stages[2].algorithms.slice(2)
];
export const notation = [
  ['Faces', [['U','Up'],['D','Down'],['L','Left'],['R','Right'],['F','Front'],['B','Back']]],
  ['Wide turns', [['u','Up two layers · Uw'],['d','Down two layers · Dw'],['l','Left two layers · Lw'],['r','Right two layers · Rw'],['f','Front two layers · Fw'],['b','Back two layers · Bw']]],
  ['Slices', [['M','Middle · like L'],['E','Equator · like D'],['S','Standing · like F']]],
  ['Rotations', [['x','Whole cube · like R'],['y','Whole cube · like U'],['z','Whole cube · like F']]],
  ['Suffixes', [["R'",'Prime · counterclockwise'],['R2','Double · half turn']]]
];
export const inverse = text => text.trim().split(/\s+/).filter(Boolean).reverse().map(m => m.endsWith('2') ? m : m.endsWith("'") ? m.slice(0,-1) : `${m}'`).join(' ');

// The engine spells wide turns Rw; teaching notation also uses lowercase r.
export const engineMoves = text => text.replace(/\b([urfdlb])(?=['2]?(?:\s|$))/g, (_, face) => `${face.toUpperCase()}w`);
