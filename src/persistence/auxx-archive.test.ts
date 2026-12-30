import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  projectArchiveContent,
  projectArchiveParts,
  readProjectArchive,
  restoreProjectArchive,
  writeProjectArchive,
} from './auxx-archive'
import {
  AUXX_NEWER_MESSAGE,
  chunksOf,
  crc32,
  readProjectArchiveParts,
  sha256OfBytes,
  writeProjectArchiveParts,
  ZipStreamWriter,
} from './auxx-archive-zip'
import { AUXX_FORMAT_VERSION, readProjectAuxxContent } from './auxx-format'
import { createProjectDocument, type ProjectDocument } from './project-document'
import {
  type ProjectSheetStorage,
  readProjectSheetRecords,
  type SheetRecords,
  type SheetRecordsBatch,
} from './project-sheet-storage'

const encoder = new TextEncoder()

/** A small "PDF" whose bytes differ per sheet. */
const sheetPdf = (n: number) => {
  const body = encoder.encode(
    `%PDF-1.7\n% sheet ${n}\n${'x'.repeat(200 + ((n * 37) % 900))}\n%%EOF`,
  )
  return body
}

async function fixture(count = 12) {
  const files = new Map<string, Uint8Array>()
  const sheets: NonNullable<ProjectDocument['sheets']> = []
  for (let n = 0; n < count; n++) {
    const bytes = sheetPdf(n)
    const sha = await sha256OfBytes(bytes)
    files.set(sha, bytes)
    sheets.push({
      id: `s-${n}`,
      number: `A-${100 + n}`,
      revisions: [
        { documentId: `sf-${sha}`, pageId: `sf-${sha}-p0`, sha256: sha, issueId: 'issue-1' },
      ],
    })
  }
  const image = new Uint8Array([1, 2, 3, 4, 5])
  const imageId = await sha256OfBytes(image)
  const document: ProjectDocument = {
    ...createProjectDocument({ name: 'Tower', members: [] }),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-10-01', documentIds: [] }],
    sheets,
    setupRevision: 1,
  }
  document.files = [
    { id: 'f1', name: 'logo.png', assetId: imageId, addedAt: '2026-10-22T12:00:00.000Z' },
  ] as ProjectDocument['files']
  const records: SheetRecords[] = [2, 0, 1].map((n) => ({
    sheetRecordsVersion: 1,
    sheetId: `s-${n}`,
    revision: `rev-${n}`,
    pdfSchemaVersion: 42,
    setupRevision: 1,
    markups: [{ id: `m-${n}`, pageId: 'p' }],
    groups: [],
    calibrations: [],
    modifiedAt: '2026-10-22T12:00:00.000Z',
  }))
  return { document, files, records, asset: { id: imageId, mime: 'image/png', bytes: image } }
}

