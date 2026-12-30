/** The project's takeoff setup in member PDFs. */
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfCondition } from '../model/takeoff-tree'
import { pdfDocumentErrors } from '../model/validation'
import { storeFixture } from '../store/test-fixtures'
import {
  createProjectDocument,
  projectDocumentErrors,
  type ProjectDocument,
} from '../../persistence/project-document'
import {
  adoptResolvedSetup,
  settleTakeoffSetup,
  applySharedSectionsPatch,
  sharedSectionsPatch,
  applyBringToPdf,
  bringIntoProject,
  bringIntoProjectClashes,
  hasPdfOnlySetup,
  projectTakeoffErrors,
  projectTakeoffOf,
  type ProjectTakeoffSetup,
  resolveTakeoffSetup,
  setStyleOverride,
  splitTakeoffSetup,
  takeoffOrigin,
  withProjectTakeoff,
} from './takeoff-setup'

const condition = (
  kind: PdfCondition['kind'],
  id: string,
  name: string,
  extra: Partial<PdfCondition> = {},
): PdfCondition => ({ ...defaultMeasurementType(kind), kind, id, name, ...extra }) as PdfCondition

const choiceField = (id: string, name: string): PdfField => ({ id, name, kind: 'choice', order: 0 })

function pdf(change?: (document: PdfDocument) => void): PdfDocument {
  const document = structuredClone(markupHistory().document) as PdfDocument
  change?.(document)
  return document
}

function project(takeoff?: ProjectDocument['takeoff']): ProjectDocument {
  const document = createProjectDocument({ name: 'Tower', documentId: 'proj-1' })
  return takeoff ? { ...document, takeoff } : document
}

const projectSetup = () =>
  project({
    conditions: {
      folders: [{ id: 'fam', name: 'Slabs', parentId: null, order: 0 }],
      conditions: [
        condition('measure-area', 'slab', '4″ slab', { folderId: 'fam', order: 0 }),
        condition('measure-count', 'doors', 'Doors', { order: 1 }),
      ],
    },
    fields: [choiceField('levels', 'Levels')],
  })

describe('resolveTakeoffSetup', () => {
  it('adds the project’s items to a PDF, which stays valid, and marks their origin', () => {
    const p = projectSetup()
    expect(projectTakeoffErrors(projectTakeoffOf(p))).toEqual([])
    expect(projectDocumentErrors(p)).toEqual([])
    const document = pdf()
    const resolved = resolveTakeoffSetup(document, p)
    expect([...resolved.included].sort()).toEqual(['doors', 'fam', 'levels', 'slab'])
    const next = { ...document, records: resolved.records }
    expect(pdfDocumentErrors(next)).toEqual([])
    expect(takeoffOrigin(resolved, 'slab')).toBe('project')
    expect(takeoffOrigin(resolved, 'other')).toBe('pdf')
    // Resolving again changes nothing (the same records object).
    expect(resolveTakeoffSetup(next, p).records).toBe(next.records)
  })

  it('replaces a copy with the project’s values, keeping a style override of this PDF', () => {
    let p = projectSetup()
    const first = { ...pdf(), records: resolveTakeoffSetup(pdf(), p).records }
    const slab = first.records.measurementTypes.find((type) => type.id === 'slab')!
    p = setStyleOverride(p, first.documentId, { ...slab, textColor: '#ff0000' }, true)
    const conditions = projectTakeoffOf(p).conditions!
    p = withProjectTakeoff(p, {
      ...p.takeoff,
      conditions: {
        ...conditions,
        conditions: conditions.conditions.map((type) =>
          type.id === 'slab' ? { ...type, name: '5″ slab', textColor: '#00ff00' } : type,
        ),
      },
    })
    const resolved = resolveTakeoffSetup(first, p)
    const now = resolved.records.measurementTypes.find((type) => type.id === 'slab')!
    expect(now.name).toBe('5″ slab')
    expect(now.textColor).toBe('#ff0000')
    expect([...resolved.overridden]).toEqual(['slab'])
  })

  it('leaves out a project item whose name a PDF-only item has, and what is in a left-out folder', () => {
    const document = pdf((d) => {
      d.records.takeoffFolders.push({ id: 'mine', name: 'slabs', parentId: null, order: 0 })
      d.records.measurementTypes.push(condition('measure-count', 'my-doors', 'DOORS'))
    })
    const resolved = resolveTakeoffSetup(document, projectSetup())
    expect(resolved.skipped).toEqual(['Slabs', 'Doors'])
    expect([...resolved.included].sort()).toEqual(['levels'])
    expect(pdfDocumentErrors({ ...document, records: resolved.records })).toEqual([])
  })

  it('returns the records unchanged without a project setup', () => {
    const document = pdf()
    expect(resolveTakeoffSetup(document, project()).records).toBe(document.records)
    expect(resolveTakeoffSetup(document, null).included.size).toBe(0)
  })
})

