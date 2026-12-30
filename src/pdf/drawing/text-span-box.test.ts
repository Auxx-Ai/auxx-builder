import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import { textLines } from '../jobs/text-lines'
import { textSpanBox } from './text-span-box'

const run = (text: string, x: number, y = 100, charMm = 2, height = 4): PdfTextRun => ({
  text,
  startMm: { x, y },
  endMm: { x: x + text.length * charMm, y },
  upMm: { x: 0, y: height },
  boxMm: {
    minX: x,
    minY: y - height * 0.2,
    maxX: x + text.length * charMm,
    maxY: y + height * 0.8,
  },
  endsLine: false,
})

describe('textSpanBox (LK5)', () => {
  it('cuts the characters out of runs joined on one baseline', () => {
    // `SEE A-` and `201` written as two runs: the reference spans both.
    const runs = [run('SEE A-', 10), run('201', 22)]
    const [line] = textLines(runs)
    expect(line.text).toBe('SEE A-201')
    const box = textSpanBox(runs, line, 4, 9)
    expect(box?.rotationDeg).toBe(0)
    expect((box?.center.x ?? 0) - (box?.widthMm ?? 0) / 2).toBeCloseTo(18, 6)
    expect((box?.center.x ?? 0) + (box?.widthMm ?? 0) / 2).toBeCloseTo(28, 6)
    expect((box?.center.y ?? 0) - (box?.heightMm ?? 0) / 2).toBeCloseTo(100 - 0.8, 6)
    expect((box?.center.y ?? 0) + (box?.heightMm ?? 0) / 2).toBeCloseTo(100 + 3.2, 6)
  })

  it('turns with rotated text', () => {
    const upright: PdfTextRun = {
      text: 'A-101',
      startMm: { x: 50, y: 10 },
      endMm: { x: 50, y: 20 },
      upMm: { x: -4, y: 0 },
      boxMm: { minX: 46.8, minY: 10, maxX: 50.8, maxY: 20 },
      endsLine: false,
    }
    const [line] = textLines([upright])
    const box = textSpanBox([upright], line, 0, 5)
    expect(box?.rotationDeg).toBe(90)
    expect(box?.widthMm).toBeCloseTo(10, 6)
    expect(box?.heightMm).toBeCloseTo(4, 6)
    expect(box?.center.x).toBeCloseTo(50 - 1.2, 6)
    expect(box?.center.y).toBeCloseTo(15, 6)
  })
})
