/**
 * Add to the book: a project-only family, one with no link, written into the template of a book the
 * project picked, in the group or family it sits under. Its setup goes across: the book holds ids,
 * so the record its lines are classed as (`classRecord`, WE30) goes by its id, its Extras mark
 * (WE23) as it is, and its field defaults (F4, F5 level 6) and what the drawing reads (WB57) by the
 * book's field ids. A family gives no pricing (WE8). Its conditions stay: they live in the project
 * (WB21).
 *
 * **Fields go up with it (F15).** A field the family names that is the project's own (no link), or
 * the project's edited copy of one of this book's, goes up beside the family
 * (`TemplateFamilyAddition.fields`), with what its choices bring that is the project's own too. An
 * own field goes up under its own id, which is what the project's copy is linked by; an edited copy
 * under its template id, so the book takes the project's edits. A field linked to another book
 * stays behind, listed, as it is that book's. "Add a field to the book" (`addFieldToBook`) pushes one
 * field up alone, through the template screen's own edit (`addFieldFromProject`).
 *
 * The book takes the family, or, where it lists editors, gets a change request and stays as it was.
 * Only a family the book took gains its link, as a step of the project's history, so from then on
 * it is a template family (WB43) and `WB-T6` compares it; the fields that went up gain theirs in the
 * same step. Each family's template id is its folder's id, and an own field's its own, so a family
 * or field a change request brought in later finds its project copy when the template is applied
 * again (`planTakeoffTemplate` adopts by id), with no saved field to say so. No number moves: the
 * book's copy is made from what the project holds.
 */
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { SetEditor } from '../../persistence/set-editor'
import type { EstimateLinkSource } from '../../shell/estimate-link'
import type {
  TakeoffBookTemplate,
  TakeoffTemplateClassRecord,
  TakeoffTemplateFamily,
  TakeoffTemplateId,
  TakeoffTemplateRules,
} from '../../takeoff/contract/template'
import type {
  TakeoffFieldBrought,
  TakeoffFieldDefault,
  TakeoffTemplateRowsVariable,
  TakeoffFieldValue,
  TakeoffTemplateField,
  TakeoffTemplateFieldChoice,
} from '../../takeoff/contract/fields'
import {
  addFieldFromProject,
  type TemplateFamilyAddition,
  templateTreeRows,
} from '../../takeoff/contract/template-edits'
import {
  isBuiltInFieldId,
  isFieldFormula,
  isFieldRowsValue,
  isHoleField,
  type PdfField,
  type PdfFieldDefault,
} from '../model/field'
import { conditionKindOf, type PdfClassRecord, type PdfTakeoffFolder } from '../model/takeoff'
import { folderChain, familyGivesValues } from '../model/condition-family'
import type { PdfCondition } from '../model/takeoff-tree'
import { projectTakeoffOf } from './takeoff-setup'

type Labels = Awaited<ReturnType<EstimateLinkSource['books']>>[number] | null | undefined

/** What a book says of its own records, as `templateFamily` reads it. */
export type FamilyLabels = Labels

/** What Add to the book would do. */
export interface FamilyToBookPreview {
  refusal: string | null
  bookId?: string
  bookName?: string
  /** Where it goes. */
  parent?: { id: string; name: string }
  /** The groups and families it could go in, when its place says none. */
  places: readonly { id: string; name: string }[]
  familyName: string
  /** What stays on the project, each with why. */
  leftOut: readonly string[]
}

interface FamilyToBookPlan extends FamilyToBookPreview {
  addition?: TemplateFamilyAddition
}

const projectFields = (project: ProjectDocument): readonly PdfField[] =>
  projectTakeoffOf(project).fields ?? []

/** What a folder's family can give that a template family has no field for. */
const NOT_IN_TEMPLATE = [
  ['perimeterReads', 'its Perimeter rule'],
  ['hiddenQuantities', 'its Quantities shown'],
  ['guideEntryIds', 'its guide entries'],
  ['shadeBySize', 'Shade by size'],
  ['scheduleKinds', 'its schedule kinds'],
] as const

// ── Fields as the book's (F14, F15) ─────────────────────────────────────────────────────────