describe('splitTakeoffSetup', () => {
  const resolvedPdf = (p: ProjectDocument) => {
    const document = pdf()
    const resolved = resolveTakeoffSetup(document, p)
    return { document: { ...document, records: resolved.records }, included: resolved.included }
  }

  it('writes an edit of a project item to the project and nothing for PDF-only items', () => {
    const p = projectSetup()
    const { document, included } = resolvedPdf(p)
    expect(splitTakeoffSetup(document, p, included)).toBeNull()
    document.records.measurementTypes.push(condition('measure-count', 'own', 'Own'))
    expect(splitTakeoffSetup(document, p, included)).toBeNull()
    const slab = document.records.measurementTypes.find((type) => type.id === 'slab')!
    slab.name = 'Slab on grade'
    const next = splitTakeoffSetup(document, p, included)!
    const types = (next.conditions as { conditions: PdfCondition[] }).conditions
    expect(types.map((type) => type.name)).toEqual(['Slab on grade', 'Doors'])
    expect(projectDocumentErrors(withProjectTakeoff(p, next))).toEqual([])
  })

  it('deletes a project item deleted in the PDF, keeps those it did not show', () => {
    const p = projectSetup()
    const { document, included } = resolvedPdf(p)
    document.records.measurementTypes = document.records.measurementTypes.filter(
      (type) => type.id !== 'doors',
    )
    const next = splitTakeoffSetup(document, p, included)!
    expect(
      (next.conditions as { conditions: PdfCondition[] }).conditions.map((type) => type.id),
    ).toEqual(['slab'])
    const notShown = new Set([...included].filter((id) => id !== 'doors'))
    const { document: other } = resolvedPdf(p)
    other.records.measurementTypes = other.records.measurementTypes.filter(
      (type) => type.id !== 'doors',
    )
    expect(splitTakeoffSetup(other, p, notShown)).toBeNull()
  })

  it('promotes a PDF-only folder a project condition moves into', () => {
    const p = projectSetup()
    const { document, included } = resolvedPdf(p)
    document.records.takeoffFolders.push({ id: 'new', name: 'Openings', parentId: null, order: 2 })
    document.records.measurementTypes.find((type) => type.id === 'doors')!.folderId = 'new'
    const next = splitTakeoffSetup(document, p, included)!
    const conditions = next.conditions as { folders: { id: string }[] }
    expect(conditions.folders.map((folder) => folder.id)).toEqual(['fam', 'new'])
    expect(projectTakeoffErrors(next as never)).toEqual([])
  })

  it('writes a style edit of an overridden condition to the override, not the project', () => {
    let p = projectSetup()
    const { document, included } = resolvedPdf(p)
    const slab = document.records.measurementTypes.find((type) => type.id === 'slab')!
    p = setStyleOverride(p, document.documentId, slab, true)
    slab.textColor = '#123456'
    const next = splitTakeoffSetup(document, p, included)!
    const types = (next.conditions as { conditions: PdfCondition[] }).conditions
    expect(types.find((type) => type.id === 'slab')!.textColor).not.toBe('#123456')
    expect(
      (next.styleOverrides as Record<string, Record<string, { textColor: string }>>)[
        document.documentId
      ].slab.textColor,
    ).toBe('#123456')
    // Off again: the override goes.
    const off = setStyleOverride(withProjectTakeoff(p, next), document.documentId, slab, false)
    expect(projectTakeoffOf(off).styleOverrides).toBeUndefined()
  })
})

