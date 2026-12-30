import { expect, it } from 'vitest'
import type { LibraryEntry } from '../persistence/library-entry'
import { openingPlace } from './library-opening'

it('opens the library on what has content: projects, else recents, else the newest kind', () => {
  const entry = (id: string, kind: LibraryEntry['kind'], more: Partial<LibraryEntry> = {}) =>
    ({ id, kind, name: id, trashed: false, modifiedAt: null, ...more }) as LibraryEntry
  const design = entry('d', 'design', { modifiedAt: '2026-01-02' })
  const pdf = entry('p', 'pdf', { modifiedAt: '2026-01-03' })
  const project = entry('s', 'project')
  expect(openingPlace('sets', [design, project], ['d'])).toBe('sets')
  // A project in Trash or archived is not in the list that would open.
  for (const gone of [{ trashed: true }, { archived: true as const }])
    expect(openingPlace('sets', [design, { ...project, ...gone }], ['d'])).toBe('recents')
  expect(openingPlace('sets', [design, pdf], ['forgotten'])).toBe('pdfs')
  expect(openingPlace('sets', [], [])).toBe('sets')
  expect(openingPlace('pdfs', [design], ['d'])).toBe('pdfs')
})