/** How `templateFieldOf` names what a project field names, in the book's ids. */
export interface TemplateFieldRefs {
  /** The book's id of project field `projectFieldId`; undefined: none, so it is left out. */
  field(projectFieldId: string): TakeoffTemplateId | undefined
  /** The book's id of the family or tab of folder `folderId`; undefined: none, so it is left out. */
  family(folderId: string): TakeoffTemplateId | undefined
}

const copyValue = (value: TakeoffFieldValue): TakeoffFieldValue =>
  Array.isArray(value) ? (structuredClone(value as readonly unknown[]) as TakeoffFieldValue) : value

/** A project default as the book holds it: the same shape, a choice by its name. */
export const templateFieldDefault = (value: TakeoffFieldDefault): TakeoffFieldDefault =>
  value.kind === 'formula'
    ? { kind: 'formula', text: value.text }
    : { kind: 'constant', value: copyValue(value.value) }

/** A list of folder ids (U1, U2) as the book's ids; none left: absent. */
const usedByOf = (usedBy: readonly string[] | undefined, refs: TemplateFieldRefs) => {
  const ids = [...new Set((usedBy ?? []).flatMap((id) => refs.family(id) ?? []))]
  return ids.length ? { usedBy: ids } : {}
}

/**
 * A project default of `field` as the book holds it: rows hold values by the book's variable ids
 * (OP20), any other value as it is.
 */
function templateDefaultOf(
  field: PdfField | undefined,
  held: PdfFieldDefault,
): TakeoffFieldDefault {
  if (held.kind !== 'constant' || field?.kind !== 'rows' || !isFieldRowsValue(held.value))
    return templateFieldDefault(held as TakeoffFieldDefault)
  const variableId = (id: string) =>
    field.variables?.find((entry) => entry.id === id)?.templateId ?? id
  return {
    kind: 'constant',
    value: held.value.map((row) => ({
      id: row.id,
      values: Object.fromEntries(
        Object.entries(row.values).map(([id, value]) => [
          variableId(id),
          value as number | string | boolean,
        ]),
      ),
    })),
  }
}

/**
 * Project field `field` as the book's (F14, F15): its id the book's (`refs.field`, else its own);
 * each choice by the book's id it is a copy of (`templateId`) or its own; what a choice brings and
 * the Used by lists in the book's ids, what has none there left out. A choice value is its name, as
 * it is in the project. Its place in the list and its values by view stay the project's.
 */
export function templateFieldOf(field: PdfField, refs: TemplateFieldRefs): TakeoffTemplateField {
  // OP21, OP35: a variable by the book's id it went up as; what its choices bring by those ids.
  const variableId = (id: string) => {
    const variable = field.variables?.find((entry) => entry.id === id)
    return variable?.templateId ?? id
  }
  const variables = field.variables?.map(
    (variable): TakeoffTemplateRowsVariable => ({
      id: variableId(variable.id),
      name: variable.name,
      kind: variable.kind,
      ...(variable.quantity ? { quantity: variable.quantity } : {}),
      ...(variable.unit ? { unit: variable.unit } : {}),
      ...(variable.choices
        ? {
            choices: variable.choices.map((choice) => ({
              id: choice.templateId ?? choice.id,
              name: choice.name,
              ...(choice.color ? { color: choice.color } : {}),
              ...(choice.brings
                ? {
                    brings: Object.fromEntries(
                      Object.entries(choice.brings).map(([id, value]) => [
                        variableId(id),
                        (isFieldFormula(value)
                          ? { ...value }
                          : copyValue(value as TakeoffFieldValue)) as TakeoffFieldBrought,
                      ]),
                    ),
                  }
                : {}),
            })),
          }
        : {}),
      ...(variable.default
        ? { default: templateFieldDefault(variable.default as TakeoffFieldDefault) }
        : {}),
      ...(variable.readOnly ? { readOnly: true as const } : {}),
      ...(variable.showInRow ? { showInRow: true as const } : {}),
      ...(variable.total ? { total: true as const } : {}),
    }),
  )
  const choices = field.choices?.map((choice): TakeoffTemplateFieldChoice => {
    const brings = Object.entries(choice.brings ?? {}).flatMap(([id, value]) => {
      const to = isBuiltInFieldId(id) ? id : refs.field(id)
      if (!to) return []
      return [
        [to, isFieldFormula(value) ? { ...value } : copyValue(value as TakeoffFieldValue)] as const,
      ]
    })
    return {
      id: choice.templateId ?? choice.id,
      name: choice.name,
      ...(choice.color ? { color: choice.color } : {}),
      ...usedByOf(choice.usedBy, refs),
      ...(brings.length ? { brings: Object.fromEntries(brings) } : {}),
    }
  })
  return {
    id: refs.field(field.id) ?? field.id,
    name: field.name,
    kind: field.kind,
    ...(field.quantity ? { quantity: field.quantity } : {}),
    ...(field.unit ? { unit: field.unit } : {}),
    ...(choices ? { choices } : {}),
    ...(field.several ? { several: field.several } : {}),
    ...(field.appliesTo ? { appliesTo: field.appliesTo } : {}),
    ...(field.drawingReads ? { drawingReads: true as const } : {}),
    ...(field.readOnly ? { readOnly: true as const } : {}),
    ...(field.canVary ? { canVary: true as const } : {}),
    ...(field.splitRows ? { splitRows: true as const } : {}),
    ...usedByOf(field.usedBy, refs),
    ...(field.default ? { default: templateDefaultOf(field, field.default) } : {}),
    ...(field.required ? { required: true as const } : {}),
    ...(variables ? { variables } : {}),
  }
}

