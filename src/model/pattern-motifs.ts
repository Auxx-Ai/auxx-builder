/** Repeating drafting motifs in spacing units, shared by screen, swatches and vector export. */
export interface PatternMotif {
  tile: readonly [number, number]
  lines: readonly (readonly [number, number, number, number])[]
}

const MOTIFS = {
  concrete: {
    tile: [4, 4],
    lines: [
      [0.32, 0.48, 0.72, 0.62],
      [0.72, 0.62, 0.49, 0.98],
      [0.49, 0.98, 0.32, 0.48],
      [2.38, 0.24, 2.75, 0.56],
      [2.75, 0.56, 2.22, 0.72],
      [2.22, 0.72, 2.38, 0.24],
      [1.24, 2.15, 1.73, 2.02],
      [1.73, 2.02, 1.58, 2.62],
      [1.58, 2.62, 1.24, 2.15],
      [3.12, 2.84, 3.57, 3.07],
      [3.57, 3.07, 3.27, 3.48],
      [3.27, 3.48, 3.12, 2.84],
      [1.26, 0.36, 1.34, 0.43],
      [3.35, 1.38, 3.46, 1.43],
      [0.34, 2.64, 0.43, 2.71],
      [2.32, 3.55, 2.42, 3.6],
      [0.81, 3.45, 0.96, 3.52],
      [2.57, 1.73, 2.67, 1.78],
    ],
  },
  brick: {
    tile: [2, 2],
    lines: [
      [0, 0, 2, 0],
      [0, 1, 2, 1],
      [0, 0, 0, 1],
      [1, 1, 1, 2],
    ],
  },
  block: {
    tile: [3, 2],
    lines: [
      [0, 0, 3, 0],
      [0, 1, 3, 1],
      [0, 0, 0, 1],
      [1.5, 1, 1.5, 2],
    ],
  },
  wood: {
    tile: [4, 2],
    lines: [
      [0, 0.15, 1, 0.22],
      [1, 0.22, 2, 0.12],
      [2, 0.12, 3, 0.2],
      [3, 0.2, 4, 0.15],
      [0, 0.8, 1, 0.65],
      [1, 0.65, 2, 0.82],
      [2, 0.82, 3, 0.72],
      [3, 0.72, 4, 0.8],
      [0, 1.4, 1, 1.52],
      [1, 1.52, 2, 1.38],
      [2, 1.38, 3, 1.48],
      [3, 1.48, 4, 1.4],
    ],
  },
  tiles: {
    tile: [1, 1],
    lines: [
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ],
  },
  // Schema 90 (the Earth starter): groups of three short strokes turning a quarter turn from one
  // group to the next, as a drafting earth fill.
  earth: {
    tile: [4, 4],
    lines: [
      [0.2, 1.0, 1.0, 0.2],
      [0.6, 1.4, 1.4, 0.6],
      [1.0, 1.8, 1.8, 1.0],
      [2.2, 2.2, 3.0, 3.0],
      [2.6, 1.8, 3.4, 2.6],
      [3.0, 1.4, 3.8, 2.2],
    ],
  },
} as const satisfies Record<string, PatternMotif>

export type MotifPattern = keyof typeof MOTIFS
export const patternMotif = (pattern: MotifPattern): PatternMotif => MOTIFS[pattern]