describe('Bring into project', () => {
  it('copies the PDF’s own items, merging folders by name, with clashes as chosen', () => {
    const p = projectSetup()
    const document = pdf((d) => {
      d.records.takeoffFolders.push({ id: 'my-fam', name: 'SLABS', parentId: null, order: 0 })
      d.records.measurementTypes.push(
        condition('measure-area', 'thick', '8″ slab', { folderId: 'my-fam', order: 0 }),
        condition('measure-count', 'my-doors', 'Doors', { textColor: '#ff0000' }),
        condition('measure-count', 'win', 'Windows'),
      )
      d.records.fields.push(choiceField('my-levels', 'Levels'))
    })
    expect(hasPdfOnlySetup(document, p)).toBe(true)
    expect(
      bringIntoProjectClashes(document, p)
        .filter((clash) => clash.kind !== 'section')
        .map((clash) => clash.key),
    ).toEqual(['condition:my-doors', 'field:my-levels'])

    const replaced = bringIntoProject(document, p, new Map([['condition:my-doors', 'replace']]))
    expect(replaced.idMap).toEqual(
      new Map([
        ['my-fam', 'fam'],
        ['my-doors', 'doors'],
      ]),
    )
    const after = withProjectTakeoff(p, replaced.takeoff)
    expect(projectDocumentErrors(after)).toEqual([])
    expect(projectTakeoffErrors(projectTakeoffOf(after))).toEqual([])
    const conditions = projectTakeoffOf(after).conditions!
    expect(conditions.conditions.map((type) => [type.id, type.name])).toEqual([
      ['slab', '4″ slab'],
      ['doors', 'Doors'],
      ['thick', '8″ slab'],
      ['win', 'Windows'],
    ])
    expect(conditions.conditions.find((type) => type.id === 'doors')!.textColor).toBe('#ff0000')
    expect(conditions.conditions.find((type) => type.id === 'thick')!.folderId).toBe('fam')

    // The PDF takes the project's ids; resolving then finds every item as the project's.
    const candidate = structuredClone(document)
    applyBringToPdf(candidate, replaced)
    expect(pdfDocumentErrors(candidate)).toEqual([])
    const resolved = resolveTakeoffSetup(candidate, after)
    expect(pdfDocumentErrors({ ...candidate, records: resolved.records })).toEqual([])
    expect(resolved.skipped).toEqual(['Levels'])
    expect(resolved.included.has('doors') && resolved.included.has('thick')).toBe(true)
    expect(hasPdfOnlySetup({ records: resolved.records }, after)).toBe(true) // the kept field

    const renamed = bringIntoProject(
      document,
      p,
      new Map([
        ['condition:my-doors', 'rename'],
        ['field:my-levels', 'rename'],
      ]),
    )
    expect([...renamed.renames.values()]).toEqual(['Levels (2)', 'Doors (2)'])
    expect(projectDocumentErrors(withProjectTakeoff(p, renamed.takeoff))).toEqual([])
  })
})

