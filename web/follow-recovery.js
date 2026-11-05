import { inverseTurn } from "./follow-guide.js";

// Include every layer, wide turn and grip available to the physical cube.
export function correctionTurns(size) {
  const turns = [];
  const add = base => { for (const suffix of ["", "'", "2"]) turns.push(base + suffix); };
  for (const face of "URFDLB") add(face);
  for (let depth = 2; depth <= size; depth++) for (const face of "URFDLB") {
    add(`${depth}${face}`);
    add(`${depth}${face}w`);
  }
  for (const grip of "xyz") add(grip);
  if (size % 2) for (const slice of "MES") add(slice);
  return turns;
}

export async function recoverVerifiedPath(engine, next, sequence) {
  if (!sequence.frames.at(-1).solved) return null;
  const positions = new Map(sequence.frames.map((frame, index) => [frame.cfen, index]));
  const join = (cfen, prefix) => {
    const index = positions.get(cfen);
    return index === undefined ? null : [...prefix, ...sequence.moves.slice(index)];
  };
  const direct = join(next.cfen, []);
  if (direct) return direct;
  const turns = correctionTurns(next.size);
  const neighbors = new Map();
  // Meet in the middle: each side visits one turn, rather than replaying every
  // pair. One-turn drift can rejoin any checkpoint in the verified solution.
  for (const [index, move] of turns.entries()) {
    const cfen = engine({op:"twist", cfen:next.cfen, moves:move}).state.cfen;
    const result = join(cfen, [move]);
    if (result) return result;
    neighbors.set(cfen, move);
    if (index % 32 === 31) await new Promise(requestAnimationFrame);
  }
  // Check both sides of an unconfirmed preview as well as the confirmed step.
  const checkpoints = new Set([sequence.index, Math.max(0, sequence.index - 1), Math.min(sequence.moves.length, sequence.index + 1)]);
  for (const index of checkpoints) for (const [ordinal, move] of turns.entries()) {
    const cfen = engine({op:"twist", cfen:sequence.frames[index].cfen, moves:move}).state.cfen;
    const first = neighbors.get(cfen);
    if (first) return [first, inverseTurn(move), ...sequence.moves.slice(index)];
    if (ordinal % 32 === 31) await new Promise(requestAnimationFrame);
  }
  return null;
}
