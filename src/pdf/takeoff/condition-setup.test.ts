/**
 * The condition dialog's save path: a rule changed alone saves, and nothing it writes is a key of
 * the old model, which validation refuses.
 */
import { describe, expect, it } from 'vitest'
import {
  conditionValuesPatch,
  addConditionMutation,
  addTakeoffFolderMutation,
  editConditionMutation,
  setTakeoffFamilyMutation,
} from '../commands/takeoff'
import { runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfField } from '../model/field'
import { OLD_MODEL_KEYS } from '../model/field-validation'
import { defaultMeasurementType } from '../model/measurement-type'
import {
  applySetup,
  familyDraftType,
  familyOfDraft,
  ruleFieldOptions,
  setupOfType,
} from './condition-setup'

const field = (over: Partial<PdfField> & Pick<PdfField, 'id' | 'kind'>): PdfField => ({
  name: over.id,
  order: 0,
  ...over,
})

describe('the condition dialog’s draft', () => {
  it('writes the rules and no key of the old model', () => {
    const type = defaultMeasurementType('measure-area')
    applySetup(type, { rules: { measureTo: 'centerline', slope: 'pitch' } })
    expect(setupOfType(type).rules).toEqual({ measureTo: 'centerline', slope: 'pitch' })
    const patch = conditionValuesPatch(type)
    for (const key of OLD_MODEL_KEYS.condition) {
      expect(type).not.toHaveProperty(key)
      expect(patch).not.toHaveProperty(key)
    }
  })

  it('saves an edit of one rule', () => {
    const pitch = field({ id: 'pitch', kind: 'number' })
    const history = markupHistory([], { fields: [pitch] })
    let id = ''
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-area', name: 'Ramp', folderId: null, values: {} },
        { onAdded: (added) => (id = added) },
      ),
    )
    const draft = structuredClone(
      history.document.records.measurementTypes.find((t) => t.id === id)!,
    )
    applySetup(draft, { rules: { ...setupOfType(draft).rules, slope: 'pitch' } })
    const result = runPdfCommand(
      history,
      editConditionMutation(id, { values: conditionValuesPatch(draft) }),
    )
    expect(result.status).toBe('committed')
    const saved = history.document.records.measurementTypes.find((t) => t.id === id)!
    expect(saved.drawFrom).toEqual({ slope: 'pitch' })
    for (const key of OLD_MODEL_KEYS.condition) expect(saved).not.toHaveProperty(key)
  })
})

// WE8: the draft carries no pricing; OK keeps the field defaults it does not touch.
describe('the draft keeps field defaults through the dialog’s save path', () => {
  const thick = field({ id: 'thick', kind: 'length' })
  const height = field({ id: 'height', kind: 'length' })
  const tall = { height: { kind: 'constant' as const, value: 3000 } }

  it('keeps a condition’s other defaults when one is edited, and writes no pricing', () => {
    const history = markupHistory([], { fields: [thick, height] })
    let id = ''
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-area', name: 'Wall', folderId: null, values: { fieldDefaults: tall } },
        { onAdded: (added) => (id = added) },
      ),
    )
    const draft = structuredClone(
      history.document.records.measurementTypes.find((t) => t.id === id)!,
    )
    draft.fieldDefaults = { ...draft.fieldDefaults, thick: { kind: 'constant', value: 200 } }
    const patch = conditionValuesPatch(draft)
    expect(patch).not.toHaveProperty('pricing')
    const result = runPdfCommand(
      history,
      editConditionMutation(id, { name: 'Wall 2', values: patch }),
    )
    expect(result.status).toBe('committed')
    const saved = history.document.records.measurementTypes.find((t) => t.id === id)!
    expect(saved.name).toBe('Wall 2')
    expect(saved.fieldDefaults).toEqual({ ...tall, thick: { kind: 'constant', value: 200 } })
  })

  it('keeps a family’s defaults and class record when another default is edited', () => {
    const history = markupHistory([], { fields: [thick, height] })
    let folderId = ''
    runPdfCommand(
      history,
      addTakeoffFolderMutation('Walls', null, { onAdded: (added) => (folderId = added) }),
    )
    const classRecord = { bookId: 'book', assemblyCode: 'A.WL' }
    runPdfCommand(history, setTakeoffFamilyMutation(folderId, { fieldDefaults: tall, classRecord }))
    const folder = () => history.document.records.takeoffFolders.find((f) => f.id === folderId)!
    const draft = familyDraftType('measure-area', folder().family)
    expect(draft).not.toHaveProperty('pricing')
    expect(draft).not.toHaveProperty('classRecord')
    draft.fieldDefaults = { ...draft.fieldDefaults, thick: { kind: 'constant', value: 200 } }
    // A family's Drawn as is no condition's value: off the draft, and given back when saved.
    expect(familyDraftType('measure-area', { drawnAs: 'linear' })).not.toHaveProperty('drawnAs')
    expect(
      familyOfDraft(familyDraftType('measure-area', {}), {
        ramp: null,
        scheduleKinds: [],
        drawnAs: 'linear',
      }).drawnAs,
    ).toBe('linear')
    const result = runPdfCommand(
      history,
      setTakeoffFamilyMutation(
        folderId,
        familyOfDraft(draft, {
          ramp: null,
          scheduleKinds: [],
          classRecord: folder().family?.classRecord,
        }),
      ),
    )
    expect(result.status).toBe('committed')
    expect(folder().family).toEqual({
      classRecord,
      fieldDefaults: { ...tall, thick: { kind: 'constant', value: 200 } },
    })
  })
})

describe('the fields a rule offers', () => {
  it('takes typed numbers and lengths, and keeps a picked field that is out of context', () => {
    const fields = [
      field({ id: 'thick', kind: 'length' }),
      field({ id: 'pitch', kind: 'number' }),
      field({ id: 'mix', kind: 'choice' }),
      field({ id: 'volume', kind: 'number', quantity: 'volume' }),
      field({ id: 'worked', kind: 'number', default: { kind: 'formula', text: '[Area]' } }),
      field({ id: 'elsewhere', kind: 'length', usedBy: ['other'] }),
    ]
    const document = { records: { fields } } as unknown as Parameters<typeof ruleFieldOptions>[0]
    const inContext = fields.filter((entry) => entry.id !== 'elsewhere')
    expect(ruleFieldOptions(document, inContext, []).map((option) => option.value)).toEqual([
      'thick',
      'pitch',
    ])
    expect(
      ruleFieldOptions(document, inContext, ['elsewhere']).map((option) => option.value),
    ).toEqual(['thick', 'pitch', 'elsewhere'])
  })
})