/** The archive's bytes as one array, and the sink chunks it came in. */
async function written(
  write: (sink: (chunk: Uint8Array) => Promise<void>) => Promise<unknown>,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  await write(async (chunk) => {
    parts.push(chunk.slice())
  })
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const collect = () => {
  const put = new Map<string, Uint8Array>()
  return {
    put,
    target: {
      putSheetFile: async (sha: string, file: Blob) =>
        void put.set(sha, new Uint8Array(await file.arrayBuffer())),
    },
  }
}

/** The bytes of a stored entry `name` in a zip we wrote (local header after local header). */
const entryAt = (zip: Uint8Array, name: string) => {
  const at = Buffer.from(zip).indexOf(Buffer.from(name))
  return at
}

/** A tiny `ProjectSheetStorage` for records (the PDF app's memory storage is not importable here). */
function fakeStorage(): ProjectSheetStorage & { files: Map<string, Blob> } {
  const records = new Map<string, SheetRecords>()
  const files = new Map<string, Blob>()
  let next = 0
  return {
    files,
    ready: Promise.resolve(),
    available: 'session',
    putSheetFile: async (projectId, sha, file) => void files.set(`${projectId}/${sha}`, file),
    getSheetFile: async (projectId, sha) => files.get(`${projectId}/${sha}`) ?? null,
    missingSheetFiles: async (projectId, shas) =>
      shas.filter((sha) => !files.has(`${projectId}/${sha}`)),
    releaseSheetFiles: async () => [],
    getRecords: async (projectId, ids) =>
      new Map(
        ids.flatMap((id) => {
          const value = records.get(`${projectId}/${id}`)
          return value ? [[id, value] as const] : []
        }),
      ),
    sheetIds: async () => [],
    saveRecords: async (projectId, batch: SheetRecordsBatch) =>
      batch.writes.map((write) => {
        const key = `${projectId}/${write.sheetId}`
        const stored = records.get(key)?.revision ?? null
        if (stored !== write.baseRevision)
          return { sheetId: write.sheetId, status: 'conflict' as const, revision: stored }
        const revision = `r${next++}`
        records.set(key, {
          sheetRecordsVersion: 1,
          sheetId: write.sheetId,
          revision,
          modifiedAt: '2026-10-22T13:00:00.000Z',
          ...write.records,
        })
        return { sheetId: write.sheetId, status: 'saved' as const, revision }
      }),
    summaries: async () => [],
    projectIds: async () => [],
    deleteProject: async () => {},
  }
}

describe('CRC-32', () => {
  it('matches the reference values, in one go or continued', () => {
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array())).toBe(0)
    const all = encoder.encode('The quick brown fox jumps over the lazy dog')
    expect(crc32(all)).toBe(0x414fa339)
    expect(crc32(all.subarray(10), crc32(all.subarray(0, 10)))).toBe(0x414fa339)
  })
})

