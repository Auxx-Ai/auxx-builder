import { describe, expect, it, vi } from 'vitest'
import {
  MODIFY_REFERENCE,
  PDF_SKETCH_LOOK,
  SKETCH_SESSION_STYLE,
} from '../../../config/editor-policy'
import { LIGHT_SCENE } from '../../../scene/scene-theme'
import { createBoardDocument } from '../../../board/document'
import type { BoardClip, BoardPoint } from '../../../board/model'
import { createPdfSelectionStore } from '../../interaction/selection'
import { clipGoToSpot, clipGoToTooltip, CLIP_GO_TO } from '../clip-go-to-button'
import { clipOf } from '../edits'
import type { PdfSketchModifyMarks, PdfToolPreview } from '../../tools/common'
import { boardColors, MARQUEE_LOOK } from './board-look'
import { BoardScene } from './scene'
import { paintClipSketchPreview } from './tools/clip-sketch-tool'
import { createSelectTool } from './tools/select-tool'
import type { BoardCanvasEvents, BoardPaint, BoardPointer, BoardToolHost } from './tools/tool'

const clip = (id: string, x = 0): BoardClip =>
  clipOf(
    {
      source: {
        documentId: 'pdf-1',
        pageId: 'p1',
        region: { kind: 'box', box: { x: 0, y: 0, width: 100, height: 50 } },
      },
      at: { x, y: 0 },
    },
    id,
  )

/** A host at 1 board mm per CSS px, screen = board with Y down. */
function hostOf(items: BoardClip[], events: Partial<BoardCanvasEvents> = {}) {
  const board = createBoardDocument({ name: 'B', items })
  const selection = createPdfSelectionStore()
  const all: BoardCanvasEvents = {
    onMove: vi.fn(),
    onPlace: vi.fn(),
    onDelete: vi.fn(),
    onOpenSource: vi.fn(),
    ...events,
  }
  const tool = createSelectTool()
  const host: BoardToolHost = {
    events: all,
    board,
    selection,
    readOnly: false,
    scene: () => new BoardScene(board, tool.preview?.() ?? null, () => 0),
    toScreen: (p) => ({ x: p.x, y: -p.y }),
    mmPerPixel: () => 1,
    schedule: () => {},
  }
  const at = (p: BoardPoint, shiftKey = false): BoardPointer => ({
    at: { x: p.x, y: -p.y },
    board: p,
    shiftKey,
    altKey: false,
  })
  return { host, tool, selection, events: all, at }
}