describe('shared sections: Summary setup, Markups List columns, statuses', () => {
  it('mirrors the project’s sections in a PDF, keeping its filters and used statuses', () => {
    const source = pdf((d) => {
      d.markupStatuses.push({ id: 'st-review', name: 'In review' })
      d.records.markupsList.customColumns.push({ id: 'col-a', name: 'Cost code', kind: 'text' })
      d.records.takeoffSummary.breakdown = []
    })
    let p = project({
      conditions: { folders: [], conditions: [condition('measure-count', 'doors', 'Doors')] },
    })
    // Bring shares the sections.
    const brought = bringIntoProject(
      source,
      p,
      new Map([
        ['section:statuses', 'replace'],
        ['section:markupsList', 'replace'],
        ['section:takeoffSummary', 'replace'],
      ]),
    )
    p = withProjectTakeoff(p, brought.takeoff)
    expect(projectDocumentErrors(p)).toEqual([])
    expect(projectTakeoffErrors(projectTakeoffOf(p))).toEqual([])
    expect(bringIntoProjectClashes(source, p).filter((c) => c.kind === 'section')).toEqual([])

    // Another PDF with a status of the same name under another id, used by a markup.
    const other = pdf((d) => {
      d.markupStatuses.push({ id: 'st-mine', name: 'IN REVIEW' })
      d.records.takeoffSummary.filter.pageIds = [d.pages[0].id]
    })
    const patch = sharedSectionsPatch(other, p)!
    expect(patch.statusIds).toEqual(new Map([['st-mine', 'st-review']]))
    const candidate = structuredClone(other)
    applySharedSectionsPatch(candidate, patch)
    expect(pdfDocumentErrors(candidate)).toEqual([])
    expect(candidate.markupStatuses.map((status) => status.id)).toContain('st-review')
    expect(candidate.markupStatuses.map((status) => status.id)).not.toContain('st-mine')
    expect(candidate.records.markupsList.customColumns.map((c) => c.id)).toEqual(['col-a'])
    expect(candidate.records.takeoffSummary.breakdown).toEqual([])
    expect(candidate.records.takeoffSummary.filter.pageIds).toEqual([other.pages[0].id])
    expect(sharedSectionsPatch(candidate, p)).toBeNull()

    // An edit there writes the project, the project's filter kept.
    candidate.records.takeoffSummary.breakdown = [{ kind: 'page' }]
    candidate.markupStatuses.push({ id: 'st-new', name: 'Approved' })
    const included = resolveTakeoffSetup(candidate, p).included
    const next = splitTakeoffSetup(candidate, p, included)!
    const summary = next.takeoffSummary as { setup: { breakdown: unknown[]; filter: unknown } }
    expect(summary.setup.breakdown).toEqual([{ kind: 'page' }])
    expect(summary.setup.filter).toEqual(projectTakeoffOf(p).takeoffSummary!.setup.filter)
    expect((next.statuses as { id: string }[]).map((status) => status.id)).toContain('st-new')
  })
})

