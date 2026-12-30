import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { sha256OfBytes } from './auxx-archive-zip'
import {
  AUXX_FORMAT_VERSION,
  readAuxxKind,
  readProjectAuxx,
  readProjectAuxxContent,
  writeProjectAuxx,
} from './auxx-format'
import { createProjectDocument, type ProjectDocument } from './project-document'
import type { SheetRecords } from './project-sheet-storage'

const project = (): ProjectDocument => ({
  ...createProjectDocument({ name: 'Tower', members: [] }),
  issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-10-01', documentIds: [] }],
  sheets: [
    {
      id: 's-a',
      number: 'A-101',
      revisions: [{ documentId: 'd1', pageId: 'p1', sha256: 'a'.repeat(64), issueId: 'issue-1' }],
    },
    {
      id: 's-b',
      number: 'A-102',
      revisions: [{ documentId: 'd1', pageId: 'p2', sha256: 'b'.repeat(64), issueId: 'issue-1' }],
    },
  ],
  setupRevision: 2,
})
const records = (sheetId: string, markups = 1): SheetRecords => ({
  sheetRecordsVersion: 1,
  sheetId,
  revision: `rev-${sheetId}`,
  pdfSchemaVersion: 42,
  setupRevision: 2,
  markups: Array.from({ length: markups }, (_, n) => ({ id: `${sheetId}-m${n}`, pageId: 'p1' })),
  groups: [],
  calibrations: [],
  modifiedAt: '2026-10-22T12:00:00.000Z',
})
const entries = (file: Uint8Array) => unzipSync(file)

describe('.auxx format 10: a project with its sheet records', () => {
  it('writes records.jsonl in register order, sheet files only named by SHA-256', async () => {
    const document = project()
    const file = await writeProjectAuxx(document, [], [records('s-b', 2), records('s-a')])
    const zip = entries(file)
    expect(Object.keys(zip).sort()).toEqual(['manifest.json', 'project.json', 'records.jsonl'])
    expect(JSON.parse(strFromU8(zip['manifest.json']))).toMatchObject({
      formatVersion: 10,
      kind: 'project',
      assets: [],
    })
    expect(AUXX_FORMAT_VERSION).toBe(11)
    const lines = strFromU8(zip['records.jsonl']).trimEnd().split('\n')
    expect(lines.map((line) => JSON.parse(line).sheetId)).toEqual(['s-a', 's-b'])
    expect(await readAuxxKind(file)).toBe('project')
    const read = await readProjectAuxxContent(file)
    expect(read.document).toEqual(document)
    expect(read.records).toEqual([records('s-a'), records('s-b', 2)])
    expect(await readProjectAuxx(file)).toEqual(document)
  })

  it('carries the images its sheet records name, and lists one it lacks as missing', async () => {
    const document = project()
    const bytes = new Uint8Array([1, 2, 3])
    const image = { id: await sha256OfBytes(bytes), mime: 'image/png', bytes }
    const stamped: SheetRecords = {
      ...records('s-a'),
      markups: [{ id: 'img', pageId: 'p1', geometry: { assetId: image.id } }],
    }
    const file = await writeProjectAuxx(document, [image], [stamped, records('s-b')])
    expect(Object.keys(entries(file))).toContain(`assets/${image.id}.png`)
    const read = await readProjectAuxxContent(file)
    expect(read.assets).toEqual([image])
    expect(read.missing).toEqual([])
    const lacking = await readProjectAuxxContent(
      await writeProjectAuxx(document, [], [stamped, records('s-b')]),
    )
    expect(lacking.assets).toEqual([])
    expect(lacking.missing).toEqual([image.id])
  })

  it('writes a project without records as format 8, read with no records', async () => {
    const file = await writeProjectAuxx(project())
    expect(JSON.parse(strFromU8(entries(file)['manifest.json'])).formatVersion).toBe(8)
    expect((await readProjectAuxxContent(file)).records).toBeUndefined()
  })

  it('refuses to write records of no register sheet, twice, or with a bad envelope', async () => {
    for (const bad of [
      [records('s-x')],
      [records('s-a'), records('s-a')],
      [{ ...records('s-a'), markups: 'x' } as unknown as SheetRecords],
    ])
      await expect(writeProjectAuxx(project(), [], bad)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuses a whole file whose records do not match its project', async () => {
    const good = entries(await writeProjectAuxx(project(), [], [records('s-a')]))
    for (const text of [
      `${JSON.stringify(records('s-x'))}\n`,
      `${JSON.stringify(records('s-a'))}\n${JSON.stringify(records('s-a'))}\n`,
      '{not json\n',
      `${JSON.stringify({ ...records('s-a'), sheetRecordsVersion: 2 })}\n`,
    ]) {
      const file = zipSync({ ...good, 'records.jsonl': strToU8(text) })
      await expect(readProjectAuxxContent(file)).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('reads no records from a format 8 file, and a newer format is refused', async () => {
    const good = entries(await writeProjectAuxx(project(), [], [records('s-a')]))
    const manifest = JSON.parse(strFromU8(good['manifest.json']))
    const eight = zipSync({
      ...good,
      'manifest.json': strToU8(JSON.stringify({ ...manifest, formatVersion: 8 })),
    })
    expect((await readProjectAuxxContent(eight)).records).toBeUndefined()
    const twelve = zipSync({
      ...good,
      'manifest.json': strToU8(JSON.stringify({ ...manifest, formatVersion: 12 })),
    })
    await expect(readProjectAuxxContent(twelve)).rejects.toMatchObject({ code: 'unsupported' })
  })
})