describe('.auxx format 11: a project with its sheet files, streamed', () => {
  it('round trips the project, records, Home files and every sheet file at odd chunk sizes', async () => {
    const { document, files, records, asset } = await fixture()
    const sinks: number[] = []
    let answer: Awaited<ReturnType<typeof writeProjectArchive>> | null = null
    const zip = await written(async (sink) => {
      answer = await writeProjectArchive(
        {
          document,
          assets: [asset],
          records,
          sheetFile: async (sha) => new Blob([files.get(sha)! as Uint8Array<ArrayBuffer>]),
        },
        async (chunk) => {
          sinks.push(chunk.length)
          await sink(chunk)
        },
      )
    })
    expect(answer).toMatchObject({ missing: [], bytes: zip.length })
    expect(answer!.sheets).toEqual([...files.keys()])
    // Written entry by entry: no chunk holds more than one sheet file and its header.
    expect(Math.max(...sinks)).toBeLessThan(2000)
    expect(AUXX_FORMAT_VERSION).toBe(11)

    for (const size of [1, 7, 777, 65536]) {
      if (size === 1 && zip.length > 200_000) continue
      const { put, target } = collect()
      const read = await readProjectArchive(chunksOf(zip, size), target)
      expect(read.document).toEqual(document)
      expect(read.records.map((r) => r.sheetId)).toEqual(['s-0', 's-1', 's-2'])
      expect(read.records[2]).toEqual(records[0])
      expect(read.assets).toEqual([asset])
      expect(read.missingAssets).toEqual([])
      expect(read.missing).toEqual([])
      expect(read.sheets).toEqual([...files.keys()])
      expect(put).toEqual(files)
    }
  })

  it('is a zip fflate reads, with the format 11 manifest', async () => {
    const { document, files, records, asset } = await fixture(3)
    const zip = await written((sink) =>
      writeProjectArchive(
        { document, assets: [asset], records, sheetFile: async (sha) => files.get(sha)! },
        sink,
      ),
    )
    const entries = unzipSync(zip)
    expect(Object.keys(entries)).toEqual([
      'manifest.json',
      'project.json',
      'records.jsonl',
      `assets/${asset.id}.png`,
      ...[...files.keys()].map((sha) => `sheets/${sha}.pdf`),
    ])
    const manifest = JSON.parse(strFromU8(entries['manifest.json']))
    expect(manifest).toMatchObject({
      format: 'auxx',
      formatVersion: 11,
      kind: 'project',
      missing: [],
      assets: [{ id: asset.id, path: `assets/${asset.id}.png`, mime: 'image/png', bytes: 5 }],
    })
    expect(manifest.sheets).toEqual(
      [...files].map(([sha256, bytes]) => ({
        sha256,
        path: `sheets/${sha256}.pdf`,
        bytes: bytes.length,
      })),
    )
    for (const [sha, bytes] of files) expect(entries[`sheets/${sha}.pdf`]).toEqual(bytes)
  })

  it('writes zip64 sizes, offsets and the zip64 end records past the threshold', async () => {
    const { document, files, records, asset } = await fixture(6)
    const zip = await written((sink) =>
      writeProjectArchive(
        { document, assets: [asset], records, sheetFile: async (sha) => files.get(sha)! },
        sink,
        { zip64Threshold: 300 },
      ),
    )
    const bytes = Buffer.from(zip)
    // The zip64 end of central directory record and its locator.
    expect(bytes.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBeGreaterThan(0)
    expect(bytes.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]))).toBeGreaterThan(0)
    const entries = unzipSync(zip)
    for (const [sha, file] of files) expect(entries[`sheets/${sha}.pdf`]).toEqual(file)
    const { put, target } = collect()
    const read = await readProjectArchive(chunksOf(zip, 333), target)
    expect(read.document).toEqual(document)
    expect(read.records).toHaveLength(3)
    expect(put).toEqual(files)
  })

  it('writes the zip64 end records for 65535 entries and more', async () => {
    const zip = await written(async (sink) => {
      const writer = new ZipStreamWriter(sink)
      for (let n = 0; n < 65_540; n++) await writer.add(`e${n}`, new Uint8Array([n & 0xff]))
      await writer.finish()
    })
    const entries = unzipSync(zip)
    expect(Object.keys(entries)).toHaveLength(65_540)
    expect(entries.e65539).toEqual(new Uint8Array([65_539 & 0xff]))
  }, 30_000)

  it('carries the images its sheet records name, and lists one it lacks as missing', async () => {
    const { document, files, records, asset } = await fixture(3)
    const stamp = new Uint8Array([9, 8, 7, 6])
    const stampAsset = { id: await sha256OfBytes(stamp), mime: 'image/png', bytes: stamp }
    // Named only by a sheet's image markup: no Home file names it.
    const withImage = records.map((value) =>
      value.sheetId === 's-1'
        ? {
            ...value,
            markups: [{ id: 'img', pageId: 'p', geometry: { assetId: stampAsset.id } }],
          }
        : value,
    )
    const other = { id: 'f'.repeat(64), mime: 'image/png', bytes: new Uint8Array([1]) }
    const parts = projectArchiveParts(document, [asset, stampAsset, other], withImage)
    expect(parts.assets.map((a) => a.id).sort()).toEqual([asset.id, stampAsset.id].sort())
    const zip = await written((sink) =>
      writeProjectArchive(
        {
          document,
          assets: [asset, stampAsset],
          records: withImage,
          sheetFile: async (sha) => files.get(sha)!,
        },
        sink,
      ),
    )
    const read = await readProjectArchive(chunksOf(zip, 4096), collect().target)
    expect(read.assets).toContainEqual(stampAsset)
    expect(read.assets).toHaveLength(2)
    expect(read.missingAssets).toEqual([])
    // Written without it (the store lost it): reported missing, not silently dropped.
    const without = await written((sink) =>
      writeProjectArchive(
        {
          document,
          assets: [asset],
          records: withImage,
          sheetFile: async (sha) => files.get(sha)!,
        },
        sink,
      ),
    )
    const lacking = await readProjectArchive(chunksOf(without, 4096), collect().target)
    expect(lacking.assets).toEqual([asset])
    expect(lacking.missingAssets).toEqual([stampAsset.id])
    expect(
      projectArchiveContent({
        projectJson: parts.projectJson,
        recordsJsonl: parts.recordsJsonl,
        assets: [asset],
        sheets: [],
      }).missingAssets,
    ).toEqual([stampAsset.id])
  })

  it('lists a sheet file the storage lacks as missing, writer and reader', async () => {
    const { document, files, records } = await fixture(4)
    const [gone] = files.keys()
    const zip = await written((sink) =>
      writeProjectArchive(
        {
          document,
          records,
          sheetFile: async (sha) => (sha === gone ? null : files.get(sha)!),
        },
        sink,
      ),
    )
    const { put, target } = collect()
    const read = await readProjectArchive(chunksOf(zip, 999), target)
    expect(read.missing).toEqual([gone])
    expect(put.size).toBe(3)
    // A file whose bytes are not its name is left out at the write too.
    const answer = await writeProjectArchiveParts(
      {
        ...projectArchiveParts(document, [], records),
        appVersion: 'test',
        sheetFile: async (sha) => (sha === gone ? encoder.encode('other') : files.get(sha)!),
        sheetFileSize: async (sha) => (sha === gone ? 5 : files.get(sha)!.length),
      },
      async () => {},
    )
    expect(answer.missing).toEqual([gone])
    expect(answer.sheets).toHaveLength(3)
  })

  it('refuses a bad CRC, a sheet file whose SHA-256 is not its name, a newer format', async () => {
    const { document, files, records } = await fixture(3)
    const zip = await written((sink) =>
      writeProjectArchive({ document, records, sheetFile: async (sha) => files.get(sha)! }, sink),
    )
    const [first] = files.keys()
    // A stored sheet's byte changed: its CRC fails.
    const bad = zip.slice()
    bad[entryAt(zip, `sheets/${first}.pdf`) + `sheets/${first}.pdf`.length + 3] ^= 0xff
    await expect(readProjectArchive(chunksOf(bad, 500), collect().target)).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringMatching(/damaged/),
    })

    // A sheet file under another file's name (its CRC right).
    const parts = projectArchiveParts(document, [], records)
    const misnamed = await written(async (sink) => {
      const writer = new ZipStreamWriter(sink)
      await writer.add(
        'manifest.json',
        encoder.encode(JSON.stringify({ format: 'auxx', formatVersion: 11, kind: 'project' })),
        true,
      )
      await writer.add('project.json', encoder.encode(parts.projectJson), true)
      await writer.add(`sheets/${first}.pdf`, encoder.encode('not the sheet'))
      await writer.finish()
    })
    await expect(readProjectArchive(chunksOf(misnamed), collect().target)).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringMatching(/content its name says/),
    })

    // A newer format: "written by a newer version", before anything else is read.
    const newer = await written(async (sink) => {
      const writer = new ZipStreamWriter(sink)
      await writer.add(
        'manifest.json',
        encoder.encode(JSON.stringify({ format: 'auxx', formatVersion: 12, kind: 'project' })),
      )
      await writer.finish()
    })
    await expect(readProjectArchive(chunksOf(newer), collect().target)).rejects.toMatchObject({
      code: 'unsupported',
      message: AUXX_NEWER_MESSAGE,
    })
    // An older build refuses format 11 the same way (its readable versions end at 10).
    expect(AUXX_NEWER_MESSAGE).toMatch(/newer version/)

    // An entry the layout does not have, and a data descriptor (bit 3).
    const stranger = await written(async (sink) => {
      const writer = new ZipStreamWriter(sink)
      await writer.add(
        'manifest.json',
        encoder.encode(JSON.stringify({ format: 'auxx', formatVersion: 11, kind: 'project' })),
      )
      await writer.add('project.json', encoder.encode(parts.projectJson))
      await writer.add('../evil.sh', encoder.encode('x'))
      await writer.finish()
    })
    await expect(readProjectArchive(chunksOf(stranger), collect().target)).rejects.toThrow(
      /not part of a project file/,
    )
    const streamed = zip.slice()
    streamed[6] |= 0x08
    await expect(readProjectArchive(chunksOf(streamed), collect().target)).rejects.toThrow(
      /not written by Auxx Builder/,
    )
  })

  it('refuses a project the library refuses before handing out any sheet file', async () => {
    const { files } = await fixture(2)
    const zip = await written((sink) =>
      writeProjectArchiveParts(
        {
          projectJson: '{"projectSchemaVersion": 1}',
          recordsJsonl: null,
          assets: [],
          sha256s: [...files.keys()],
          appVersion: 'test',
          sheetFile: async (sha) => files.get(sha)!,
        },
        sink,
      ),
    )
    const { put, target } = collect()
    await expect(readProjectArchive(chunksOf(zip), target)).rejects.toMatchObject({
      code: expect.stringMatching(/invalid|unsupported/),
    })
    expect(put.size).toBe(0)
  })

  it('reads the project alone, without the files', async () => {
    const { document, files, records } = await fixture(3)
    const zip = await written((sink) =>
      writeProjectArchive({ document, records, sheetFile: async (sha) => files.get(sha)! }, sink),
    )
    const { put, target } = collect()
    const read = await readProjectArchiveParts(chunksOf(zip, 100), target, { projectOnly: true })
    expect(JSON.parse(read.projectJson).documentId).toBe(document.documentId)
    expect(read.recordsJsonl?.split('\n').filter(Boolean)).toHaveLength(3)
    expect(put.size).toBe(0)
  })

  it('the in-memory reader reads a format 11 file’s project and records, not its sheet files', async () => {
    const { document, files, records, asset } = await fixture(3)
    const zip = await written((sink) =>
      writeProjectArchive(
        { document, assets: [asset], records, sheetFile: async (sha) => files.get(sha)! },
        sink,
      ),
    )
    const content = await readProjectAuxxContent(zip)
    expect(content.document).toEqual(document)
    expect(content.records?.map((r) => r.sheetId)).toEqual(['s-0', 's-1', 's-2'])
    expect(content.assets).toEqual([asset])
    expect(content.sheetFiles).toEqual([...files.keys()])
  })

  it('restores sheet files and records into a storage; a sheet with records is a conflict', async () => {
    const { document, files, records } = await fixture(3)
    const storage = fakeStorage()
    const zip = await written((sink) =>
      writeProjectArchive({ document, records, sheetFile: async (sha) => files.get(sha)! }, sink),
    )
    const read = await readProjectArchive(chunksOf(zip), {
      putSheetFile: (sha, file) => storage.putSheetFile('copy', sha, file),
    })
    expect(await storage.missingSheetFiles('copy', [...files.keys()])).toEqual([])
    expect(await restoreProjectArchive(storage, 'copy', read)).toEqual({
      saved: ['s-0', 's-1', 's-2'],
      conflicts: [],
    })
    const back = await readProjectSheetRecords(storage, { ...document, documentId: 'copy' })
    expect(back.map((r) => [r.sheetId, r.markups])).toEqual(
      read.records.map((r) => [r.sheetId, r.markups]),
    )
    expect(await restoreProjectArchive(storage, 'copy', read)).toEqual({
      saved: [],
      conflicts: ['s-0', 's-1', 's-2'],
    })
    // The in-memory path hands its sheet files along.
    const other = fakeStorage()
    const [sha, bytes] = [...files][0]
    await restoreProjectArchive(other, 'p', {
      records: [],
      sheetFiles: [{ sha256: sha, file: new Blob([bytes as Uint8Array<ArrayBuffer>]) }],
    })
    expect(other.files.has(`p/${sha}`)).toBe(true)
  })
})
