/** The `pdf.face-map` job and its client. */
import { describe, expect, it } from 'vitest'
import { inProcessJobRunner } from '../../jobs'
import { buildFaceMap, faceAt } from '../drawing/face-map'
import { DrawnPage } from '../drawing/test-fixtures'
import { createFaceMapJob, type FaceMapPageData, faceMapRegionPage } from './face-map'
import { FaceMapClient, type FaceMapRequest } from './face-map-client'

/** Two rooms 0..100 and 100..200 with a 10 mm door between them, at 1:100. */
function page(): FaceMapPageData {
  const drawn = new DrawnPage()
    .line(
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      {},
      true,
    )
    .segment(100, 0, 100, 40)
    .segment(100, 50, 100, 100)
  return {
    runs: [],
    linework: drawn.linework(),
    titleBlockMm: null,
    views: [],
    scales: { views: [], sheet: 100 },
  }
}

const setup = () => {
  let calls = 0
  let pagesSent = 0
  let handler = createFaceMapJob()
  const runner = inProcessJobRunner({
    handlers: {
      'pdf.face-map': (input, context) => {
        calls++
        if (input.page) pagesSent++
        return handler(input, context)
      },
    },
  })
  const client = new FaceMapClient({ runner, maxCached: 3 })
  const data = page()
  const request = (gapRealMm: number | null): FaceMapRequest => ({
    pageKey: 'doc|p1',
    page: data,
    at: { x: 50, y: 50 },
    gapRealMm,
  })
  return {
    client,
    request,
    counts: () => ({ calls, pagesSent }),
    restartWorker: () => {
      handler = createFaceMapJob()
    },
  }
}

describe('the face map job', () => {
  it('reads the page with its gridlines left out of the edges (RM-1)', () => {
    // The wall between the rooms, given as a gridline: the rooms are one face.
    const data = page()
    const gridLines = [{ a: { x: 100, y: 0 }, b: { x: 100, y: 100 } }]
    const read = faceMapRegionPage({ ...data, gridLines })!
    const map = buildFaceMap({ read, at: null, gapRealMm: 500 })
    expect(faceAt(map, { x: 50, y: 50 })).toBe(faceAt(map, { x: 150, y: 50 }))
  })

  it('builds the map in the job, sends the page once and caches by key', async () => {
    const { client, request, counts } = setup()
    const first = await client.request(request(1500))
    expect(first && 'map' in first).toBe(true)
    const map = (first as { map: import('../drawing/face-map').FaceMap }).map
    expect(faceAt(map, { x: 50, y: 50 })).not.toBe(faceAt(map, { x: 150, y: 50 }))
    expect(map.key).toBe('doc|p1|v-1|g1500|b-|c0.25|n-')
    await client.request(request(1500))
    expect(counts()).toEqual({ calls: 1, pagesSent: 1 })
    expect(client.cached(request(1500))).toBe(map)
    await client.request(request(null))
    expect(counts()).toEqual({ calls: 2, pagesSent: 1 })
  })

  it('lets the latest request win', async () => {
    const { client, request } = setup()
    const a = client.request(request(500))
    const b = client.request(request(800))
    const c = client.request(request(1100))
    expect(await b).toBeNull()
    expect(await a).toBeNull()
    const last = await c
    expect(last && 'map' in last && last.map.gapMm).toBeCloseTo(11)
    // The superseded map that ran is cached all the same.
    expect(client.cached(request(500))).not.toBeNull()
    expect(client.cached(request(800))).toBeNull()
  })

  it('sends the page again when the worker no longer holds it', async () => {
    const { client, request, counts, restartWorker } = setup()
    await client.request(request(500))
    restartWorker()
    const again = await client.request(request(1000))
    expect(again && 'map' in again).toBe(true)
    expect(counts()).toEqual({ calls: 3, pagesSent: 2 })
  })

  it('says when a page has no linework', async () => {
    const { client } = setup()
    const result = await client.request({
      pageKey: 'doc|p2',
      page: { runs: [], linework: null, titleBlockMm: null, views: [] },
      at: null,
      gapRealMm: null,
    })
    expect(result && 'unreadable' in result).toBe(true)
  })

  it('maps only the boundaries without the drawing, on any page, within the extent (paint bucket)', async () => {
    const { client } = setup()
    // Without the drawing the wall between the rooms is no edge; a boundary square is.
    const square = [
      { a: { x: 120, y: 20 }, b: { x: 180, y: 20 } },
      { a: { x: 180, y: 20 }, b: { x: 180, y: 80 } },
      { a: { x: 180, y: 80 }, b: { x: 120, y: 80 } },
      { a: { x: 120, y: 80 }, b: { x: 120, y: 20 } },
    ]
    const extent = { minX: 0, minY: 0, maxX: 300, maxY: 300 }
    const ask = async (data: FaceMapPageData, pageKey: string) => {
      const result = await client.request({
        pageKey,
        page: data,
        at: { x: 50, y: 50 },
        gapRealMm: null,
        boundaries: square,
        drawing: false,
        extent,
      })
      return (result as { map: import('../drawing/face-map').FaceMap }).map
    }
    const map = await ask(page(), 'doc|p1')
    expect(map.key).toContain('|d0|x0,0,300,300')
    expect(map.window.maxX).toBe(300)
    expect(faceAt(map, { x: 50, y: 50 })).toBe(faceAt(map, { x: 105, y: 50 }))
    const inside = faceAt(map, { x: 150, y: 50 })
    expect(map.faces[inside].open).toBe(false)
    const blank = await ask({ runs: [], linework: null, titleBlockMm: null, views: [] }, 'doc|p3')
    expect(blank.faces[faceAt(blank, { x: 150, y: 50 })].open).toBe(false)
  })
})

describe('the set’s edge rules in the face map (SYM-4)', () => {
  it('reads the page with its ignored lines and layers: an ignored wall joins the rooms', () => {
    const job = createFaceMapJob()
    const ask = (pageKey: string, data: FaceMapPageData) => {
      const output = job(
        { pageKey, page: data, at: { x: 50, y: 50 }, gapRealMm: 1500, boundaries: [] },
        { signal: new AbortController().signal, progress: () => {} },
      ) as { map: import('../drawing/face-map').FaceMap }
      return output.map
    }
    const plain = ask('doc|p1', page())
    expect(faceAt(plain, { x: 50, y: 50 })).not.toBe(faceAt(plain, { x: 150, y: 50 }))
    // The wall between them (segments 4 and 5) ignored: one room.
    const ignored = ask('doc|p1|ignored', {
      ...page(),
      edges: { ignore: { segments: [4, 5], signatures: [] } },
    })
    expect(faceAt(ignored, { x: 50, y: 50 })).toBe(faceAt(ignored, { x: 150, y: 50 }))
  })
})