describe('the board canvas (DB-R)', () => {
  it('hit-tests clips by their loops: a click in a hole falls through to the clip behind (DB-9a)', () => {
    const back = clip('back')
    const front: BoardClip = {
      ...clip('front'),
      source: {
        ...clip('front').source,
        region: {
          kind: 'loops',
          loops: [
            [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 100, y: 50 },
              { x: 0, y: 50 },
            ],
            [
              { x: 40, y: 15 },
              { x: 60, y: 15 },
              { x: 60, y: 35 },
              { x: 40, y: 35 },
            ],
          ],
        },
      },
    }
    const board = createBoardDocument({ name: 'B', items: [back, front] })
    const scene = new BoardScene(board, null, () => 0)
    // Board (0, 0) is the centre of both clips: inside the front clip's hole.
    expect(scene.clipAt({ x: 0, y: 0 })?.id).toBe('back')
    expect(scene.clipAt({ x: -30, y: 0 })?.id).toBe('front')
    expect(scene.hitIdAt({ x: 0, y: 0 }, 1)).toBe('back')
  })

  it('applies a tool preview to the scene: a move shifts clips and their frames', () => {
    const board = createBoardDocument({ name: 'B', items: [clip('a'), clip('b', 200)] })
    const scene = new BoardScene(board, { move: { ids: ['a'], delta: { x: 10, y: 5 } } }, () => 0)
    const [a, b] = scene.clips
    expect(scene.placementOf(a)).toMatchObject({ x: 10, y: 5 })
    expect(scene.placementOf(b)).toEqual(b.placement)
    expect(scene.clipAt({ x: 0, y: 0 })?.id).toBe('a')
    expect(scene.hitIdAt({ x: 1000, y: 1000 }, 1)).toBeNull()
  })

  it('Select: a click selects, Shift-click toggles, a drag moves, a marquee selects inside', () => {
    const { host, tool, selection, events, at } = hostOf([clip('a'), clip('b', 200)])
    tool.down(at({ x: 0, y: 0 }), host)
    tool.up(at({ x: 0, y: 0 }), host)
    expect(selection.get().ids).toEqual(['a'])
    tool.down(at({ x: 200, y: 0 }, true), host)
    tool.up(at({ x: 200, y: 0 }, true), host)
    expect(selection.get().ids).toEqual(['a', 'b'])
    tool.down(at({ x: 200, y: 0 }, true), host)
    tool.up(at({ x: 200, y: 0 }, true), host)
    expect(selection.get().ids).toEqual(['a'])
    // A drag on the selected clip moves it; the preview shows it moved before the release.
    tool.down(at({ x: 0, y: 0 }), host)
    tool.move(at({ x: 20, y: 10 }), host)
    expect(tool.preview?.()).toEqual({ move: { ids: ['a'], delta: { x: 20, y: 10 } } })
    tool.up(at({ x: 20, y: 10 }), host)
    expect(events.onMove).toHaveBeenCalledWith(['a'], { x: 20, y: 10 })
    // A drag on empty board selects what lies wholly inside.
    tool.down(at({ x: 120, y: 100 }), host)
    tool.move(at({ x: 300, y: -100 }), host)
    tool.up(at({ x: 300, y: -100 }), host)
    expect(selection.get().ids).toEqual(['b'])
    // A click on empty board clears; Escape drops a running press.
    tool.down(at({ x: 1000, y: 1000 }), host)
    tool.up(at({ x: 1000, y: 1000 }), host)
    expect(selection.get().ids).toEqual([])
    tool.down(at({ x: 0, y: 0 }), host)
    expect(tool.cancel(host)).toBe(true)
    expect(tool.busy()).toBe(false)
  })

  /** Runs `body` as on macOS (`is-mac` on `<html>`, as `app-root.tsx` sets it) or elsewhere. */
  const onPlatform = (mac: boolean, body: () => void) => {
    vi.stubGlobal('document', {
      documentElement: { classList: { contains: (name: string) => mac && name === 'is-mac' } },
    })
    try {
      body()
    } finally {
      vi.unstubAllGlobals()
    }
  }

  it('Select on macOS: a double-click on a clip starts Edit sketch, not the source; ⌘-click opens it, Ctrl-click does not (owner, October 21)', () =>
    onPlatform(true, () => {
      const onEditClip = vi.fn()
      const { host, tool, selection, events, at } = hostOf([clip('a'), clip('b', 200)], {
        onEditClip,
      })
      tool.down(at({ x: 0, y: 0 }), host)
      tool.up(at({ x: 0, y: 0 }), host)
      tool.doubleClick?.(at({ x: 0, y: 0 }), host)
      expect(onEditClip).toHaveBeenCalledWith('a')
      expect(events.onOpenSource).not.toHaveBeenCalled()
      // Ctrl-click is the right-click gesture on macOS: an ordinary press, never the source.
      const ctrlClick = { ...at({ x: 200, y: 0 }), ctrlKey: true }
      expect(tool.down(ctrlClick, host)).toBe(true)
      tool.up(ctrlClick, host)
      expect(events.onOpenSource).not.toHaveBeenCalled()
      selection.select(['a'], 'replace')
      // ⌘-click: opens the source, takes no press and leaves the selection as it was.
      const modClick = { ...at({ x: 200, y: 0 }), metaKey: true }
      expect(tool.down(modClick, host)).toBe(false)
      expect(tool.busy()).toBe(false)
      expect(events.onOpenSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
      expect(selection.get().ids).toEqual(['a'])
      // Its double-click's second click does not start Edit sketch as well.
      tool.doubleClick?.(modClick, host)
      expect(onEditClip).toHaveBeenCalledTimes(1)
      // ⌘-click on empty board is an ordinary press.
      expect(tool.down({ ...at({ x: 120, y: 100 }), metaKey: true }, host)).toBe(true)
      tool.up(at({ x: 120, y: 100 }), host)
      expect(events.onOpenSource).toHaveBeenCalledTimes(1)
      // Read only: no Edit sketch.
      const readOnly = { ...host, readOnly: true }
      tool.doubleClick?.(at({ x: 0, y: 0 }), readOnly)
      expect(onEditClip).toHaveBeenCalledTimes(1)
      expect(clipGoToTooltip()).toBe('Go to source (⌘-click)')
    }))

  it('Select off macOS: Ctrl-click on a clip opens its source', () =>
    onPlatform(false, () => {
      const { host, tool, selection, events, at } = hostOf([clip('a'), clip('b', 200)])
      selection.select(['a'], 'replace')
      const ctrlClick = { ...at({ x: 200, y: 0 }), ctrlKey: true }
      expect(tool.down(ctrlClick, host)).toBe(false)
      expect(tool.busy()).toBe(false)
      expect(events.onOpenSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
      expect(selection.get().ids).toEqual(['a'])
      expect(clipGoToTooltip()).toBe('Go to source (Ctrl-click)')
    }))

  it('places Go to source after a shown title, else above the top-left corner outside the clip', () => {
    const toScreen = (p: BoardPoint) => ({ x: p.x, y: -p.y })
    const named: BoardClip = { ...clip('a'), name: 'Detail 4' }
    // 100 × 50 mm at 1 px per mm, centred on the origin: top-left at (-50, -25) on screen.
    const beside = clipGoToSpot({
      clip: named,
      placement: named.placement,
      pageRotationCw: 0,
      toScreen,
      textWidth: () => 40,
    })
    expect(beside.besideTitle).toBe(true)
    expect(beside.left).toBeCloseTo(-50 + 40 + CLIP_GO_TO.gapPx)
    // A title longer than the clip is cut to its width.
    expect(
      clipGoToSpot({
        clip: named,
        placement: named.placement,
        pageRotationCw: 0,
        toScreen,
        textWidth: () => 500,
      }).left,
    ).toBeCloseTo(-50 + 100 + CLIP_GO_TO.gapPx)
    // No title, or a clip too narrow for one: above the corner, outside the clip.
    const untitled = clipGoToSpot({
      clip: clip('b'),
      placement: clip('b').placement,
      pageRotationCw: 0,
      toScreen,
      textWidth: () => 40,
    })
    expect(untitled.besideTitle).toBe(false)
    expect(untitled.left).toBeCloseTo(-50)
    expect(untitled.top + CLIP_GO_TO.sizePx).toBeLessThan(-25)
    const narrow = clipGoToSpot({
      clip: named,
      placement: { ...named.placement, zoom: 0.5 },
      pageRotationCw: 0,
      toScreen,
      textWidth: () => 40,
    })
    expect(narrow.besideTitle).toBe(false)
  })
})

describe('a session marquee on the board', () => {
  const paintOf = () => {
    const calls: { fills: string[]; strokes: number[][]; text: string[] } = {
      fills: [],
      strokes: [],
      text: [],
    }
    let dash: number[] = []
    const ctx = new Proxy(
      {
        set fillStyle(value: string) {
          calls.fills.push(value)
        },
        setLineDash: (next: number[]) => {
          dash = next
        },
        stroke: () => calls.strokes.push(dash),
        fillText: (text: string) => calls.text.push(text),
        measureText: () => ({ width: 30 }),
      } as Record<string | symbol, unknown>,
      {
        get: (target, key) => (key in target ? target[key] : () => {}),
        set: (target, key, value) => {
          target[key] = value
          return true
        },
      },
    ) as unknown as CanvasRenderingContext2D
    return { calls, paint: { ctx, dpr: 1, colors: boardColors(false) } as BoardPaint }
  }
  const preview = (crossing: boolean): PdfToolPreview => ({
    pageId: 'p',
    drafts: [],
    markers: [],
    guides: [],
    measurements: [],
    marquee: { pageId: 'p', from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, crossing },
  })
  const identity = [1, 0, 0, 1, 0, 0] as const

  it('paints a window and a crossing in the look of the shared overlay, with its label', () => {
    const window = paintOf()
    paintClipSketchPreview(window.paint, identity, preview(false), null)
    expect(window.calls.fills).toContain(MARQUEE_LOOK.window.fill)
    expect(window.calls.text).toEqual(['Window'])
    expect(window.calls.strokes).toEqual([[]])

    const crossing = paintOf()
    paintClipSketchPreview(crossing.paint, identity, preview(true), null)
    expect(crossing.calls.fills).toContain(MARQUEE_LOOK.crossing.fill)
    expect(crossing.calls.text).toEqual(['Crossing'])
    expect(crossing.calls.strokes).toEqual([[...MARQUEE_LOOK.dash]])
  })

  it('also paints it where the badges are HTML (a PDF tool on the board)', () => {
    const { calls, paint } = paintOf()
    paintClipSketchPreview(paint, identity, preview(false), null, { badges: false })
    expect(calls.text).toEqual(['Window'])
  })
})

describe("a modify tool's marks on the board (pdf-transform-glyphs.md, TG5)", () => {
  /** Every stroke and filled handle painted, with the context's state at that moment. */
  const paintOf = (dpr: number) => {
    const strokes: {
      color: string
      width: number
      dash: number[]
      alpha: number
      path: number[][]
    }[] = []
    let path: number[][] = []
    let dash: number[] = []
    const state: Record<string | symbol, unknown> = {
      setLineDash: (next: number[]) => {
        dash = next
      },
      beginPath: () => {
        path = []
      },
      moveTo: (x: number, y: number) => path.push([x, y]),
      lineTo: (x: number, y: number) => path.push([x, y]),
      arc: (x: number, y: number) => path.push([x, y]),
      stroke: () =>
        strokes.push({
          color: state.strokeStyle as string,
          width: state.lineWidth as number,
          dash,
          alpha: state.globalAlpha as number,
          path,
        }),
      measureText: () => ({ width: 30 }),
    }
    const ctx = new Proxy(state, {
      get: (target, key) => (key in target ? target[key] : () => {}),
      set: (target, key, value) => {
        target[key] = value
        return true
      },
    }) as unknown as CanvasRenderingContext2D
    return { strokes, paint: { ctx, dpr, colors: boardColors(false) } as BoardPaint }
  }
  const A = { x: 1, y: 1 }
  const B = { x: 3, y: 1 }
  const marks: PdfSketchModifyMarks = {
    markers: [A],
    lines: [[A, B]],
    solid: [[A, B]],
    picked: [{ start: A, end: B }],
    reference: [{ start: A, end: B }],
    result: [{ start: A, end: B }],
    hover: { start: A, end: B, modify: true },
    pageSize: { widthMm: 4, heightMm: 2 },
  }
  const preview: PdfToolPreview = {
    pageId: 'p',
    drafts: [],
    markers: [],
    guides: [],
    measurements: [],
    modifyMarks: marks,
  }
  /** Page mm to device px, 10 to the mm. */
  const toDevice = [10, 0, 0, 10, 0, 0] as const
  const blue = PDF_SKETCH_LOOK.selection
  const pink = PDF_SKETCH_LOOK.line

  it('paints every role in the paper colors the working chains are painted in', () => {
    const { strokes, paint } = paintOf(1)
    paintClipSketchPreview(paint, toDevice, preview, null, {
      badges: false,
      extendReference: true,
    })
    expect(strokes.map((stroke) => stroke.color)).toEqual([
      blue, // hover
      blue, // picked
      blue, // the reference's dashed line
      blue, // the reference
      blue, // result
      pink, // dashed helper
      pink, // solid helper
      blue, // base handle
    ])
    // The reference's dashed line runs to the page's edges and stops, through `toDevice`.
    expect(strokes[2].path).toEqual([
      [0, 10],
      [40, 10],
    ])
    expect(strokes[0].width).toBe(SKETCH_SESSION_STYLE.candidateWidthPx)
    expect(strokes[3].dash).toEqual([])
    expect(strokes[4].dash).toEqual([MODIFY_REFERENCE.dashPx, MODIFY_REFERENCE.gapPx])
    expect(strokes[5]).toMatchObject({
      dash: SKETCH_SESSION_STYLE.helperDashPx,
      alpha: SKETCH_SESSION_STYLE.helperOpacity,
    })
    expect(strokes[6].dash).toEqual([])
  })

  it('paints a fixed reference without its dashed line while the extension is off (ARX)', () => {
    const on = paintOf(1)
    paintClipSketchPreview(on.paint, toDevice, preview, null, {
      badges: false,
      extendReference: true,
    })
    const off = paintOf(1)
    paintClipSketchPreview(off.paint, toDevice, preview, null, {
      badges: false,
      extendReference: false,
    })
    // The extension (stroke 2 when on) is the only stroke that goes; the reference stays solid.
    expect(off.strokes).toEqual([...on.strokes.slice(0, 2), ...on.strokes.slice(3)])
  })

  it('keeps widths and dashes in CSS px whatever the zoom, scaled by the device only', () => {
    const { strokes, paint } = paintOf(2)
    paintClipSketchPreview(paint, [100, 0, 0, 100, 0, 0], preview, null, {
      badges: false,
      extendReference: true,
    })
    expect(strokes[0].width).toBe(SKETCH_SESSION_STYLE.candidateWidthPx * 2)
    expect(strokes[4].dash).toEqual([MODIFY_REFERENCE.dashPx * 2, MODIFY_REFERENCE.gapPx * 2])
  })

  it("paints a badge's dimension lines, and none without them", () => {
    const { strokes, paint } = paintOf(1)
    const line = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
    ]
    paintClipSketchPreview(
      paint,
      toDevice,
      {
        pageId: 'p',
        drafts: [],
        markers: [],
        guides: [],
        measurements: [
          { field: 'a', label: 'A', kind: 'length', value: 1, at: A, lines: [line] },
          { field: 'b', label: 'B', kind: 'length', value: 1, at: A },
        ],
      },
      null,
      { badges: false },
    )
    expect(strokes.map((stroke) => stroke.path)).toEqual([
      [
        [0, 0],
        [10, 0],
      ],
      [
        [10, 0],
        [10, 10],
      ],
    ])
    expect(strokes[0].color).toBe(LIGHT_SCENE.measurement)
  })
})
