/**
 * `FCP-1` on a project: the project window is rebuilt per revision, so the Categories scan's answers
 * kept per object (`category-panel-scan.ts`) must carry over from window to window and stay equal to
 * a fresh answer. A thawed copy of the window is the fresh one: nothing is kept for it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { objectFieldNames } from '../takeoff/category-panel'
import { fileSheetQuery } from './file-query'
import { projectFixture, SHEETS } from './project-test-fixtures'
import type { PdfDocument } from '../model/document'

vi.mock('../takeoff/category-panel', async (original) => {
  const actual = await original<typeof import('../takeoff/category-panel')>()
  return { ...actual, objectFieldNames: vi.fn(actual.objectFieldNames) }
})
const reads = vi.mocked(objectFieldNames)

beforeEach(() => {
  reads.mockClear()
})

async function opened(load: boolean) {
  const fixture = await projectFixture()
  const store = fixture.open()
  await store.ready
  if (load) await store.load([SHEETS.a, SHEETS.s, SHEETS.m])
  return store
}

const FIELD = 'phases'

const expectFresh = (store: Awaited<ReturnType<typeof opened>>, step: string) => {
  const window = store.query.window as PdfDocument
  const fresh = fileSheetQuery(structuredClone(window))
  const plain = (uses: ReturnType<typeof fresh.fieldUse>) =>
    uses.map((use) => [use.name, use.edgeLengthMm, use.objects.map((o) => [o.id, o.pageId])])
  expect(plain(store.query.fieldUse(FIELD)), step).toEqual(plain(fresh.fieldUse(FIELD)))
}

describe('the project window', () => {
  it('freezes what a kept answer is keyed on', async () => {
    const store = await opened(true)
    const { records } = store.query.window as PdfDocument
    const open = Object.entries(records)
      .filter(([, list]) => typeof list === 'object' && list !== null && !Object.isFrozen(list))
      .map(([name]) => name)
    expect(open).toEqual([])
  })

  it.each([
    ['loaded', true],
    ['from the index', false],
  ])('a second query of the same records reads nothing again (%s)', async (_, load) => {
    const store = await opened(load)
    store.query.fieldUse(FIELD)
    const first = reads.mock.calls.length
    expect(first).toBeGreaterThan(0)
    const window = store.query.window as PdfDocument
    const next = { ...window, records: { ...window.records } }
    reads.mockClear()
    fileSheetQuery(next).fieldUse(FIELD)
    expect(reads.mock.calls.length).toBe(0)
  })

  it('one object edited on a sheet reads that object again, and answers as fresh', async () => {
    const store = await opened(true)
    expectFresh(store, 'at the start')
    const before = store.query.window as PdfDocument
    const target = before.records.markups.find((markup) => markup.kind === 'measure-area')!
    reads.mockClear()
    const result = store.run((document) => {
      const markup = document.records.markups.find((each) => each.id === target.id) as {
        geometry: { loops: { x: number }[][] }
      }
      markup.geometry.loops[0][0].x -= 1
    })
    expect(JSON.stringify(result).slice(0, 300)).toContain('"committed"')
    expect(store.query.window).not.toBe(before)
    store.query.fieldUse(FIELD)
    expect(new Set(reads.mock.calls.map(([, markup]) => markup.id))).toEqual(new Set([target.id]))
    expectFresh(store, 'after the edit')
    store.undo()
    expectFresh(store, 'after undo')
  })

  it.each([1, 2, 3])(
    'over random edits, each answer equals a fresh one (seed %i)',
    async (seed) => {
      const store = await opened(true)
      let state = seed
      const random = (below: number) => {
        state = (Math.imul(state, 48271) + 11) & 0x7fffffff
        return state % below
      }
      type Moved = { id: string; kind: string; geometry: { loops?: { x: number }[][] } }
      for (let step = 0; step < 30; step++) {
        const name = ['object', 'zone', 'undo', 'redo'][random(4)]
        if (name === 'undo') store.undo()
        else if (name === 'redo') store.redo()
        else {
          const kind = name === 'zone' ? 'zone' : 'measure-area'
          store.run((document) => {
            const held = (document.records.markups as unknown as Moved[]).filter(
              (markup) => markup.kind === kind,
            )
            const markup = held[random(held.length)]
            if (markup?.geometry.loops) markup.geometry.loops[0][0].x += random(30) - 15
          })
        }
        expectFresh(store, `step ${step}, ${name}`)
      }
    },
  )
})
