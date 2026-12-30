import { describe, expect, it } from 'vitest'
import {
  LibraryRepository,
  type StorageLike,
  type WriterLocks,
} from '../../persistence/library-store'
import { type PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { markupHistory, T0, testId } from '../commands/test-fixtures'
import { defaultMeasurementTypes } from '../model/measurement-type'
import { conditionSetOf } from '../model/takeoff-set'
import { toolFromMeasurementType } from '../tool-chest/capture'
import type { PdfToolSet } from '../tool-chest/model'
import {
  initialTemplateSections,
  sectionList,
  suggestedTemplateName,
  templateSectionSummaries,
  templateSectionsToSave,
  updateTemplateConfirmation,
} from './save'
import { PdfTemplateStore } from './store'

const opts = { newId: testId, now: T0 }

class MemoryStorage implements StorageLike {
  data = new Map<string, string>()
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.data.set(key, value)
  }
}
const serialLocks = (): WriterLocks => {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    request<T>(_name: string, callback: () => Promise<T>): Promise<T> {
      const run = tail.then(callback, callback)
      tail = run.catch(() => {})
      return run
    },
  }
}

/** A PDF with Concrete › 4″ slab and a top-level Doors condition. */
function source(): { history: PdfHistory; concrete: string; slab: string; doors: string } {
  const history = markupHistory()
  let concrete = ''
  let slab = ''
  let doors = ''
  runPdfCommand(
    history,
    addTakeoffFolderMutation('Concrete', null, { ...opts, onAdded: (id) => (concrete = id) }),
  )
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: '4″ slab', folderId: concrete },
      { ...opts, onAdded: (id: string) => (slab = id) },
    ),
  )
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-count', name: 'Doors', folderId: null },
      { ...opts, onAdded: (id: string) => (doors = id) },
    ),
  )
  return { history, concrete, slab, doors }
}
const toolSet = (id: string): PdfToolSet => ({
  id,
  name: `Set ${id}`,
  tools: [toolFromMeasurementType(defaultMeasurementTypes()[0], opts)],
})

describe('Save as template (TPL-2)', () => {
  it('counts each section, Default conditions included (T4), or one folder', () => {
    const { history, concrete } = source()
    const document = history.document
    const all = templateSectionSummaries(document, [toolSet('a')])
    const withDefaults = conditionSetOf(document.records, null, { defaults: true })
    expect(withDefaults.conditions.length).toBeGreaterThan(2)
    expect(all.find((s) => s.name === 'conditions')?.detail).toBe(
      `${withDefaults.conditions.length} conditions in 1 family`,
    )
    expect(all.find((s) => s.name === 'toolSets')).toMatchObject({ count: 1 })
    expect(all.find((s) => s.name === 'scales')).toMatchObject({ count: 0 })
    const folder = templateSectionSummaries(document, [], { folderId: concrete })
    expect(folder.find((s) => s.name === 'conditions')?.detail).toBe('1 condition in 1 family')
  })

  it('ticks Conditions only for the Takeoff shortcuts; otherwise what the PDF has, no tool sets', () => {
    const document = source().history.document
    const summaries = templateSectionSummaries(document, [toolSet('a')])
    expect(initialTemplateSections(summaries, true)).toEqual(['conditions'])
    const first = initialTemplateSections(summaries)
    expect(first).toContain('conditions')
    expect(first).toContain('layers')
    expect(first).not.toContain('toolSets')
    // No saved scales and no headers in this PDF: not ticked.
    expect(first).not.toContain('scales')
    expect(first).not.toContain('headerFooters')
  })

  it('saves the whole list with Defaults, or a folder at the top level; tool sets only when chosen', () => {
    const { history, concrete, slab, doors } = source()
    const document = history.document
    const whole = templateSectionsToSave(document, [toolSet('a'), toolSet('b')], {
      sections: ['conditions', 'toolSets'],
      toolSetIds: ['b'],
    })
    const ids = whole.sections.conditions!.conditions.map((c) => c.id)
    expect(ids).toEqual(expect.arrayContaining([slab, doors]))
    expect(ids.some((id) => id.startsWith('default-'))).toBe(true)
    expect(whole.sections.toolSets?.map((s) => s.id)).toEqual(['b'])

    const none = templateSectionsToSave(document, [toolSet('a')], {
      sections: ['conditions', 'toolSets'],
      toolSetIds: [],
    })
    expect(none.sections.toolSets).toBeUndefined()

    const folder = templateSectionsToSave(document, [], {
      sections: ['conditions'],
      folderId: concrete,
    })
    expect(folder.sections.conditions).toMatchObject({
      folders: [{ id: concrete, parentId: null }],
      conditions: [{ id: slab, folderId: concrete }],
    })
  })

  it('drops Summary references to conditions outside the saved folder', () => {
    const { history, concrete, doors } = source()
    const document = structuredClone(history.document)
    document.records.takeoffSummary.filter.conditionIds = [doors]
    const taken = templateSectionsToSave(document, [], {
      sections: ['conditions', 'takeoffSummary'],
      folderId: concrete,
    })
    expect(taken.dropped).toBe(1)
    expect(taken.sections.takeoffSummary?.setup.filter.conditionIds).toEqual([])
  })

  it('names the sections an update replaces and adds', () => {
    expect(sectionList(['conditions'])).toBe('Conditions')
    expect(sectionList(['conditions', 'layers', 'scales'])).toBe('Conditions, Layers and Scales')
    const confirmation = updateTemplateConfirmation({ name: 'Garage', sections: { layers: [] } }, [
      'conditions',
      'layers',
    ])
    expect(confirmation.title).toBe('Update the template Garage?')
    expect(confirmation.description).toBe(
      'Layers will be replaced with this PDF’s. Conditions will be added. The template’s other sections stay as they are.',
    )
  })

  it('suggests a free name, but names may repeat', async () => {
    expect(suggestedTemplateName([{ name: 'Job' }, { name: 'job 2' }], 'Job')).toBe('Job 3')
    const store = new PdfTemplateStore(new LibraryRepository(new MemoryStorage(), serialLocks()))
    const document = source().history.document
    const conditions = templateSectionsToSave(document, [], { sections: ['conditions'] })
    const layers = templateSectionsToSave(document, [], { sections: ['layers'] })
    // The TO-4 "same name replaces" rule is retired: two templates of one name.
    const first = await store.create({ name: 'Job', sections: conditions.sections })
    await store.create({ name: 'Job', sections: conditions.sections })
    expect(store.get().templates.filter((t) => t.name === 'Job')).toHaveLength(2)
    // Update template: the ticked sections replace, the others stay.
    const updated = await store.updateSections(first.documentId, layers.sections, {
      description: 'Ours',
    })
    expect(Object.keys(updated.sections).sort()).toEqual(['conditions', 'layers'])
    expect(updated.description).toBe('Ours')
    expect(updated.parentRevisionId).toBe(first.revisionId)
    store.dispose()
  })
})