/**
 * The book's id of project field `field` for book `bookId`: its own id when it is the project's own
 * (it goes up under it), its template id when it is this book's copy; undefined when it is another
 * book's.
 */
export function bookFieldId(field: PdfField | undefined, bookId: string): string | undefined {
  if (!field) return undefined
  if (!field.templateLink) return field.id
  return field.templateLink.bookId === bookId ? field.templateLink.templateId : undefined
}

/**
 * Project field `field` as the project holds it once book `bookId` has it under `templateId`: linked,
 * and each choice by the book's id it went up as.
 */
export const linkedField = (field: PdfField, bookId: string, templateId: string): PdfField => ({
  ...field,
  templateLink: { bookId, templateId },
  ...(field.choices
    ? {
        choices: field.choices.map((choice) => ({
          ...choice,
          templateId: choice.templateId ?? choice.id,
        })),
      }
    : {}),
})

/**
 * What of the project's fields goes up with a family (F15), by project field id: the fields it
 * names (`named`) that are the project's own or its edited copies of `book`'s, and the own fields
 * what their choices bring names, all the way down. A field of another book is listed in `leftOut`
 * by `templateFamily`, never here.
 */
function fieldsGoingUp(
  named: ReadonlySet<string>,
  fields: readonly PdfField[],
  book: TakeoffBookTemplate,
  refs: TemplateFieldRefs,
): PdfField[] {
  const out = new Map<string, PdfField>()
  const visit = (id: string) => {
    const field = fields.find((entry) => entry.id === id)
    if (!field || out.has(id) || bookFieldId(field, book.bookId) === undefined) return
    if (field.templateLink) {
      const held = book.template.fields?.find(
        (entry) => entry.id === field.templateLink!.templateId,
      )
      // A copy the project has not edited is the book's already.
      if (held && JSON.stringify(templateFieldOf(field, refs)) === JSON.stringify(held)) return
    }
    out.set(id, field)
    for (const choice of field.choices ?? []) Object.keys(choice.brings ?? {}).forEach(visit)
  }
  named.forEach(visit)
  return [...out.values()]
}

// ── A family as the book's ──────────────────────────────────────────────────────────────────

/**
 * The class record `held` in `book`'s terms (`PdfClassRecord` → `{ kind, id, name }`, by its id, else
 * found by code); null, listed in `leftOut`, when it is another book's or names no record of it.
 */
