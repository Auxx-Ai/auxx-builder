import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canShowSheetBeside,
  findSheetPage,
  hasSheetPageRenderer,
  NO_DESIGN_FOR_BESIDE,
  onSheetBeside,
  registerSheetPageRenderer,
  resolveSheetBeside,
  sheetPageRenderer,
  showSheetBeside,
  type SheetPageInfo,
  type SheetPageRenderer,
} from './sheet-beside'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const page = (number: number, label = String(number)): SheetPageInfo => ({
  id: `page-${number}`,
  number,
  label,
  widthMm: 914,
  heightMm: 610,
})

describe('sheet pages beside the design (IL-8 step 3)', () => {
  it('finds a page by number, digits, label or id', () => {
    const pages = [page(1, 'A0.01'), page(2, 'A2.20'), page(3)]
    expect(findSheetPage(pages, 2)?.id).toBe('page-2')
    expect(findSheetPage(pages, '3')?.id).toBe('page-3')
    expect(findSheetPage(pages, ' a2.20 ')?.id).toBe('page-2')
    expect(findSheetPage(pages, 'page-1')?.id).toBe('page-1')
    expect(findSheetPage(pages, 4)).toBeNull()
    expect(findSheetPage(pages, 'S2.09')).toBeNull()
  })

  it('loads the lent renderer once, on first use, and forgets it when unregistered', async () => {
    const renderer: SheetPageRenderer = {
      document: async (documentId) => ({ documentId, name: 'Plans', pages: [page(1)] }),
      render: async () => new Blob(),
    }
    const load = vi.fn(async () => renderer)
    expect(sheetPageRenderer()).toBeNull()
    const unregister = registerSheetPageRenderer(load)
    cleanups.push(unregister)
    expect(hasSheetPageRenderer()).toBe(true)
    expect(load).not.toHaveBeenCalled()
    expect(await sheetPageRenderer()).toBe(renderer)
    expect(await sheetPageRenderer()).toBe(renderer)
    expect(load).toHaveBeenCalledOnce()
    unregister()
    expect(hasSheetPageRenderer()).toBe(false)
    expect(sheetPageRenderer()).toBeNull()
  })

  it('loads again after a failed load', async () => {
    let fail = true
    const renderer = { document: vi.fn(), render: vi.fn() } as unknown as SheetPageRenderer
    cleanups.push(
      registerSheetPageRenderer(async () => {
        if (fail) throw new Error('chunk failed')
        return renderer
      }),
    )
    await expect(sheetPageRenderer()).rejects.toThrow('chunk failed')
    fail = false
    expect(await sheetPageRenderer()).toBe(renderer)
  })

  it('refuses a beside request with no design open and hands it to the design app otherwise', async () => {
    expect(canShowSheetBeside()).toBe(false)
    expect(await showSheetBeside({ documentId: 'p1' })).toBe(NO_DESIGN_FOR_BESIDE)
    const handler = vi.fn(async () => null)
    const off = onSheetBeside(handler)
    cleanups.push(off)
    expect(canShowSheetBeside()).toBe(true)
    expect(await showSheetBeside({ documentId: 'p1', page: 'A2.20' })).toBeNull()
    expect(handler).toHaveBeenCalledWith({ documentId: 'p1', page: 'A2.20' })
    // An older registration's cleanup leaves a newer handler alone.
    const newer = vi.fn(async () => 'refused')
    cleanups.push(onSheetBeside(newer))
    off()
    expect(await showSheetBeside({ documentId: 'p1' })).toBe('refused')
  })
})

describe('resolveSheetBeside (PS-11)', () => {
  const docs: Record<string, { name: string; pages: SheetPageInfo[] }> = {
    old: { name: 'Old', pages: [page(1, 'A-101'), page(2, 'A-102')] },
    new: { name: 'New', pages: [page(1, 'A-101')] },
  }
  const renderer = (follow?: SheetPageRenderer['follow']): SheetPageRenderer => ({
    document: async (id) => (docs[id] ? { documentId: id, ...docs[id] } : { refusal: 'gone' }),
    render: async () => new Blob(),
    ...(follow ? { follow } : {}),
  })

  it('follows a register sheet to its current revision in another file', async () => {
    const follow = vi.fn(async () => ({ sheetId: 's1', documentId: 'new', pageId: 'page-1' }))
    expect(
      await resolveSheetBeside(renderer(follow), {
        sheetId: 's1',
        documentId: 'old',
        page: 'A-101',
      }),
    ).toEqual({ documentId: 'new', pageId: 'page-1', name: 'New' })
    expect(follow).toHaveBeenCalledWith({ sheetId: 's1', documentId: 'old', pageId: 'page-1' })
  })

  it('keeps the page asked without follow, without a page, or when follow fails', async () => {
    expect(await resolveSheetBeside(renderer(), { documentId: 'old', page: 2 })).toEqual({
      documentId: 'old',
      pageId: 'page-2',
      name: 'Old',
    })
    const follow = vi.fn(async () => Promise.reject(new Error('x')))
    expect(await resolveSheetBeside(renderer(follow), { documentId: 'old' })).toEqual({
      documentId: 'old',
      name: 'Old',
    })
    expect(follow).not.toHaveBeenCalled()
    expect(await resolveSheetBeside(renderer(follow), { documentId: 'old', page: 1 })).toEqual({
      documentId: 'old',
      pageId: 'page-1',
      name: 'Old',
    })
    expect(await resolveSheetBeside(renderer(), { documentId: 'old', page: 9 })).toEqual({
      refusal: 'There is no page "9" in "Old" (pages 1 to 2).',
    })
  })
})
