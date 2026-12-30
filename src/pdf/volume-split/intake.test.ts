import { describe, expect, it } from 'vitest'
import type { PdfIntake } from '../../shell/pdf-intake'
import type { IndexJobState } from '../drawing-index/service'
import { reviseProjectDocument } from '../../persistence/project-document'
import { testLine } from '../commands/test-fixtures'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import {
  PDF_VOLUME_SPLIT_OFFERED_LIMIT,
  type VolumeIntakeOffer,
  volumeIntakeText,
  volumeSplitOfferedMemory,
  watchVolumeIntake,
} from './intake'
import { testVolume, testVolumeLibrary, testVolumeProject } from './test-fixtures'

/*
 * The intake offer: PDFs added to a project get a background sheet pass; when it ends on a
 * candidate the toast is offered, once per document.
 */

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A watcher over a fake index service whose runs the test ends. */
function harness(
  volume = testVolume(),
  project = testVolumeProject(),
  others: { document: PdfDocument; index: DocumentIndex }[] = [],
) {
  const { document, index } = volume
  const all = [volume, ...others]
  const states = new Map<string, IndexJobState>()
  const listeners = new Set<() => void>()
  const requests: { documentId: string; passes: unknown; auto: unknown }[] = []
  let hear: ((intake: PdfIntake) => void) | null = null
  const offers: VolumeIntakeOffer[] = []
  const memory = volumeSplitOfferedMemory(memoryStorage())
  const base = testVolumeLibrary(document, () => project)
  const stop = watchVolumeIntake({
    library: {
      ...base,
      readPdf: async (id: string) => {
        const found = all.find((each) => each.document.documentId === id)
        if (!found) throw new Error('No such PDF.')
        return structuredClone(found.document) as never
      },
    },
    service: {
      request: async (documentId, request = {}) => {
        requests.push({ documentId, passes: request.passes, auto: request.auto })
        states.set(documentId, 'running')
        return { state: 'running' } as never
      },
      status: (documentId) => {
        const state = states.get(documentId)
        return state ? ({ state } as never) : null
      },
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    readIndex: async (read) =>
      all.find((each) => each.document.documentId === read.documentId)?.index ?? index,
    memory,
    offer: (offer) => offers.push(offer),
    listen: (listener) => {
      hear = listener
      return () => {
        hear = null
      }
    },
  })
  return {
    document,
    index,
    requests,
    offers,
    memory,
    stop,
    intake: (documentIds: string[]) => hear?.({ projectId: 'project-1', documentIds }),
    end: async (documentId: string, state: IndexJobState = 'done') => {
      states.set(documentId, state)
      for (const listener of listeners) listener()
      await settle()
      await settle()
    },
  }
}

describe('volumeSplitOfferedMemory', () => {
  it('remembers documents offered, the newest kept', () => {
    const memory = volumeSplitOfferedMemory(memoryStorage())
    expect(memory.offered('a')).toBe(false)
    memory.markOffered('a')
    expect(memory.offered('a')).toBe(true)
    for (let i = 0; i < PDF_VOLUME_SPLIT_OFFERED_LIMIT; i++) memory.markOffered(`d${i}`)
    expect(memory.offered('a')).toBe(false)
    expect(memory.offered(`d${PDF_VOLUME_SPLIT_OFFERED_LIMIT - 1}`)).toBe(true)
  })

  it('reads the toast', () => {
    expect(volumeIntakeText({ name: 'Vol 2', files: 5 })).toBe('Vol 2 has 5 disciplines')
  })
})

describe('watchVolumeIntake', () => {
  it('asks for a background sheet pass and offers a candidate once its run ends', async () => {
    const run = harness()
    run.intake(['vol-2'])
    await settle()
    expect(run.requests).toEqual([{ documentId: 'vol-2', passes: ['sheet'], auto: true }])
    expect(run.offers).toEqual([])
    await run.end('vol-2')
    expect(run.offers).toEqual([
      { documentId: 'vol-2', projectId: 'project-1', name: 'Vol 2', files: 3 },
    ])
    expect(run.memory.offered('vol-2')).toBe(true)
    // Once per document: added again, it is neither indexed for this nor offered.
    run.intake(['vol-2'])
    await settle()
    expect(run.requests).toHaveLength(1)
    expect(run.offers).toHaveLength(1)
    run.stop()
  })

  it('offers nothing while the run goes, when it fails, or for a single discipline', async () => {
    const run = harness()
    run.intake(['vol-2'])
    await settle()
    await run.end('vol-2', 'running')
    expect(run.offers).toEqual([])
    await run.end('vol-2', 'not-a-drawing-set')
    expect(run.offers).toEqual([])
    // Forgotten after its run ended: the next done does not offer it.
    await run.end('vol-2', 'done')
    expect(run.offers).toEqual([])
    run.stop()

    const one = harness(testVolume(['A-101', 'A-102']))
    one.intake(['vol-2'])
    await settle()
    await one.end('vol-2')
    expect(one.offers).toEqual([])
    expect(one.memory.offered('vol-2')).toBe(false)
    one.stop()
  })

  it('offers nothing for a volume with work', async () => {
    const volume = testVolume()
    volume.document.records.markups = [{ ...testLine('m1'), pageId: 'p3' }]
    const run = harness(volume)
    run.intake(['vol-2'])
    await settle()
    await run.end('vol-2')
    expect(run.offers).toEqual([])
    run.stop()
  })

  it('leaves a re-issue of a split volume to its own toast (VS-4)', async () => {
    // Vol 2 was split into one file holding all its sheets; Vol 2 Rev B re-issues them.
    const file = testVolume(undefined, { documentId: 'file-1', name: 'Vol 2 – All.pdf' })
    const reissue = testVolume(undefined, { documentId: 'vol-2b', name: 'Vol 2 Rev B.pdf' })
    const project = reviseProjectDocument(testVolumeProject(), (draft) => {
      draft.members[0]!.role = 'source'
      draft.members.unshift({
        documentId: 'file-1',
        fileName: 'Vol 2 – All.pdf',
        splitFrom: { documentId: 'vol-2', sourceIndexes: [0, 1, 2, 3, 4, 5] },
      })
      draft.members.push({ documentId: 'vol-2b', fileName: 'Vol 2 Rev B.pdf' })
    })
    const run = harness(reissue, project, [file])
    run.intake(['vol-2b'])
    await settle()
    await run.end('vol-2b')
    expect(run.offers).toEqual([])
    expect(run.memory.offered('vol-2b')).toBe(true)
    run.stop()
  })
})
