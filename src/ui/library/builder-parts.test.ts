import { describe, expect, it } from 'vitest'
import { availablePlace, librarySidebar } from '../library-places'
import {
  libraryBuilderNow,
  loadLibraryBuilder,
  registerLibraryBuilder,
  type UseLibraryBuilder,
  useNoLibraryBuilder,
} from './builder-parts'

describe("the library's builder part", () => {
  it('is ready at once with nothing registered', () => {
    registerLibraryBuilder(null)
    expect(libraryBuilderNow()).toBe(useNoLibraryBuilder)
  })

  it('loads once, and tries again after a failure without passing for no builder', async () => {
    const useBuilder: UseLibraryBuilder = () => null
    let calls = 0
    registerLibraryBuilder(() =>
      calls++ ? Promise.resolve(useBuilder) : Promise.reject(new Error('offline')),
    )
    expect(libraryBuilderNow()).toBeNull()
    expect(await loadLibraryBuilder()).not.toBe(useNoLibraryBuilder)
    expect(libraryBuilderNow()).toBeNull()
    expect(await loadLibraryBuilder()).toBe(useBuilder)
    await loadLibraryBuilder()
    expect(calls).toBe(2)
    expect(libraryBuilderNow()).toBe(useBuilder)
    registerLibraryBuilder(null)
  })

  it('leaves the design places out of the library without a builder', () => {
    const sidebar = (designs: boolean) =>
      librarySidebar({
        lists: { designs, pdfs: true, sets: true, templates: true },
        cloud: false,
        organizations: [],
        localLabel: '',
      })
    const places = sidebar(false).map((entry) => entry.place)
    for (const place of ['designs', 'design-families', 'design-templates'] as const) {
      expect(places, place).not.toContain(place)
      expect(
        sidebar(true).map((entry) => entry.place),
        place,
      ).toContain(place)
    }
    for (const place of ['sets', 'unfiled', 'pdfs', 'templates', 'trash'] as const)
      expect(places, place).toContain(place)
    expect(availablePlace('designs', sidebar(false), 'designs', 'pdfs')).toBe('pdfs')
  })
})
