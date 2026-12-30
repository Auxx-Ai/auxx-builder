import { describe, expect, it } from 'vitest'
import {
  composeAffine,
  type FormAffine,
  type FormPaintContext,
  type PlacedFormDraw,
  paintFormDraws,
  unrotatedPageToPx,
} from './appearance-paint'

/** A context that records the calls and the transform each drawing call ran under. */
function recorder() {
  const calls: string[] = []
  let transform: FormAffine = [1, 0, 0, 1, 0, 0]
  const at = (name: string, ...args: unknown[]) =>
    calls.push(
      `${name}(${args.join(',')})@${transform.map((n) => Math.round(n * 1000) / 1000).join(',')}`,
    )
  const ctx: FormPaintContext = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    setTransform: (a, b, c, d, e, f) => {
      transform = [a, b, c, d, e, f]
    },
    beginPath: () => {},
    moveTo: (x, y) => at('moveTo', x, y),
    lineTo: (x, y) => at('lineTo', x, y),
    bezierCurveTo: () => at('bezier'),
    closePath: () => at('closePath'),
    rect: (x, y, w, h) => at('rect', x, y, w, h),
    fill: () => at('fill'),
    stroke: () => at('stroke'),
    clip: () => at('clip'),
    fillText: (text) => at('fillText', text),
    setLineDash: (dash) => calls.push(`dash(${dash.join(',')})`),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textBaseline: '',
  }
  return { ctx, calls }
}

describe('composeAffine', () => {
  it('applies the right map first', () => {
    const scale: FormAffine = [2, 0, 0, 2, 0, 0]
    const move: FormAffine = [1, 0, 0, 1, 5, 7]
    expect(composeAffine(scale, move)).toEqual([2, 0, 0, 2, 10, 14])
    expect(composeAffine(move, scale)).toEqual([2, 0, 0, 2, 5, 7])
  })
})

describe('paintFormDraws', () => {
  const draw: PlacedFormDraw = {
    list: {
      width: 10,
      height: 5,
      items: [
        {
          kind: 'path',
          path: [
            { op: 'M', x: 0, y: 0 },
            { op: 'L', x: 10, y: 0 },
          ],
          stroke: '#ff0000',
          lineWidth: 1,
          dash: [3],
        },
        {
          kind: 'clip',
          x: 1,
          y: 1,
          width: 8,
          height: 3,
          items: [
            { kind: 'text', text: 'Hi', x: 2, y: 1, font: 'helvetica', size: 10, color: '#000000' },
          ],
        },
      ],
    },
    toPage: [1, 0, 0, 1, 20, 30],
  }

  it('paints paths, clips and text under the placed transform and restores', () => {
    const { ctx, calls } = recorder()
    paintFormDraws(ctx, [draw], unrotatedPageToPx(100, 2))
    // Form (0, 0) is page (20, 30), drawn at 2 px/mm from the top of a 100 mm page.
    expect(calls).toContain('moveTo(0,0)@2,0,0,-2,40,140')
    expect(calls).toContain('dash(3)')
    expect(calls).toContain('rect(1,1,8,3)@2,0,0,-2,40,140')
    expect(calls).toContain('clip()@2,0,0,-2,40,140')
    // Text is set at 100 px and scaled by size / 100, flipped back to Y down.
    expect(calls).toContain('fillText(Hi)@0.2,0,0,0.2,44,138')
    expect(calls[0]).toBe('save')
    expect(calls.at(-1)).toBe('restore')
  })

  it('paints nothing without draws', () => {
    const { ctx, calls } = recorder()
    paintFormDraws(ctx, [], [1, 0, 0, 1, 0, 0])
    expect(calls).toEqual([])
  })
})
