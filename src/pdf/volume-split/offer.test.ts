import { describe, expect, it } from 'vitest'
import { reviseProjectDocument } from '../../persistence/project-document'
import { testLine } from '../commands/test-fixtures'
import { volumeSplitOffer, volumeSplitOfferSignature, volumeSplitOfferText } from './offer'
import { testVolume, testVolumeLibrary, testVolumeProject } from './test-fixtures'

/* Whether a split by discipline is offered. */

describe('volumeSplitOffer', () => {
  it('offers a volume of several disciplines with its home project', async () => {
    const { document, index } = testVolume()
    const project = testVolumeProject()
    const offer = await volumeSplitOffer(document, index, {
      library: testVolumeLibrary(document, () => project),
    })
    expect(offer?.projectId).toBe('project-1')
    expect(offer?.groups.map((group) => group.key)).toEqual(['general', 'mechanical', 'electrical'])
    expect(offer?.blocked).toBeUndefined()
    expect(volumeSplitOfferText(offer!)).toBe('Split by discipline: 3 files')
  })

  it('offers from the index alone without a library', async () => {
    const { document, index } = testVolume()
    const offer = await volumeSplitOffer(document, index)
    expect(offer).toMatchObject({ projectId: null })
    expect(offer?.groups).toHaveLength(3)
  })

  it('offers nothing for one discipline, while indexing, outside a project or once split', async () => {
    const one = testVolume(['A-101', 'A-102'])
    expect(await volumeSplitOffer(one.document, one.index)).toBeNull()
    const { document, index } = testVolume()
    expect(
      await volumeSplitOffer(document, { ...index, sheets: null, state: 'partial' }),
    ).toBeNull()
    expect(
      await volumeSplitOffer(document, index, { library: testVolumeLibrary(document, () => null) }),
    ).toBeNull()
    const split = reviseProjectDocument(testVolumeProject(), (draft) => {
      draft.members[0]!.role = 'source'
    })
    expect(
      await volumeSplitOffer(document, index, {
        library: testVolumeLibrary(document, () => split),
      }),
    ).toBeNull()
  })

  it('reads the project through readProject when given', async () => {
    const { document, index } = testVolume()
    const reads: string[] = []
    const offer = await volumeSplitOffer(document, index, {
      library: testVolumeLibrary(document, () => testVolumeProject()),
      readProject: async (id) => {
        reads.push(id)
        return testVolumeProject()
      },
    })
    expect(offer?.projectId).toBe('project-1')
    expect(reads).toEqual(['project-1'])
  })

  it('marks a volume with work blocked, and its signature empty', async () => {
    const { document, index } = testVolume()
    document.records.markups = [{ ...testLine('m1'), pageId: 'p3' }]
    const offer = await volumeSplitOffer(document, index, {
      library: testVolumeLibrary(document, () => testVolumeProject()),
    })
    expect(offer?.blocked).toBe('work')
    expect(volumeSplitOfferSignature(offer)).toBe('')
    const clean = testVolume()
    expect(volumeSplitOfferSignature(await volumeSplitOffer(clean.document, clean.index))).toBe(
      'split=general:2,mechanical:2,electrical:2',
    )
  })
})
