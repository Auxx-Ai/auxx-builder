/**
 * The count's tooltip in Categories: the page's objects are counted when the pointer reaches the
 * count, not when a page is crossed. A static render is the count before any pointer.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PdfPageStore } from '../workspace/page-store'
import { objectsTitle, PageObjectsCount } from './categories-section'

const objects = { ids: ['a', 'b', 'c'], pages: ['p1', 'p1', 'p2'] }

describe('objectsTitle', () => {
  it('counts the page it is given, and follows a new one', () => {
    expect(objectsTitle(objects, 'have it', 'p1')).toBe('3 objects have it (2 on this page)')
    expect(objectsTitle(objects, 'have it', 'p2')).toBe('3 objects have it (1 on this page)')
    expect(objectsTitle(objects, 'have it', null)).toBe('3 objects have it (0 on this page)')
  })
  it('counts no page before the pointer comes', () => {
    expect(objectsTitle(objects, 'have it', undefined)).toBe('3 objects have it')
  })
})

describe('PageObjectsCount', () => {
  it('reads no page and follows none until the pointer comes', () => {
    const store = {
      getPage: vi.fn(() => 'p1'),
      getPresentation: vi.fn(),
      subscribe: vi.fn(() => () => {}),
      publish: vi.fn(),
    } as unknown as PdfPageStore
    const html = renderToStaticMarkup(
      createElement(PageObjectsCount, {
        pageStore: store,
        presentationId: 't',
        value: 3,
        objects,
        what: 'have it',
      }),
    )
    expect(html).toContain('title="3 objects have it"')
    expect(html).toContain('>3<')
    expect(store.getPage).not.toHaveBeenCalled()
    expect(store.subscribe).not.toHaveBeenCalled()
  })
})
