/**
 * The fields clipboard: newest copy wins across tabs, a stored value that does not restore is
 * empty, and it stays apart from the markup clipboard.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfCopiedFields } from '../commands/copy-fields'
import { PDF_MARKUP_CLIPBOARD_KEY } from './clipboard'
import {
  type FieldsClipboardStorage,
  PDF_FIELDS_CLIPBOARD_KEY,
  readFieldsClipboard,
  resetFieldsClipboardMemory,
  subscribeFieldsClipboard,
  writeFieldsClipboard,
} from './fields-clipboard'

const sample = (place: string, projectId: string | null = 'project-1'): PdfCopiedFields => ({
  version: 1,
  source: { documentId: 'doc-1', projectId, markupIds: ['m1'], place },
  entries: [
    {
      fieldId: 'thickness',
      name: 'Thickness',
      kind: 'number',
      group: 'value',
      value: 300,
      text: '300',
    },
  ],
})

function fakeStorage(): FieldsClipboardStorage & { held: Map<string, string> } {
  const held = new Map<string, string>()
  return {
    held,
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  }
}

beforeEach(resetFieldsClipboardMemory)

describe('the fields clipboard', () => {
  it('reads back what was copied, with its project', () => {
    const storage = fakeStorage()
    writeFieldsClipboard(sample('Slab'), storage)
    expect(readFieldsClipboard(storage)).toEqual(sample('Slab'))
    expect(readFieldsClipboard(storage)?.source.projectId).toBe('project-1')
  })

  it('is empty before any copy', () => {
    expect(readFieldsClipboard(fakeStorage())).toBeNull()
  })

  it('takes the newest copy, including one made in another tab', () => {
    const storage = fakeStorage()
    writeFieldsClipboard(sample('First'), storage)
    writeFieldsClipboard(sample('Second'), storage)
    expect(readFieldsClipboard(storage)?.source.place).toBe('Second')
    storage.held.set(PDF_FIELDS_CLIPBOARD_KEY, JSON.stringify(sample('Other tab')))
    expect(readFieldsClipboard(storage)?.source.place).toBe('Other tab')
  })

  it('keeps one object until the stored text changes, as a store snapshot must', () => {
    const storage = fakeStorage()
    writeFieldsClipboard(sample('Slab'), storage)
    const first = readFieldsClipboard(storage)
    expect(readFieldsClipboard(storage)).toBe(first)
    writeFieldsClipboard(sample('Wall'), storage)
    expect(readFieldsClipboard(storage)).not.toBe(first)
  })

  it('falls back to memory on a stored value that does not restore', () => {
    const storage = fakeStorage()
    writeFieldsClipboard(sample('Slab'), storage)
    storage.held.set(PDF_FIELDS_CLIPBOARD_KEY, JSON.stringify({ ...sample('Later'), version: 2 }))
    expect(readFieldsClipboard(storage)?.source.place).toBe('Slab')
    storage.held.set(PDF_FIELDS_CLIPBOARD_KEY, '{not json')
    expect(readFieldsClipboard(storage)?.source.place).toBe('Slab')
  })

  it('does not let an older stored copy beat a newer one that could not be stored', () => {
    const storage = fakeStorage()
    writeFieldsClipboard(sample('Old'), storage)
    storage.setItem = () => {
      throw new Error('quota')
    }
    writeFieldsClipboard(sample('New'), storage)
    expect(readFieldsClipboard(storage)?.source.place).toBe('New')
  })

  it('works with no storage at all', () => {
    writeFieldsClipboard(sample('Slab'), null)
    expect(readFieldsClipboard(null)?.source.place).toBe('Slab')
  })

  it('tells subscribers of a copy until they leave', () => {
    const listener = vi.fn()
    const leave = subscribeFieldsClipboard(listener)
    writeFieldsClipboard(sample('Slab'), fakeStorage())
    expect(listener).toHaveBeenCalledTimes(1)
    leave()
    writeFieldsClipboard(sample('Wall'), fakeStorage())
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('never touches the markup clipboard (CA3)', () => {
    const storage = fakeStorage()
    storage.held.set(PDF_MARKUP_CLIPBOARD_KEY, 'markups')
    writeFieldsClipboard(sample('Slab'), storage)
    expect(storage.held.get(PDF_MARKUP_CLIPBOARD_KEY)).toBe('markups')
    expect(PDF_FIELDS_CLIPBOARD_KEY).not.toBe(PDF_MARKUP_CLIPBOARD_KEY)
  })
})
