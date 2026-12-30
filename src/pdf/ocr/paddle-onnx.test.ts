import { describe, expect, it, vi } from 'vitest'
import {
  decodeCtc,
  type DetectedTextBox,
  extractDetBoxes,
  heldByNeighbor,
  mergeAdjacentDetBoxes,
  type OrtModuleLike,
  type OrtSessionLike,
  type OrtTensorLike,
  PaddleOnnxEngine,
  preprocessDet,
  preprocessRec,
} from './paddle-onnx'
import type { OcrTileImage } from './types'

function uniformTile(
  width: number,
  height: number,
  rgba: [number, number, number, number],
  boxMm = { minX: 0, minY: 0, maxX: 100, maxY: 100 },
): OcrTileImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgba[0]
    data[i * 4 + 1] = rgba[1]
    data[i * 4 + 2] = rgba[2]
    data[i * 4 + 3] = rgba[3]
  }
  return { data, width, height, boxMm, dpi: 300 }
}

describe('preprocessDet', () => {
  it('resizes to multiples of 32 and writes ImageNet-normalized NCHW floats', () => {
    const tile = uniformTile(50, 70, [255, 0, 128, 255])
    const det = preprocessDet(tile)
    expect(det.width % 32).toBe(0)
    expect(det.height % 32).toBe(0)
    expect(det.data.length).toBe(3 * det.width * det.height)

    const plane = det.width * det.height
    expect(det.data[0]).toBeCloseTo((1 - 0.485) / 0.229, 3)
    expect(det.data[plane]).toBeCloseTo((0 - 0.456) / 0.224, 3)
    expect(det.data[2 * plane]).toBeCloseTo((128 / 255 - 0.406) / 0.225, 3)
  })
})

describe('extractDetBoxes', () => {
  it('extracts connected components, ignores tiny noise, and maps pixels to Y-up page mm', () => {
    const mapW = 32
    const mapH = 32
    const probMap = new Float32Array(mapW * mapH)
    // Top blob: x in [4..15], y in [4..7]
    for (let y = 4; y <= 7; y++) {
      for (let x = 4; x <= 15; x++) probMap[y * mapW + x] = 0.9
    }
    // Bottom blob: x in [10..23], y in [22..25]
    for (let y = 22; y <= 25; y++) {
      for (let x = 10; x <= 23; x++) probMap[y * mapW + x] = 0.85
    }
    // Tiny 2-pixel noise -> filtered out.
    probMap[0] = 0.95
    probMap[1] = 0.95

    const tile = uniformTile(320, 320, [255, 255, 255, 255], {
      minX: 10,
      minY: 20,
      maxX: 110,
      maxY: 120,
    })
    const boxes = extractDetBoxes(probMap, mapW, mapH, tile, 0.3)
    expect(boxes).toHaveLength(2)
    // Reading order: top blob (smaller pixel Y -> larger page mm Y) comes first.
    expect(boxes[0]!.cropPx.y).toBeLessThan(boxes[1]!.cropPx.y)
    expect(boxes[0]!.boxMm.minY).toBeGreaterThan(boxes[1]!.boxMm.maxY)
    expect(boxes[0]!.boxMm.minX).toBeGreaterThanOrEqual(tile.boxMm.minX)
    expect(boxes[0]!.boxMm.maxX).toBeLessThanOrEqual(tile.boxMm.maxX)
    expect(boxes[0]!.score).toBeCloseTo(0.9, 2)
  })
})

describe('mergeAdjacentDetBoxes', () => {
  const tile = uniformTile(400, 400, [255, 255, 255, 255], {
    minX: 0,
    minY: 0,
    maxX: 200,
    maxY: 200,
  })

  const makeBox = (x: number, y: number, w: number, h: number, score = 0.9): DetectedTextBox => ({
    cropPx: { x, y, w, h },
    boxMm: {
      minX: (x / tile.width) * 200,
      maxX: ((x + w) / tile.width) * 200,
      maxY: 200 - (y / tile.height) * 200,
      minY: 200 - ((y + h) / tile.height) * 200,
    },
    score,
  })

  it('merges collinear split vertical tokens, merges split horizontal tokens, and keeps stacked horizontal lines separate', () => {
    // Split vertical sheet number ("sw-" + "08") in the same column with a small vertical gap.
    const verticalMerged = mergeAdjacentDetBoxes(
      [makeBox(300, 100, 22, 50, 0.9), makeBox(301, 156, 20, 32, 0.8)],
      tile,
    )
    expect(verticalMerged).toHaveLength(1)
    expect(verticalMerged[0]!.cropPx).toEqual({ x: 300, y: 100, w: 22, h: 88 })
    expect(verticalMerged[0]!.boxMm).toEqual({ minX: 150, maxX: 161, minY: 106, maxY: 150 })
    expect(verticalMerged[0]!.score).toBeGreaterThan(0.85)

    // Split horizontal words ("SHEAR" + "WALLS") on the same row with a small horizontal gap.
    const horizontalMerged = mergeAdjacentDetBoxes(
      [makeBox(20, 40, 80, 20, 0.92), makeBox(108, 41, 76, 20, 0.88)],
      tile,
    )
    expect(horizontalMerged).toHaveLength(1)
    expect(horizontalMerged[0]!.cropPx).toEqual({ x: 20, y: 40, w: 164, h: 21 })

    // Two clearly horizontal lines stacked vertically must NOT merge.
    const stackedLines = mergeAdjacentDetBoxes(
      [makeBox(20, 40, 120, 20, 0.9), makeBox(20, 64, 110, 20, 0.9)],
      tile,
    )
    expect(stackedLines).toHaveLength(2)
  })
})

