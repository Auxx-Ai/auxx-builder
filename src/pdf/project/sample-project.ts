/**
 * The sample project: the Estimator's seed, made up, turned into a project with a template applied.
 * The steps a person would take run in order: a concrete book, a project, Apply template, a PDF,
 * conditions made in families, the drawing, and the bid auto-binding makes. `sampleProjectSetup`
 * and `sampleDrawing` are pure; `createSampleProject` runs them. The seed's sets, values, inputs
 * and edge tags land as the project's fields: choices on the book's linked fields, condition
 * defaults, values by hand, zones that set fields.
 *
 * **The scale is 1″ = 10′ (1:120).** A drawing saves paper mm to three places, so a sheet at this scale
 * holds a foot as 2.54 mm with nothing rounded away, and the job's numbers equal the fixture's, which
 * is drawn at 1:1 (the fixture's feet are whole, or tenths of a foot would need a finer grid).
 */
import type { ProjectLevel } from '../../persistence/project-levels'
import { LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import type { LibraryStore } from '../../platform/platform'
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import type { EstimateLinkSample, EstimateLinkSource } from '../../shell/estimate-link'
import { applyConditionFamilies } from '../model/condition-family'
import { newPdfId, type PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupStyle,
  type PdfMarkup,
  type PdfMeasurementMarkup,
  type PdfZoneMarkup,
} from '../model/markup'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import {
  isHoleField,
  type PdfField,
  type PdfFieldDefaults,
  type PdfFieldValues,
} from '../model/field'
import { withHoleFields } from '../model/hole-fields'
import { readPdfDocument, serializePdfDocument } from '../model/serialization'
import type { PdfTakeoffFolder } from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import { applyConditionSwatch, CONDITION_SWATCHES } from '../takeoff/swatches'
import { applyTakeoffTemplate, type TakeoffTemplateRun } from './apply-takeoff-template'
import { projectTakeoffOf, resolveTakeoffSetup, type ProjectTakeoffSetup } from './takeoff-setup'

/** Real mm per paper mm (the module note). */
export const SAMPLE_RATIO = 120
const MICRONS_PER_FOOT = 2540
const IN = 25.4

const AUTHOR = 'Sample'
const AT = '2026-10-31T12:00:00.000Z'

const KIND = { count: 'measure-count', area: 'measure-area', linear: 'measure-polylength' } as const

type Seed = EstimateLinkSample['seed']
type Rect = readonly [number, number, number, number]

const paper = (feet: number) => Math.round(feet * MICRONS_PER_FOOT) / 1000
const point = ({ x, y }: { x: number; y: number }) => ({ x: paper(x), y: paper(y) })
const loop = ([x, y, w, h]: Rect) => [
  point({ x, y }),
  point({ x: x + w, y }),
  point({ x: x + w, y: y + h }),
  point({ x, y: y + h }),
]

const folderOfFamily = (setup: ProjectTakeoffSetup, familyId: string): PdfTakeoffFolder => {
  const found = setup.conditions?.folders.find(
    (folder) => folder.templateLink?.templateId === familyId,
  )
  if (!found) throw new Error(`The template has no family ${familyId}.`)
  return found
}
/**
 * The project field linked to the book's field `id` (templates map their fields to the project's by
 * `templateLink`, never by name).
 */
const fieldOfTemplate = (fields: readonly PdfField[] | undefined, id: string): PdfField => {
  const found = fields?.find((field) => field.templateLink?.templateId === id)
  if (!found) throw new Error(`The template has no field ${id}.`)
  return found
}

/** The fields of `name`, or of it with what a same-named field is told apart by: `name (…)`. */
function fieldsNamed(fields: readonly PdfField[] | undefined, name: string): PdfField[] {
  const key = name.trim().toLowerCase()
  return (fields ?? []).filter((field) => {
    const own = field.name.trim().toLowerCase()
    return own === key || own.startsWith(`${key} (`)
  })
}

/**
 * The field the seed names an input or a property by: of that name, or one kept apart by family on
 * upgrade ("Thickness (Walls)", M2), one used by `folderId`'s family first (U1). The seed names
 * inputs by name, as the book's family does.
 */
function fieldNamed(
  fields: readonly PdfField[] | undefined,
  name: string,
  folderId?: string,
): PdfField | undefined {
  const named = fieldsNamed(fields, name)
  const reaches = (field: PdfField) =>
    !field.usedBy?.length || (folderId !== undefined && field.usedBy.includes(folderId))
  return (
    named.find((field) => folderId !== undefined && field.usedBy?.includes(folderId)) ??
    named.find(reaches)
  )
}

/** The project with the seed's choices on its fields and its conditions in their families. */
/** What a seed's level gives its project level (PLV13, PLV11). */
export const LEVEL_SEED_HEIGHT = 'Floor height'
export const LEVEL_SEED_DEDUCT = 'Deduct above'

export function sampleProjectSetup(project: ProjectDocument, seed: Seed): ProjectDocument {
  const setup = projectTakeoffOf(project)
  const held = setup.fields ?? []
  const fields = held.map((field): PdfField => {
    const added = seed.values.filter((value) => value.setId === field.templateLink?.templateId)
    if (!added.length) return field
    return {
      ...field,
      choices: [
        ...(field.choices ?? []),
        ...added.map((value) => {
          // F7: a value's property amounts are the field values it brings.
          const entries = Object.entries(value.properties ?? {}).flatMap(([name, amount]) => {
            // A choice may bring a field of a narrowed Used by (Deduct above, PLV16), so by name alone.
            const brought = fieldNamed(held, name) ?? fieldsNamed(held, name)[0]
            return brought ? [[brought.id, amount] as const] : []
          })
          return {
            id: newPdfId(),
            name: value.name,
            ...(value.color ? { color: value.color } : {}),
            ...(entries.length ? { brings: Object.fromEntries(entries) } : {}),
          }
        }),
      ],
    }
  })
  const folders = setup.conditions?.folders ?? []
  const orders = new Map<string, number>()
  const conditions = seed.conditions.map((entry, index) => {
    const folder = folderOfFamily(setup, entry.familyId)
    const order = orders.get(folder.id) ?? 0
    orders.set(folder.id, order + 1)
    const type = defaultMeasurementType(KIND[entry.kind]) as PdfMeasurementType
    applyConditionSwatch(type, CONDITION_SWATCHES[index % CONDITION_SWATCHES.length])
    if (entry.countSizeIn) {
      type.countShape = 'rectangular'
      type.countWidthMm = entry.countSizeIn.width * IN
      type.countLengthMm = entry.countSizeIn.length * IN
    }
    return {
      ...type,
      id: entry.id,
      name: entry.name,
      folderId: folder.id,
      order,
      ...(entry.hostConditionId ? { hostConditionId: entry.hostConditionId } : {}),
    } as PdfCondition
  })
  // What a family gives, as a new condition of it takes it, then this condition's own defaults.
  const records = { takeoffFolders: [...folders], measurementTypes: conditions }
  applyConditionFamilies(
    { records: { ...records, measurementTypes: [] } } as never,
    { records } as never,
  )
  for (const type of conditions) {
    const entry = seed.conditions.find((condition) => condition.id === type.id)!
    // F5 level 5: the condition's defaults, constants, over its family's.
    const defaults: PdfFieldDefaults = { ...type.fieldDefaults }
    for (const [name, value] of Object.entries(entry.inputs ?? {})) {
      const field = fieldNamed(fields, name, type.folderId)
      if (!field) throw new Error(`${entry.name} has no field ${name}.`)
      defaults[field.id] = { kind: 'constant', value }
    }
    for (const [setId, value] of Object.entries(entry.categoryDefaults ?? {}))
      defaults[fieldOfTemplate(fields, setId).id] = { kind: 'constant', value }
    if (Object.keys(defaults).length) type.fieldDefaults = defaults
  }
  // PLV2: a seed's levels are the project's; the system field follows them (`levelsFieldInStep`).
  const seededLevels = seed.values.filter((value) => value.setId === LEVELS_FIELD_ID)
  return reviseProjectDocument(project, (draft) => {
    draft.takeoff = {
      ...draft.takeoff,
      conditions: { folders, conditions },
      fields,
    }
    if (seededLevels.length)
      draft.levels = seededLevels.map((value, order): ProjectLevel => {
        const { [LEVEL_SEED_HEIGHT]: heightMm, [LEVEL_SEED_DEDUCT]: deductAboveMm } =
          value.properties ?? {}
        return {
          id: newPdfId(),
          name: value.name,
          order,
          status: 'confirmed',
          ...(typeof heightMm === 'number' ? { heightMm } : {}),
          ...(typeof deductAboveMm === 'number' ? { deductAboveMm } : {}),
        }
      })
  })
}

/** `document` with the project's setup, the sheets' scale, the zones and the markups. */
export function sampleDrawing(
  document: PdfDocument,
  project: ProjectDocument,
  seed: Seed,
): PdfDocument {
  const next = structuredClone(document)
  const pageId = new Map(seed.pages.map((page, index) => [page.id, next.pages[index]!.id]))
  next.pages.forEach((page, index) => {
    const label = seed.pages[index]?.label
    if (label) page.label = label
  })
  next.records = resolveTakeoffSetup(next, project).records
  const records = next.records
  const fields = records.fields
  for (const page of next.pages)
    records.calibrations.push(
      createCalibration({
        pageId: page.id,
        ratio: SAMPLE_RATIO,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      }),
    )
  const fieldId = (id: string) => fieldOfTemplate(fields, id).id
  for (const zone of seed.zones) {
    const field = fieldOfTemplate(fields, zone.setId)
    const color = field.choices?.find((choice) => choice.name === zone.name)?.color ?? '#2f9e44'
    const page = pageId.get(zone.pageId)!
    records.markups.push({
      id: zone.id,
      pageId: page,
      kind: 'zone',
      author: AUTHOR,
      statusId: DEFAULT_MARKUP_STATUS_ID,
      layerId: DEFAULT_MARKUP_LAYER_ID,
      comments: [],
      createdAt: AT,
      modifiedAt: AT,
      locked: false,
      geometry: { loops: [loop(zone.rect)] },
      subject: zone.name,
      style: { ...defaultMarkupStyle('zone'), strokeColor: color, fillColor: color },
      // F12: a zone sets fields; its label is its choice values.
      zoneFields: { [field.id]: zone.name },
    } as unknown as PdfZoneMarkup as PdfMarkup)
  }
  // M5: edge tags are a tags field applying to edges, Levels a copies field.
  const edgeField = fields.find((field) => field.appliesTo === 'edges' && field.several === 'tags')
  const levels = fields.find((field) => field.id === LEVELS_FIELD_ID)
  // takeoff-hole-fields.md, HF6: a hole's own value, on the book's holes field; none: its default.
  const holeField = fields.find(isHoleField)
  for (const object of seed.objects) {
    const condition = records.measurementTypes.find((type) => type.id === object.conditionId)!
    const kind = condition.kind as (typeof KIND)[keyof typeof KIND]
    const start = object.run && point(object.run[0])
    const end = object.run && point(object.run[1])
    const geometry =
      kind === 'measure-count'
        ? { points: [point(object.point!)] }
        : kind === 'measure-area'
          ? withHoleFields(
              {
                loops: [loop(object.rect!), ...(object.holes ?? []).map((hole) => loop(hole.rect))],
              },
              [
                null,
                ...(object.holes ?? []).map((hole) =>
                  hole.holeType && holeField ? { [holeField.id]: hole.holeType } : null,
                ),
              ],
            )
          : {
              points: [
                {
                  ...start!,
                  // F10: the edge holds its tags as the field's values.
                  ...(object.templateEdge && edgeField
                    ? { fields: { [edgeField.id]: [seed.templateEdge.value] } }
                    : {}),
                },
                end!,
              ],
            }
    const markup = createMeasurementMarkup(
      next,
      {
        kind,
        pageId: pageId.get(object.pageId)!,
        typeId: object.conditionId,
        geometry: geometry as never,
        author: AUTHOR,
        at: AT,
      },
      () => object.id,
    ) as PdfMeasurementMarkup
    // F5 level 2: the object's values by hand, choices, Levels and inputs alike.
    const values: PdfFieldValues = {}
    for (const [id, value] of Object.entries(object.categories ?? {})) values[fieldId(id)] = value
    const level = object.levels ?? []
    if (level.length && levels) values[levels.id] = [...level]
    for (const [name, value] of Object.entries(object.inputs ?? {})) {
      const field = fieldNamed(fields, name, condition.folderId)
      if (!field) throw new Error(`${condition.name} has no field ${name}.`)
      values[field.id] = value
    }
    if (Object.keys(values).length) markup.fields = values
    records.markups.push(markup as PdfMarkup)
  }
  return next
}

/** What running needs: the library, the project's history and the Estimator's side. */
export interface SampleProjectRun {
  library: Pick<LibraryStore, 'createProject' | 'readPdf' | 'savePdf'>
  templates: TakeoffTemplateRun
  /** Copies the sheets into the library; its document id. */
  importPdf(fileName: string, bytes: Uint8Array): Promise<string>
  /** The sheets' file. */
  bytes(seed: Seed): Promise<Uint8Array>
  link(): Promise<Pick<EstimateLinkSource, 'autoBind' | 'sampleProject' | 'finishSampleBid'>> | null
}

/** What the sample made: the project, and the book and PDF no Getting started step should count. */
export interface SampleProjectMade {
  projectId: string
  documentIds: readonly string[]
}

/** Makes the sample project; throws the refusal. */
export async function createSampleProject(run: SampleProjectRun): Promise<SampleProjectMade> {
  const link = await run.link()
  const sample = await link?.sampleProject?.()
  if (!link || !sample) throw new Error('The sample project is not available here.')
  const { bookId, seed } = sample
  const created = await run.library.createProject(seed.name, [])
  const projectId = created.documentId
  const refusal = await applyTakeoffTemplate(run.templates, projectId, bookId)
  if (refusal) throw new Error(refusal)
  const pdfId = await run.importPdf(seed.pdfName, await run.bytes(seed))
  const edited = await run.templates.editor.edit(projectId, 'Sample takeoff', async (project) =>
    reviseProjectDocument(sampleProjectSetup(project, seed), (draft) => {
      // A PDF document of the project, so Documents lists it and it opens with its markups.
      draft.members.push({ documentId: pdfId, fileName: seed.pdfName, kind: 'pdf' })
    }),
  )
  if (!edited.ok) throw new Error(edited.reason)
  const project = await run.templates.editor.read(projectId)
  const stored = await run.library.readPdf(pdfId)
  const read = readPdfDocument(stored)
  if (read.status !== 'ok') throw new Error('The sample’s sheets could not be read.')
  const drawing = sampleDrawing(read.document, project, seed)
  drawing.revisionId = newPdfId()
  await run.library.savePdf(
    JSON.parse(serializePdfDocument(drawing)),
    read.document.revisionId,
    false,
  )
  await link.autoBind(pdfId, 'document')
  // A blockout has no line of its own: it reaches its wall's as new takeoff, on the next reading.
  await link.autoBind(pdfId, 'document')
  await link.finishSampleBid?.(projectId, seed)
  return { projectId, documentIds: [bookId, pdfId] }
}
