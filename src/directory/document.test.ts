import { describe, expect, it } from 'vitest'
import {
  createDirectoryDocument,
  DIRECTORY_BASELINE_SCHEMA,
  DIRECTORY_CHAIN,
  DIRECTORY_SCHEMA_VERSION,
  DIRECTORY_STEPS,
  readDirectoryDocument,
} from './document'

describe('the company directory chain (schema-upgrades.md SU13)', () => {
  it('reads the current version and refuses older and newer ones unchanged', () => {
    expect(DIRECTORY_CHAIN.current).toBe(DIRECTORY_BASELINE_SCHEMA + DIRECTORY_STEPS.length)
    expect(DIRECTORY_CHAIN.current).toBe(DIRECTORY_SCHEMA_VERSION)
    const directory = createDirectoryDocument({ now: new Date('2026-12-02T00:00:00Z') })
    const read = readDirectoryDocument(directory)
    expect(read).toEqual({ status: 'read', document: directory })
    if (read.status === 'read') expect(read.document).not.toBe(directory)
    for (const directorySchemaVersion of [
      DIRECTORY_BASELINE_SCHEMA - 1,
      DIRECTORY_SCHEMA_VERSION + 1,
    ]) {
      const value = { ...directory, directorySchemaVersion }
      const before = structuredClone(value)
      expect(readDirectoryDocument(value)).toMatchObject({ status: 'refused' })
      expect(value).toEqual(before)
    }
  })
})