describe('preprocessRec', () => {
  it('crops a region to a 48px-tall [-1, 1]-normalized NCHW tensor', () => {
    const tile = uniformTile(200, 100, [0, 255, 128, 255])
    const rec = preprocessRec(tile, { x: 20, y: 10, w: 80, h: 20 })
    expect(rec.height).toBe(48)
    expect(rec.textWidth).toBe(192)
    const plane = rec.width * rec.height
    expect(rec.data.length).toBe(3 * plane)
    // A line shorter than the recognizer's own width is filled up, not stretched.
    expect(rec.width).toBeGreaterThan(rec.textWidth)
    expect(rec.data[rec.width - 1]).toBe(0)
    expect(rec.data[0]).toBeCloseTo(-1, 3)
    expect(rec.data[plane]).toBeCloseTo(1, 3)
    expect(rec.data[2 * plane]).toBeCloseTo((128 / 255 - 0.5) / 0.5, 2)
  })

  it('rotates vertical crops 90° CW into upright horizontal strips', () => {
    const tile = uniformTile(100, 200, [255, 255, 255, 255])
    const rec = preprocessRec(tile, { x: 10, y: 20, w: 20, h: 80 }, { rotate: 90 })
    expect(rec.height).toBe(48)
    expect(rec.textWidth).toBe(192)
    expect(rec.data.length).toBe(3 * rec.width * rec.height)
  })
})

describe('decodeCtc', () => {
  const charset = ['A', '1', '0', '-']
  const vocab = charset.length + 1 // index 0 is CTC blank

  it('collapses repeats, skips blanks, and computes confidence for raw logits', () => {
    // Sequence: A, A, blank, -, 1, 0, 0, 1 -> "A-101"
    const indices = [1, 1, 0, 4, 2, 3, 3, 2]
    const logits = new Float32Array(indices.length * vocab).fill(-5)
    for (let t = 0; t < indices.length; t++) {
      logits[t * vocab + indices[t]!] = 5
    }
    const decoded = decodeCtc(logits, indices.length, vocab, charset)
    expect(decoded.text).toBe('A-101')
    expect(decoded.confidence).toBeGreaterThan(0.99)
    expect(decoded.positions).toHaveLength(decoded.text.length)
    expect(decoded.positions).toEqual([...decoded.positions].sort((a, b) => a - b))
  })

  it('handles pre-softmax probability rows and all-blank sequences', () => {
    // Two steps: A (0.8), 1 (0.6)
    const probs = new Float32Array([0.05, 0.8, 0.05, 0.05, 0.05, 0.1, 0.1, 0.6, 0.1, 0.1])
    const decoded = decodeCtc(probs, 2, vocab, charset)
    expect(decoded.text).toBe('A1')
    expect(decoded.confidence).toBeCloseTo(0.7, 3)

    const blanks = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0])
    expect(decodeCtc(blanks, 2, vocab, charset)).toMatchObject({ text: '', confidence: 0 })
  })
})