function templateClassRecord(
  family: string,
  held: PdfClassRecord,
  book: TakeoffBookTemplate,
  labels: Labels,
  leftOut: string[],
): TakeoffTemplateClassRecord | null {
  if (held.bookId !== book.bookId) {
    leftOut.push(`${family}: what its lines are classed as, from another cost book`)
    return null
  }
  const kind = held.assemblyCode ? 'assembly' : 'item'
  const code = held.assemblyCode ?? held.itemCode
  const listed =
    kind === 'assembly'
      ? labels?.assemblies.find((entry) => entry.code === held.assemblyCode)
      : labels?.items.find((entry) => entry.code === held.itemCode)
  const id = held.recordId ?? listed?.id
  if (!id || !code) {
    leftOut.push(`${family}: what its lines are classed as, not linked to ${book.bookName} yet`)
    return null
  }
  return { kind, id, name: code }
}

/**
 * Folder `folder` as a family of the book's tree; the refusal when it cannot be one. `named`, when
 * given, gathers the project field ids the family names (defaults, what the drawing reads) that
 * the book can take: `fieldsGoingUp` reads it.
 */
export function templateFamily(
  folder: PdfTakeoffFolder,
  folders: readonly PdfTakeoffFolder[],
  conditions: readonly PdfCondition[],
  fields: readonly PdfField[],
  book: TakeoffBookTemplate,
  labels: Labels,
  leftOut: string[],
  named: Set<string> = new Set(),
): TakeoffTemplateFamily | string {
  const given = folder.family ?? {}
  const kinds = new Set(
    conditions.filter((type) => type.folderId === folder.id).map((type) => type.kind),
  )
  const family: {
    -readonly [K in keyof TakeoffTemplateFamily]: TakeoffTemplateFamily[K]
  } = { id: folder.id, name: folder.name, families: [] }
  if (kinds.size === 1) family.drawnAs = conditionKindOf([...kinds][0]!)
  else if (given.drawnAs) family.drawnAs = given.drawnAs
  if (given.extra) family.extra = true
  if (given.classRecord) {
    const record = templateClassRecord(folder.name, given.classRecord, book, labels, leftOut)
    if (record) family.classRecord = record
  }
  /** The book's id of field `fieldId` the family names, or null (listed in `leftOut` as `what`). */
  const fieldIn = (fieldId: string, what: string): string | null => {
    if (isBuiltInFieldId(fieldId)) return fieldId
    const field = fields.find((entry) => entry.id === fieldId)
    const to = bookFieldId(field, book.bookId)
    if (to) {
      named.add(fieldId)
      return to
    }
    leftOut.push(
      field
        ? `${folder.name}: ${what} “${field.name}”, a field of another book`
        : `${folder.name}: ${what} a field no longer in the project`,
    )
    return null
  }
  const drawFrom = Object.entries(given.drawFrom ?? {}).flatMap(([key, fieldId]) => {
    const to = fieldId ? fieldIn(fieldId, 'what the drawing reads,') : null
    return to ? [[key, to] as const] : []
  })
  const rules: TakeoffTemplateRules = {
    ...(given.measureTo ? { measureTo: given.measureTo } : {}),
    ...(drawFrom.length ? { drawFrom: Object.fromEntries(drawFrom) } : {}),
  }
  if (Object.keys(rules).length) family.rules = rules
  for (const [key, label] of NOT_IN_TEMPLATE)
    if (given[key] !== undefined)
      leftOut.push(`${folder.name}: ${label}, which a template holds no field for`)
  // takeoff-hole-fields.md, HF6: a holes field of the family goes with it, as its formulas read it by
  // value (`[Hole area · Hole type: Blockout]`), and no default of the family need name it.
  for (const field of fields)
    if (isHoleField(field) && field.usedBy?.includes(folder.id)) named.add(field.id)
  const defaults: Record<string, TakeoffFieldDefault> = {}
  for (const [fieldId, value] of Object.entries(given.fieldDefaults ?? {})) {
    const to = fieldIn(fieldId, 'the default of')
    if (to)
      defaults[to] = templateDefaultOf(
        fields.find((field) => field.id === fieldId),
        value,
      )
  }
  if (Object.keys(defaults).length) family.fieldDefaults = defaults
  const varying = (given.fieldVaryingDefaults ?? []).flatMap(
    (fieldId) => fieldIn(fieldId, 'the Varies of') ?? [],
  )
  if (varying.length) family.fieldVaryingDefaults = varying
  const bar = (given.barFields ?? []).flatMap((fieldId) => fieldIn(fieldId, 'the bar of') ?? [])
  if (bar.length) family.barFields = bar
  const nested: TakeoffTemplateFamily[] = []
  for (const child of folders.filter((entry) => entry.parentId === folder.id)) {
    if (child.templateLink) {
      leftOut.push(`${child.name}: a family of a template already`)
      continue
    }
    const made = templateFamily(child, folders, conditions, fields, book, labels, leftOut, named)
    if (typeof made === 'string') return made
    nested.push(made)
  }
  family.families = nested
  return family
}

