import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import {
  normalizeScaleText,
  repairScaleHyphens,
  scalesInLine,
  scaleTextMatches,
  textLines,
} from './scale-text'

const ratios = (line: string) => scalesInLine(line).map((match) => match.ratio)
const labels = (line: string) => scalesInLine(line).map((match) => match.label)

function run(text: string, endsLine = false): PdfTextRun {
  const p = { x: 0, y: 0 }
  return {
    text,
    startMm: p,
    endMm: p,
    upMm: p,
    boxMm: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    endsLine,
  }
}

describe('scale text (S3)', () => {
  it('reads architectural scales in typed and typographic notations', () => {
    expect(labels('SCALE: 1/4″ = 1′-0″')).toEqual(['1/4″ = 1′-0″'])
    expect(ratios('SCALE: 1/4" = 1\'-0"')).toEqual([48])
    expect(ratios('1/4"=1\'-0"')).toEqual([48])
    expect(ratios('1/8” = 1’-0”')).toEqual([96])
    expect(ratios('Scale ¼" = 1\'-0"')).toEqual([48])
    expect(ratios('1½" = 1\'-0"')).toEqual([8])
    expect(ratios('1-1/2" = 1\'-0"')).toEqual([8])
    expect(ratios('3⁄16" = 1\'-0"')).toEqual([64])
    expect(ratios('12" = 1\'-0"')).toEqual([1])
    expect(ratios('1/4 IN = 1 FT')).toEqual([48])
    expect(ratios("1/4'' = 1'-0''")).toEqual([48])
  })

  it('repairs a hyphen that reads as a digit, only to a listed scale', () => {
    expect(ratios('1/8" = 1\'80"')).toEqual([96])
    expect(ratios('SCALE: 1/4″ = 1′50″')).toEqual([48])
    expect(repairScaleHyphens('1/8" = 1\'80"')).toBe('1/8" = 1\'-0"')
    expect(ratios('A 1/8" = 1\'80" B 1/4" = 1\'80"')).toEqual([96, 48])
    // Inches of a foot or more that no listed scale explains give no scale.
    expect(ratios('1/8" = 1\'87"')).toEqual([])
    expect(ratios('1/8" = 1\'-80"')).toEqual([])
    // Inches that can be: as written.
    for (const [text, ratio] of [
      ['1/8" = 1\'-0"', 96],
      ['1/8" = 1\'0"', 96],
      ['1/8" = 1\' 0"', 96],
      ['1/8" = 1\'-6"', 144],
      ['1/8" = 1\'10"', 176],
    ] as const) {
      expect(ratios(text), text).toEqual([ratio])
      expect(repairScaleHyphens(text)).toBe(text)
    }
  })

  it('reads engineering and other imperial scales', () => {
    expect(labels('1" = 20\'')).toEqual(['1″ = 20′'])
    expect(ratios('1" = 20\'-0"')).toEqual([240])
    expect(labels('SCALE 1" = 15\'')).toEqual(['1″ = 15′'])
    expect(ratios('1"=100\'')).toEqual([1200])
  })

  it('reads metric ratios on a line that names a scale or holds nothing else', () => {
    expect(labels('SCALE 1:50')).toEqual(['1:50'])
    expect(ratios('Scale: 1 : 100 @ A1')).toEqual([100])
    expect(ratios('1:50')).toEqual([50])
    expect(ratios('M 1:20')).toEqual([20])
    expect(labels('SCALE 1:75')).toEqual(['1:75'])
    expect(ratios('Maßstab 1:250')).toEqual([250])
    // A listed scale from 1:20 on also counts on a line that names none.
    expect(ratios('Site plan  1:50')).toEqual([50])
    expect(ratios('Plan 1:75')).toEqual([])
    expect(ratios('Detail 1:5')).toEqual([])
  })

  it('ignores ratios in notes, slopes, mixes and times', () => {
    expect(ratios('PROVIDE 1:12 MAX AT RAMP')).toEqual([])
    expect(ratios('SCALE 1:50, RAMP SLOPE 1:12')).toEqual([50])
    expect(ratios('SCALE 1:50 SLOPE 1:20')).toEqual([50])
    expect(ratios('PROVIDE 1:20 RAMP')).toEqual([])
    expect(ratios('CONCRETE MIX 1:2:3')).toEqual([])
    expect(ratios('MEETING 10:30')).toEqual([])
    expect(ratios('SCALE ASPECT RATIO 1:2')).toEqual([])
    expect(ratios('SCALE: AS NOTED')).toEqual([])
    expect(ratios('3/4" PLYWOOD')).toEqual([])
  })

  it('reads nothing on a line that says not to scale', () => {
    expect(ratios('1:1 SCALE NTS')).toEqual([])
    expect(ratios('SCALE: N.T.S.')).toEqual([])
    expect(ratios('1/4" = 1\'-0" NOT TO SCALE')).toEqual([])
  })

  it('keeps several scales of a line in reading order', () => {
    expect(ratios('DETAIL A 1" = 1\'-0"   PLAN 1/4" = 1\'-0"')).toEqual([12, 48])
  })

  it('joins runs into lines and lists every scale of a sheet once', () => {
    const runs = [
      run('PLAN'),
      run('SCALE:'),
      run('1/4"'),
      run('='),
      run('1\'-0"', true),
      run('DETAIL 3 SCALE 1" = 1\'-0"', true),
      run('ENLARGED PLAN 1/4" = 1\'-0"', true),
      run('1:1 SCALE NTS', true),
    ]
    expect(textLines(runs)[0]).toBe('PLAN SCALE: 1/4" = 1\'-0"')
    expect(scaleTextMatches(runs).map((match) => match.label)).toEqual([
      '1/4″ = 1′-0″',
      '1″ = 1′-0″',
    ])
  })

  it('normalizes marks', () => {
    expect(normalizeScaleText('1⁄4″ = 1′–0″')).toBe('1/4" = 1\'–0"')
  })
})
