import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import { textLines } from './text-lines'

/** A run along +x at `(x, y)` with `chars` characters of `size` mm, each 0.5 × size wide. */
function run(text: string, x: number, y: number, size = 4, width = text.length * size * 0.5) {
  return turned(text, x, y, 0, size, width)
}

/** A run whose baseline runs at `deg` from +x. */
function turned(
  text: string,
  x: number,
  y: number,
  deg: number,
  size = 4,
  width = text.length * size * 0.5,
): PdfTextRun {
  const ux = Math.cos((deg * Math.PI) / 180)
  const uy = Math.sin((deg * Math.PI) / 180)
  const end = { x: x + ux * width, y: y + uy * width }
  const up = { x: -uy * size, y: ux * size }
  const xs = [x, end.x, x + up.x, end.x + up.x]
  const ys = [y, end.y, y + up.y, end.y + up.y]
  return {
    text,
    startMm: { x, y },
    endMm: end,
    upMm: up,
    boxMm: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
    endsLine: false,
  }
}

describe('textLines', () => {
  it('joins runs an exporter split on one baseline, without a space where they touch', () => {
    const lines = textLines([run('A-', 10, 10), run('101', 14, 10)])
    expect(lines.map((line) => line.text)).toEqual(['A-101'])
    expect(lines[0].spans).toEqual([
      { run: 0, start: 0, end: 2 },
      { run: 1, start: 2, end: 5 },
    ])
  })

  it('reads a word gap as a space and a wide gap as a new line', () => {
    const lines = textLines([run('SEE', 10, 10), run('A-201', 17, 10), run('NORTH', 60, 10)])
    expect(lines.map((line) => line.text)).toEqual(['SEE A-201', 'NORTH'])
    expect(lines[0].spans[1]).toEqual({ run: 1, start: 4, end: 9 })
  })

  it('joins runs given out of order and a run slightly off the baseline', () => {
    const lines = textLines([run('501', 14, 10.5), run('5/A-', 6, 10)])
    expect(lines.map((line) => line.text)).toEqual(['5/A-501'])
    expect(lines[0].spans.map((span) => span.run)).toEqual([1, 0])
  })

  it('orders lines top to bottom, then rows from left to right', () => {
    const lines = textLines([
      run('B', 10, 10),
      run('TITLE', 10, 30),
      run('C', 40, 10.2),
      run('SHEET', 10, 20),
    ])
    expect(lines.map((line) => line.text)).toEqual(['TITLE', 'SHEET', 'B', 'C'])
  })

  it('joins turned text along its own direction', () => {
    const lines = textLines([turned('A-', 50, 10, 90), turned('101', 50, 14, 90)])
    expect(lines.map((line) => line.text)).toEqual(['A-101'])
    expect(lines[0].startMm).toEqual({ x: 50, y: 10 })
  })

  it('leaves out lines of white space only and keeps spaces the runs carry', () => {
    const lines = textLines([run('A ', 10, 10), run('B', 16, 10), run('  ', 10, 0)])
    expect(lines.map((line) => line.text)).toEqual(['A B'])
  })
})
