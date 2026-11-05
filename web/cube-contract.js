// Shared boundary for the renderer, engine adapter and session consumers.
export const MIN_SIZE = 2, MAX_SIZE = 20, MAX_SOLVE_SIZE = 7;

export function parseSize(text = "3") {
  if (!/^(?:[2-9]|1[0-9]|20)$/.test(String(text))) throw new Error("Invalid cube size.");
  return Number(text);
}

export function capabilities(size) {
  parseSize(size);
  return { state: true, twist: true, sequence: true, solve: size <= MAX_SOLVE_SIZE,
    learn: size <= MAX_SOLVE_SIZE, find: size === 3 };
}

export function parseMove(token, size = 3) {
  parseSize(size);
  const match = /^((?:[1-9]|1[0-9]|20))?([URFDLB]w?|[MESxyz])('|2)?$/.exec(token);
  if (!match) throw new Error(`Invalid move ${token}`);
  const [, number, base, suffix = ""] = match;
  const wide = base.endsWith("w"), depth = Number(number || (wide ? 2 : 1));
  if ((number && /^[MESxyz]$/.test(base)) || depth > size ||
      ("MES".includes(base) && size % 2 === 0)) throw new Error(`Move ${token} is unavailable on ${size}×${size}`);
  return { base, depth, wide, suffix };
}