/** The book a family's place names: the nearest linked folder above it. */
const linkedAbove = (folders: readonly PdfTakeoffFolder[], folder: PdfTakeoffFolder) =>
  folderChain(folders, folder.parentId).find((entry) => entry.templateLink)?.templateLink

/** The book a family or field goes to: as asked, its place's, the project's only one; else the refusal. */
function bookIdFor(
  project: ProjectDocument,
  asked: string | undefined,
  placed: string | undefined,
): string | { refusal: string } {
  const picks = (project.takeoffTemplates ?? []).map((pick) => pick.bookId)
  const bookId = asked ?? placed ?? (picks.length === 1 ? picks[0] : undefined)
  if (bookId && picks.includes(bookId)) return bookId
  return {
    refusal: !picks.length
      ? 'Apply a cost book’s takeoff template to this project first: a family goes in a template the project uses.'
      : bookId
        ? 'This project does not use that book’s template.'
        : 'Say which book: this project uses several templates.',
  }
}

/**
 * How the book names what the project's folders and fields name, for book `bookId`: a folder of the
 * family going up (`coming`) by its own id, a linked folder of this book by its template id.
 */
function refsFor(
  folders: readonly PdfTakeoffFolder[],
  fields: readonly PdfField[],
  bookId: string,
  coming: ReadonlySet<string>,
): TemplateFieldRefs {
  return {
    field: (id) =>
      isBuiltInFieldId(id)
        ? id
        : bookFieldId(
            fields.find((entry) => entry.id === id),
            bookId,
          ),
    family: (id) => {
      if (coming.has(id)) return id
      const link = folders.find((entry) => entry.id === id)?.templateLink
      return link?.bookId === bookId ? link.templateId : undefined
    },
  }
}

/** Each family of `family`'s tree, as a link by folder id. */
const familyIds = (family: TakeoffTemplateFamily): string[] => [
  family.id,
  ...family.families.flatMap(familyIds),
]

/** What adding folder `folderId` to `book` does. Pure. */
export function planFamilyToBook(
  project: ProjectDocument,
  folderId: string,
  input: { book: TakeoffBookTemplate; labels?: Labels; parentId?: string | undefined },
): FamilyToBookPlan {
  const { book, labels } = input
  const setup = projectTakeoffOf(project).conditions
  const folders = setup?.folders ?? []
  const fields = projectFields(project)
  const folder = folders.find((entry) => entry.id === folderId)
  const places = templateTreeRows(book.template).map((row) => ({ id: row.id, name: row.name }))
  const head = {
    bookId: book.bookId,
    bookName: book.bookName,
    places,
    familyName: folder?.name ?? '',
    leftOut: [] as string[],
  }
  const refused = (refusal: string): FamilyToBookPlan => ({ ...head, refusal })
  if (!folder) return refused('This family is in this PDF only: bring it into the project first.')
  if (folder.templateLink) return refused(`“${folder.name}” is a family of the book already.`)
  if (!familyGivesValues(folder))
    return refused(`“${folder.name}” gives nothing yet: give it a field default first.`)
  const above = linkedAbove(folders, folder)
  const parentId = input.parentId ?? (above?.bookId === book.bookId ? above.templateId : undefined)
  const parent = places.find((place) => place.id === parentId)
  if (!parent) return refused(`Say which tab of ${book.bookName} it goes in.`)
  const named = new Set<string>()
  const family = templateFamily(
    folder,
    folders,
    setup?.conditions ?? [],
    fields,
    book,
    labels,
    head.leftOut,
    named,
  )
  if (typeof family === 'string') return refused(family)
  const refs = refsFor(folders, fields, book.bookId, new Set(familyIds(family)))
  const going = fieldsGoingUp(named, fields, book, refs).map((field) =>
    templateFieldOf(field, refs),
  )
  return {
    ...head,
    refusal: null,
    parent,
    addition: {
      id: family.id,
      parentId: parent.id,
      family,
      ...(going.length ? { fields: going } : {}),
    },
  }
}