describe('heldByNeighbor', () => {
  const width = 1000
  const overlap = 200
  const tile = (overlapPx: OcrTileImage['overlapPx']): OcrTileImage => ({
    data: new Uint8ClampedArray(0),
    width,
    height: width,
    boxMm: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    dpi: 300,
    overlapPx,
  })

  it('leaves every text to at least one of two neighbors, also when they find it apart', () => {
    const first = { across: tile({ right: overlap }), down: tile({ bottom: overlap }) }
    const second = { across: tile({ left: overlap }), down: tile({ top: overlap }) }
    for (const w of [20, 60, 150, 400]) {
      for (let at = 600; at < 1200; at += 3) {
        for (const drift of [-4, 0, 4]) {
          // The text as each tile finds it, clipped to that tile.
          const from = Math.min(at, width)
          const seen = { x: from, y: 500, w: Math.min(at + w, width) - from, h: 30 }
          const start = Math.max(0, at - (width - overlap) + drift)
          const end = at + w - (width - overlap) + drift
          const again = { x: start, y: 500, w: end - start, h: 30 }
          const turned = (crop: typeof seen) => ({ x: crop.y, y: crop.x, w: crop.h, h: crop.w })
          const inFirst = seen.w > 0
          const inSecond = end > 0
          const label = `${w} at ${at}, drift ${drift}`
          const read = (a: OcrTileImage, b: OcrTileImage, turn: boolean) =>
            (inFirst && !heldByNeighbor(a, turn ? turned(seen) : seen)) ||
            (inSecond && !heldByNeighbor(b, turn ? turned(again) : again))
          expect(read(first.across, second.across, false), label).toBe(true)
          expect(read(first.down, second.down, true), label).toBe(true)
        }
      }
    }
  })

  it('keeps text at the edge of the page, where no neighbor shares it', () => {
    const edge = tile({ left: overlap })
    expect(heldByNeighbor(edge, { x: 980, y: 500, w: 20, h: 20 })).toBe(false)
    expect(heldByNeighbor(edge, { x: 0, y: 500, w: 60, h: 20 })).toBe(true)
  })
})

describe('PaddleOnnxEngine', () => {
  it('falls back from WebGPU to WASM and recognizes detected text boxes', async () => {
    const charset = ['S', '-', '1', '0']
    const vocab = charset.length + 1
    const providersTried: string[][] = []

    const detSession: OrtSessionLike = {
      inputNames: ['x'],
      outputNames: ['out'],
      async run(feeds) {
        const input = feeds.x!
        const mapH = input.dims[2]!
        const mapW = input.dims[3]!
        const prob = new Float32Array(mapW * mapH)
        for (let y = 8; y <= 14; y++) {
          for (let x = 4; x <= 24; x++) prob[y * mapW + x] = 0.92
        }
        return { out: { data: prob, dims: [1, 1, mapH, mapW] } }
      },
      release: vi.fn(),
    }

    const recSession: OrtSessionLike = {
      inputNames: ['x'],
      outputNames: ['out'],
      async run() {
        // Decodes "S-101"
        const seq = [1, 2, 3, 4, 0, 3]
        const logits = new Float32Array(seq.length * vocab).fill(-4)
        for (let t = 0; t < seq.length; t++) logits[t * vocab + seq[t]!] = 6
        return { out: { data: logits, dims: [1, seq.length, vocab] } }
      },
      release: vi.fn(),
    }

    let createdCount = 0
    const mockOrt: OrtModuleLike = {
      Tensor: class MockTensor implements OrtTensorLike {
        constructor(
          _type: 'float32',
          readonly data: Float32Array,
          readonly dims: readonly number[],
        ) {}
      },
      InferenceSession: {
        async create(_bytes, options) {
          const eps = [...(options?.executionProviders ?? [])]
          providersTried.push(eps)
          if (eps.includes('webgpu')) throw new Error('WebGPU unavailable')
          return createdCount++ === 0 ? detSession : recSession
        },
      },
    }

    vi.stubGlobal('navigator', { gpu: {} })

    const engine = new PaddleOnnxEngine({
      ort: mockOrt,
      loadModelBytes: async () => new Uint8Array([1, 2, 3]),
      loadCharset: async () => charset,
    })

    const tile = uniformTile(64, 32, [255, 255, 255, 255], {
      minX: 0,
      minY: 0,
      maxX: 200,
      maxY: 100,
    })
    const runs = await engine.recognizeTile(tile)

    expect(engine.activeProvider).toBe('wasm')
    expect(providersTried.some((eps) => eps.includes('webgpu'))).toBe(true)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.text).toBe('S-101')
    expect(runs[0]!.source).toBe('ocr')
    expect(runs[0]!.confidence).toBeGreaterThan(0.95)
    expect(runs[0]!.boxMm.minX).toBeGreaterThanOrEqual(0)
    expect(runs[0]!.boxMm.maxX).toBeLessThanOrEqual(200)

    engine.dispose()
    expect(detSession.release).toHaveBeenCalledTimes(1)
    expect(recSession.release).toHaveBeenCalledTimes(1)
  })
})
