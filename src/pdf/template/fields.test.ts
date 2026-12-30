/**
 * Templates carry the project's fields: taken from a PDF without their book links, added where the
 * PDF lacks them, matched by id (never by name), replaced on choice.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory, T1, testId } from '../commands/test-fixtures'
import type { PdfField } from '../model/field'
import { applyTemplateMutation, type TemplateApplyResult, type TemplateClashChoice } from './apply'
import { type PdfTemplateSections, templateSectionsFromPdf } from './model'
import { templateSectionSummaries } from './save'

const opts = { newId: testId, now: T1 }

const phase = (extra: Partial<PdfField> = {}): PdfField => ({
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  order: 0,
  choices: [
    { id: 'podium', name: 'Podium' },
    { id: 'tower', name: 'Tower' },
  ],
  splitRows: true,
  ...extra,
})

function merge(
  history: PdfHistory,
  sections: PdfTemplateSections,
  choices: Record<string, TemplateClashChoice> = {},
) {
  let counts: TemplateApplyResult | null = null
  runPdfCommand(
    history,
    applyTemplateMutation(sections, {
      ...opts,
      choices: new Map(Object.entries(choices)),
      onResult: (r) => void (counts = r),
    }),
  )
  return counts!
}

describe('the Fields in a template', () => {
  it('is taken from a PDF in order, without book links, and counted', () => {
    const document = structuredClone(markupHistory().document)
    document.records.fields = [
      phase({ order: 1, templateLink: { bookId: 'b', templateId: 't' } }),
      { id: 'depth', name: 'Depth', kind: 'length', order: 0 },
    ]
    const { sections } = templateSectionsFromPdf(document, ['fields'])
    expect(sections.fields?.map((field) => field.name)).toEqual(['Depth', 'Phase'])
    expect(sections.fields?.[1].templateLink).toBeUndefined()
    const line = templateSectionSummaries(document, []).find((s) => s.name === 'fields')
    expect(line).toMatchObject({ label: 'Fields', count: 2 })
  })

  it('adds a field the PDF lacks; one of the same name only is another field', () => {
    const history = new PdfHistory(structuredClone(markupHistory().document))
    // A new document starts with the built-in size fields (`builtInSizeFields`); added ones follow.
    const builtIn = history.document.records.fields ?? []
    expect(merge(history, { fields: [phase()] })).toMatchObject({ added: 1 })
    expect(history.document.records.fields).toEqual([...builtIn, phase({ order: builtIn.length })])
    expect(merge(history, { fields: [phase({ id: 'other' })] })).toMatchObject({ added: 1 })
    expect(
      history.document.records.fields?.slice(builtIn.length).map((field) => field.name),
    ).toEqual(['Phase', 'Phase (2)'])
  })

  it('asks before replacing a field of the same id, and keeps its place', () => {
    const document = structuredClone(markupHistory().document)
    document.records.fields = [phase({ order: 3, choices: [{ id: 'podium', name: 'Podium' }] })]
    const history = new PdfHistory(document)
    expect(merge(history, { fields: [phase()] })).toMatchObject({ skipped: 1 })
    expect(
      merge(history, { fields: [phase()] }, { 'fields:Field:phase': 'replace' }),
    ).toMatchObject({ replaced: 1 })
    expect(history.document.records.fields).toEqual([phase({ order: 3 })])
  })

  it('takes the template’s name on Replace', () => {
    const document = structuredClone(markupHistory().document)
    document.records.fields = [phase({ id: 'taken', name: 'Zone' })]
    const history = new PdfHistory(document)
    const sections: PdfTemplateSections = { fields: [phase({ id: 'taken' })] }
    merge(history, sections, { 'fields:Field:taken': 'replace' })
    expect(history.document.records.fields?.[0]).toMatchObject({ id: 'taken', name: 'Phase' })
  })
})