/** What running needs: the project's history, and the book through the link. */
export interface FamilyToBookRun {
  editor: Pick<SetEditor, 'read' | 'edit'>
  link(): Promise<Pick<
    EstimateLinkSource,
    'takeoffBookTemplate' | 'takeoffAddFamily' | 'books'
  > | null> | null
}

export interface FamilyToBookRequest {
  folderId: string
  bookId?: string | undefined
  /** The group or family it goes in; absent: the one it sits in. */
  parentId?: string | undefined
  note?: string | undefined
}

const NO_BOOK: FamilyToBookPlan = {
  refusal: 'That cost book could not be read.',
  places: [],
  familyName: '',
  leftOut: [],
}

async function planOf(
  run: FamilyToBookRun,
  projectId: string,
  request: FamilyToBookRequest,
): Promise<FamilyToBookPlan> {
  const project = await run.editor.read(projectId)
  const setup = projectTakeoffOf(project).conditions
  const folders = setup?.folders ?? []
  const folder = folders.find((entry) => entry.id === request.folderId)
  if (!folder)
    return {
      ...NO_BOOK,
      refusal: 'This family is in this PDF only: bring it into the project first.',
    }
  const bookId = bookIdFor(project, request.bookId, linkedAbove(folders, folder)?.bookId)
  if (typeof bookId !== 'string')
    return { ...NO_BOOK, refusal: bookId.refusal, familyName: folder.name }
  const link = await run.link()
  const book = await link?.takeoffBookTemplate?.(bookId).catch(() => null)
  if (!book) return { ...NO_BOOK, familyName: folder.name }
  const books = await link?.books().catch(() => [])
  return planFamilyToBook(project, request.folderId, {
    book,
    labels: books?.find((entry) => entry.documentId === bookId),
    parentId: request.parentId,
  })
}

/** What adding it would do, changing nothing. */
export async function previewFamilyToBook(
  run: FamilyToBookRun,
  projectId: string,
  request: FamilyToBookRequest,
): Promise<FamilyToBookPreview> {
  const { addition: _addition, ...preview } = await planOf(run, projectId, request)
  return preview
}

/** What became of it: added and linked, or sent to the book's editors. */
export type FamilyToBookOutcome =
  | { status: 'added'; bookName: string; leftOut: readonly string[]; label: string }
  | { status: 'requested'; bookName: string; requestId: string; leftOut: readonly string[] }
  | { refusal: string }

/**
 * `project` with fields `linked` (project field id → the book's id it went up under) linked to book
 * `bookId`, and folders `folderIds` linked by their own ids; the refusal when the setup is unread.
 */
/**
 * `folder` holding the Drawn as its family went up with, which it can work out from its conditions
 * while the book's family saves it, so the next revision lists no change (`template-changes.ts`).
 */
export const folderWithDrawnAs = (
  folder: PdfTakeoffFolder,
  entry: Pick<TakeoffTemplateFamily, 'drawnAs'> | undefined,
): PdfTakeoffFolder =>
  !entry?.drawnAs || folder.family?.drawnAs === entry.drawnAs
    ? folder
    : { ...folder, family: { ...folder.family, drawnAs: entry.drawnAs } }

/** `family` and those under it, by id: each one's folder has that id (see the module comment). */
function familyEntries(family: TakeoffTemplateFamily | undefined) {
  const entries = new Map<string, TakeoffTemplateFamily>()
  const walk = (entry: TakeoffTemplateFamily) => {
    entries.set(entry.id, entry)
    entry.families.forEach(walk)
  }
  if (family) walk(family)
  return entries
}