describe('the project’s fields (takeoff-fields.md F2, F14)', () => {
  const height: PdfField = { id: 'f-height', name: 'Height', kind: 'length', order: 0 }
  const phase: PdfField = {
    id: 'f-phase',
    name: 'Phase',
    kind: 'choice',
    order: 1,
    choices: [
      { id: 'c-podium', name: 'Podium' },
      { id: 'c-tower', name: 'Tower' },
    ],
  }
  const withFields = (fields: PdfField[], extra: ProjectTakeoffSetup = {}) =>
    project({ ...extra, fields } as ProjectDocument['takeoff'])

  it('puts the project’s fields in a PDF and marks them the project’s', () => {
    const p = withFields([height, phase])
    expect(projectTakeoffErrors(projectTakeoffOf(p))).toEqual([])
    // A PDF without its own fields: a new one's built-in Height would keep the project's out.
    const bare = pdf((d) => {
      d.records.fields = []
    })
    const resolved = resolveTakeoffSetup(bare, p)
    expect(resolved.records.fields?.map((field) => field.id)).toEqual(['f-height', 'f-phase'])
    expect(takeoffOrigin(resolved, 'f-phase')).toBe('project')
    const next = { ...bare, records: resolved.records }
    expect(resolveTakeoffSetup(next, p).records).toBe(next.records)
  })

  it('leaves out a project field whose name the PDF’s own field has; a book’s copy shows marked', () => {
    const own: PdfField = { id: 'pdf-height', name: 'height', kind: 'number', order: 0 }
    const document = pdf((d) => {
      d.records.fields = [own]
    })
    const plain = resolveTakeoffSetup(document, withFields([height]))
    expect(plain.skipped).toEqual(['Height'])
    expect(plain.included.has('f-height')).toBe(false)
    const linked = { ...height, templateLink: { bookId: 'b', templateId: 't-height' } }
    const shown = resolveTakeoffSetup(document, withFields([linked]))
    expect(shown.records.fields?.find((field) => field.id === 'f-height')?.name).toBe(
      'Height (project)',
    )
  })

  it('refuses a list with two fields of one name or a built-in id', () => {
    expect(projectTakeoffErrors({ fields: [height, { ...phase, name: ' height ' }] })).not.toEqual(
      [],
    )
    expect(projectTakeoffErrors({ fields: [{ ...height, id: 'field:repeat' }] })).not.toEqual([])
  })

  it('reads an edit of a project field back, with the project’s name over its mark', () => {
    const linked = { ...height, templateLink: { bookId: 'b', templateId: 't-height' } }
    const p = withFields([linked, phase])
    const document = pdf((d) => {
      d.records.fields = [{ id: 'pdf-height', name: 'Height', kind: 'number', order: 0 }]
    })
    const resolved = resolveTakeoffSetup(document, p)
    const edited = structuredClone({ ...document, records: resolved.records })
    const shownPhase = edited.records.fields!.find((field) => field.id === 'f-phase')!
    shownPhase.choices = [...shownPhase.choices!, { id: 'c-roof', name: 'Roof' }]
    const written = splitTakeoffSetup(edited, p, resolved.included) as ProjectTakeoffSetup
    expect(written.fields?.find((field) => field.id === 'f-phase')?.choices).toHaveLength(3)
    expect(written.fields?.find((field) => field.id === 'f-height')?.name).toBe('Height')
  })

  it('keeps a family’s default of a field left out of a PDF; a PDF field of a taken name stays', () => {
    const p = withFields([height], {
      conditions: {
        folders: [
          {
            id: 'fam',
            name: 'Walls',
            parentId: null,
            order: 0,
            family: { fieldDefaults: { 'f-height': { kind: 'constant', value: 3000 } } },
          },
        ],
        conditions: [],
      },
    })
    const document = pdf((d) => {
      d.records.fields = [{ id: 'pdf-height', name: 'Height', kind: 'number', order: 0 }]
    })
    const resolved = resolveTakeoffSetup(document, p)
    const shown = resolved.records.takeoffFolders.find((folder) => folder.id === 'fam')!
    expect(shown.family?.fieldDefaults).toBeUndefined()
    const edited = structuredClone({ ...document, records: resolved.records })
    const folder = edited.records.takeoffFolders.find((entry) => entry.id === 'fam')!
    folder.name = 'Walls 2'
    folder.family = {
      ...folder.family,
      fieldDefaults: { 'pdf-height': { kind: 'constant', value: 1 } },
    }
    const written = splitTakeoffSetup(edited, p, resolved.included) as ProjectTakeoffSetup
    const saved = written.conditions!.folders.find((entry) => entry.id === 'fam')!
    // The project's Height is held back; the PDF's cannot be promoted (its name is taken there).
    expect(saved.family?.fieldDefaults).toEqual({ 'f-height': { kind: 'constant', value: 3000 } })
    expect(written.fields?.map((field) => field.id)).toEqual(['f-height'])
  })

  it('brings the PDF’s own fields: new ones added, a clash kept, merged or renamed', () => {
    const p = withFields([phase])
    const ownPhase: PdfField = {
      id: 'pdf-phase',
      name: 'Phase',
      kind: 'choice',
      order: 0,
      choices: [
        { id: 'pdf-podium', name: 'podium' },
        { id: 'pdf-roof', name: 'Roof' },
      ],
    }
    const document = pdf((d) => {
      d.records.fields = [ownPhase, { id: 'pdf-depth', name: 'Depth', kind: 'length', order: 1 }]
    })
    expect(hasPdfOnlySetup(document, p)).toBe(true)
    const clash = bringIntoProjectClashes(document, p).find((entry) => entry.kind === 'field')
    expect(clash).toMatchObject({ key: 'field:pdf-phase', choices: ['skip', 'replace', 'rename'] })

    const kept = bringIntoProject(document, p)
    expect((kept.takeoff as ProjectTakeoffSetup).fields?.map((field) => field.id)).toEqual([
      'f-phase',
      'pdf-depth',
    ])

    const merged = bringIntoProject(document, p, new Map([['field:pdf-phase', 'replace']]))
    const mergedFields = (merged.takeoff as ProjectTakeoffSetup).fields!
    expect(mergedFields[0].choices?.map((choice) => choice.name)).toEqual([
      'Podium',
      'Tower',
      'Roof',
    ])
    expect(merged.idMap.get('pdf-phase')).toBe('f-phase')
    expect(merged.idMap.get('pdf-podium')).toBe('c-podium')
    const after = structuredClone(document)
    applyBringToPdf(after, merged)
    expect(after.records.fields?.map((field) => field.id)).toEqual(['f-phase', 'pdf-depth'])

    const renamed = bringIntoProject(document, p, new Map([['field:pdf-phase', 'rename']]))
    expect(renamed.renames.get('pdf-phase')).toBe('Phase (2)')
  })

  it('offers no merge into a book’s copy', () => {
    const linked = { ...phase, templateLink: { bookId: 'b', templateId: 't-phase' } }
    const document = pdf((d) => {
      d.records.fields = [{ ...phase, id: 'pdf-phase' }]
    })
    const clash = bringIntoProjectClashes(document, withFields([linked])).find(
      (entry) => entry.kind === 'field',
    )
    expect(clash?.choices).toEqual(['skip', 'rename'])
  })
})

