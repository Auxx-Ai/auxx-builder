/** Synthetic pages for the Detect and Table fill tests (`FA-i`): runs and segments in page mm. */
import type { PdfTextRun } from '../../integrations/pdf'
import type { FormDetectSegment } from './detect'

/** A horizontal run at baseline (`x`, `y`), font height `fontMm`, each character `fontMm / 2` wide. */
export function testRun(text: string, x: number, y: number, fontMm = 3.5): PdfTextRun {
  const width = [...text].length * fontMm * 0.5
  return {
    text,
    startMm: { x, y },
    endMm: { x: x + width, y },
    upMm: { x: 0, y: fontMm },
    boxMm: { minX: x, minY: y - 0.2 * fontMm, maxX: x + width, maxY: y + 0.8 * fontMm },
    endsLine: true,
  }
}

export const testLine = (ax: number, ay: number, bx: number, by: number): FormDetectSegment => ({
  a: { x: ax, y: ay },
  b: { x: bx, y: by },
})

/** The four sides of a rectangle. */
export const testRect = (
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): FormDetectSegment[] => [
  testLine(minX, minY, maxX, minY),
  testLine(maxX, minY, maxX, maxY),
  testLine(maxX, maxY, minX, maxY),
  testLine(minX, maxY, minX, minY),
]

/**
 * A ruled grid: `columns` widths from `x`, `rows` heights down from `top`; every line runs the
 * whole table (as most tables are drawn).
 */
export function testGrid(
  x: number,
  top: number,
  columns: readonly number[],
  rows: readonly number[],
): { segments: FormDetectSegment[]; xs: number[]; ys: number[] } {
  const xs = [x]
  for (const w of columns) xs.push(xs[xs.length - 1] + w)
  const ys = [top]
  for (const h of rows) ys.push(ys[ys.length - 1] - h)
  const segments: FormDetectSegment[] = []
  for (const y of ys) segments.push(testLine(xs[0], y, xs[xs.length - 1], y))
  for (const lx of xs) segments.push(testLine(lx, ys[0], lx, ys[ys.length - 1]))
  return { segments, xs, ys }
}