function projectWithLinks(
  project: ProjectDocument,
  bookId: string,
  folderIds: ReadonlySet<string>,
  linked: ReadonlyMap<string, string>,
  family?: TakeoffTemplateFamily,
): ProjectDocument | string {
  const setup = projectTakeoffOf(project)
  const conditions = setup.conditions
  if (folderIds.size && !conditions) return 'The project’s conditions could not be read.'
  const entries = familyEntries(family)
  const fields = (setup.fields ?? []).map((field) => {
    const templateId = linked.get(field.id)
    return templateId ? linkedField(field, bookId, templateId) : field
  })
  return reviseProjectDocument(project, (draft) => {
    draft.takeoff = {
      ...draft.takeoff,
      ...(conditions && folderIds.size
        ? {
            conditions: {
              ...conditions,
              folders: conditions.folders.map((folder) =>
                folderIds.has(folder.id)
                  ? {
                      ...folderWithDrawnAs(folder, entries.get(folder.id)),
                      templateLink: { bookId, templateId: folder.id },
                    }
                  : folder,
              ),
            },
          }
        : {}),
      ...(linked.size ? { fields } : {}),
    }
  })
}

/** Project field id → the book's id it goes up under, for the fields of `addition`. */
function fieldLinksOf(
  project: ProjectDocument,
  bookId: string,
  going: readonly TakeoffTemplateField[],
): Map<string, string> {
  const ids = new Set(going.map((field) => field.id))
  return new Map(
    projectFields(project).flatMap((field) => {
      const to = bookFieldId(field, bookId)
      return to && ids.has(to) ? [[field.id, to] as const] : []
    }),
  )
}

/**
 * Adds it: the book first, then one step of the project's history giving the family, and the fields
 * that went up with it, their links. The book's copy is not undone by that step: a person removes
 * it on the Takeoff template tab.
 */
export async function addFamilyToBook(
  run: FamilyToBookRun,
  projectId: string,
  request: FamilyToBookRequest,
): Promise<FamilyToBookOutcome> {
  const plan = await planOf(run, projectId, request)
  if (plan.refusal || !plan.addition || !plan.bookId)
    return { refusal: plan.refusal ?? NO_BOOK.refusal! }
  const link = await run.link()
  if (!link?.takeoffAddFamily) return { refusal: 'Cost books cannot be changed here.' }
  const addition = plan.addition
  const landed = await link.takeoffAddFamily({
    bookId: plan.bookId,
    addition,
    ...(request.note?.trim() ? { note: request.note.trim() } : {}),
  })
  if ('refusal' in landed) return landed
  if (landed.status === 'requested')
    return {
      status: 'requested',
      bookName: landed.bookName,
      requestId: landed.requestId,
      leftOut: plan.leftOut,
    }
  const bookId = plan.bookId
  const ids = new Set(familyIds(addition.family))
  const label = `Add ${plan.familyName} to ${landed.bookName}`
  const outcome = await run.editor.edit(projectId, label, (project) =>
    projectWithLinks(
      project,
      bookId,
      ids,
      fieldLinksOf(project, bookId, addition.fields ?? []),
      addition.family,
    ),
  )
  if (!outcome.ok) return { refusal: outcome.reason }
  return { status: 'added', bookName: landed.bookName, leftOut: plan.leftOut, label }
}

// ── Add a field to the book (F15) ───────────────────────────────────────────────────────────

/** What Add a field to the book would do. */
export interface FieldToBookPreview {
  refusal: string | null
  bookId?: string
  bookName?: string
  fieldName: string
  /** The book has this field already: its copy takes the project's edits. */
  replaces?: boolean
}

interface FieldToBookPlan extends FieldToBookPreview {
  field?: TakeoffTemplateField
}

/**
 * What adding project field `fieldId` to `book` does (F15): the project's own field goes up under
 * its id; the project's copy of one of this book's goes up under its template id, its edits taking
 * the book's place. Refused: a built-in field, one of another book's, an unedited copy. Pure.
 */