describe('a project’s setup into the open PDF, whose document is frozen (FCP-2)', () => {
  const frozenDeep = <T>(value: T): T => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      for (const entry of Object.values(value)) frozenDeep(entry)
      Object.freeze(value)
    }
    return value
  }
  const opened = () => {
    const { document, slab } = storeFixture()
    frozenDeep(document)
    const measured = document.records.markups.find(
      (markup) => (markup as { typeId?: string }).typeId === slab,
    )!
    const withSubject: PdfDocument['records'] = {
      ...document.records,
      measurementTypes: document.records.measurementTypes.map((type) =>
        type.id === slab ? { ...type, subject: 'From the project' } : type,
      ),
    }
    return { document, measured, withSubject }
  }
  const settled = (document: PdfDocument, resolved: PdfDocument['records']) => {
    const candidate = structuredClone(document)
    adoptResolvedSetup(candidate, resolved, document)
    settleTakeoffSetup(document, candidate)
    return candidate
  }

  it('settles a changed condition’s measurements on the candidate, not on the document', () => {
    const { document, measured, withSubject } = opened()
    const candidate = settled(document, withSubject)
    const after = candidate.records.markups.find((markup) => markup.id === measured.id)!
    expect(after.subject).toBe('From the project')
    expect(measured.subject).not.toBe('From the project')
  })

  it('does the same with the markups a level’s new name gave (PLV18)', () => {
    const { document, measured, withSubject } = opened()
    const candidate = settled(document, {
      ...withSubject,
      markups: [...document.records.markups],
    })
    const after = candidate.records.markups.find((markup) => markup.id === measured.id)!
    expect(after.subject).toBe('From the project')
  })

  it('keeps nothing frozen on the candidate, for the commit’s own settling', () => {
    const { document, withSubject } = opened()
    const candidate = settled(document, withSubject)
    expect(Object.isFrozen(candidate.records.measurementTypes[0])).toBe(false)
    expect(Object.isFrozen(candidate.records.markups[0])).toBe(false)
  })
})
