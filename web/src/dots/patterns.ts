/** Marks on a grid of 5 by 5 dots, row by row. */
export const patterns = {
  home: "0010001110111110101001010",
  users: "0111001110001000111011111",
  route: "1000101010001000101010001",
  price: "1111110000111110000111111",
  logs: "1110100000111110000011101",
  key: "0110010010011000010000110",
  talk: "1111110001111110100010000",
  coin: "0111011011101011101101110",
  me: "0010001110001000111001010",
  team: "0101001010000001101111011",
  bell: "0010001110011101111100100",
  mail: "1111111011101011000111111",
  gear: "1010101110110110111010101",
  sync: "0111010001101011000101110",
  cross: "1000101010001000101010001",
  check: "0000000001000101010001000",
  pulse: "0000001110011100111000000",
  pulseWide: "0111011111111111111101110",
  rest: "0000000000001000000000000",
  loom: "0101011111010101111101010",
  loomTurn: "1010111111101011111110101",
  plus: "0010000100111110010000100",
  minus: "0000000000111110000000000",
  warn: "0010000100001000000000100",
  up: "0010001110101010010000100",
  down: "0010000100101010111000100",
  grip: "0101000000010100000001010",
  copy: "1111010010111111001001111",
  chevron: "0000010001010100010000000",
  chevronUp: "0000000100010101000100000",
  find: "0110010010100100111000001",
  findTurn: "0011001001010010011110000",
  eye: "0000001110101010111000000",
  eyeShut: "0000010001011100101000000",
  digits: "1010100000101010000010101",
  keys: "1010100000101010000010101",
  slider: "0000000100111110010000000",
  more: "0000000000101010000000000",
  left: "0010001000111110100000100",
  right: "0010000010111110001000100",
  turn0: "1100011000000000000000000",
  turn1: "0001100011000000000000000",
  turn2: "0000000000000000001100011",
  turn3: "0000000000000001100011000",
} as const;
export type PatternName = keyof typeof patterns;

const mirrored = (bits: readonly number[]) =>
  Array.from({ length: 5 }, (_, row) => {
    const [edge, side, middle] = bits.slice(row * 3, row * 3 + 3);
    return `${edge}${side}${middle}${side}${edge}`;
  }).join("");

/** A mirrored 5 by 5 mark worked out from the text, so the same key always gets the same one. */
export function shapeOf(text: string): string {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  for (;;) {
    hash = (hash ^ (hash << 13)) >>> 0;
    hash = (hash ^ (hash >>> 17)) >>> 0;
    hash = (hash ^ (hash << 5)) >>> 0;
    if (hash === 0) hash = 2166136261;
    const bits = Array.from({ length: 15 }, (_, index) => (hash >>> (index + 7)) & 1);
    const mark = mirrored(bits);
    const lit = mark.split("1").length - 1;
    if (lit >= 10 && lit <= 16 && mark.slice(0, 5).includes("1") && mark.slice(20).includes("1")) return mark;
  }
}