export function planFieldToBook(
  project: ProjectDocument,
  fieldId: string,
  input: { book: TakeoffBookTemplate },
): FieldToBookPlan {
  const { book } = input
  const field = projectFields(project).find((entry) => entry.id === fieldId)
  const head = { bookId: book.bookId, bookName: book.bookName, fieldName: field?.name ?? '' }
  const refused = (refusal: string): FieldToBookPlan => ({ ...head, refusal })
  if (isBuiltInFieldId(fieldId))
    return refused('A measure or Repeat is built in: every book has it already.')
  if (!field) return refused('This field is in this PDF only: bring it into the project first.')
  const to = bookFieldId(field, book.bookId)
  if (!to) return refused(`“${field.name}” is a field of another cost book.`)
  const folders = projectTakeoffOf(project).conditions?.folders ?? []
  const made = templateFieldOf(
    field,
    refsFor(folders, projectFields(project), book.bookId, new Set()),
  )
  const held = book.template.fields?.find((entry) => entry.id === to)
  if (held && JSON.stringify(held) === JSON.stringify(made))
    return refused(`${book.bookName} has “${field.name}” as it is here already.`)
  return { ...head, refusal: null, ...(held ? { replaces: true } : {}), field: made }
}

/** What running needs: the project's history, and the book's template edit through the link. */
export interface FieldToBookRun {
  editor: Pick<SetEditor, 'read' | 'edit'>
  link(): Promise<Pick<
    EstimateLinkSource,
    'takeoffBookTemplate' | 'takeoffEditTemplate'
  > | null> | null
}

export interface FieldToBookRequest {
  fieldId: string
  bookId?: string | undefined
  note?: string | undefined
}

async function fieldPlanOf(
  run: FieldToBookRun,
  projectId: string,
  request: FieldToBookRequest,
): Promise<FieldToBookPlan> {
  const project = await run.editor.read(projectId)
  const field = projectFields(project).find((entry) => entry.id === request.fieldId)
  const fieldName = field?.name ?? ''
  const bookId = bookIdFor(project, request.bookId, field?.templateLink?.bookId)
  if (typeof bookId !== 'string') return { refusal: bookId.refusal, fieldName }
  const book = await (await run.link())?.takeoffBookTemplate?.(bookId).catch(() => null)
  if (!book) return { refusal: NO_BOOK.refusal, fieldName }
  return planFieldToBook(project, request.fieldId, { book })
}

/** What adding the field would do, changing nothing. */
export async function previewFieldToBook(
  run: FieldToBookRun,
  projectId: string,
  request: FieldToBookRequest,
): Promise<FieldToBookPreview> {
  const { field: _field, ...preview } = await fieldPlanOf(run, projectId, request)
  return preview
}

/** What became of it: in the book and linked, or sent to the book's editors. */
export type FieldToBookOutcome =
  | { status: 'added'; bookName: string; label: string }
  | { status: 'requested'; bookName: string; requestId: string }
  | { refusal: string }

/**
 * Adds it (F15): the book first, by the template screen's own edit (`addFieldFromProject`), then one
 * step of the project's history linking its field. A book that takes requests (ED8) gets one, and
 * the project stays as it was until the template is applied again (`planTakeoffTemplate` adopts it
 * by id).
 */
export async function addFieldToBook(
  run: FieldToBookRun,
  projectId: string,
  request: FieldToBookRequest,
): Promise<FieldToBookOutcome> {
  const plan = await fieldPlanOf(run, projectId, request)
  if (plan.refusal || !plan.field || !plan.bookId)
    return { refusal: plan.refusal ?? NO_BOOK.refusal! }
  const link = await run.link()
  if (!link?.takeoffEditTemplate) return { refusal: 'Cost books cannot be changed here.' }
  const landed = await link.takeoffEditTemplate({
    bookId: plan.bookId,
    edit: addFieldFromProject(plan.field),
    ...(request.note?.trim() ? { note: request.note.trim() } : {}),
  })
  if ('refusal' in landed) return landed
  if (landed.status === 'requested')
    return { status: 'requested', bookName: landed.bookName, requestId: landed.requestId }
  const { bookId, field } = plan
  const label = `Add ${plan.fieldName} to ${landed.bookName}`
  const outcome = await run.editor.edit(projectId, label, (project) =>
    projectWithLinks(project, bookId, new Set(), new Map([[request.fieldId, field.id]])),
  )
  if (!outcome.ok) return { refusal: outcome.reason }
  return { status: 'added', bookName: landed.bookName, label }
}
