/**
 * Create a template from this project. The project's folders become a template with the job taken
 * out, stored on a cost book (WB19 holds for storage): a top folder is a tab, what it holds its
 * families, and the project's own fields go across with their choices: each under its own id, which
 * is what the project's copy is then linked by.
 *
 * **What a family takes.** A folder's family goes across as Add to the book takes one
 * (`add-family-to-book.ts`): its class record (WE30) and Extras mark (WE23) with its defaults; a
 * family gives no pricing (WE8). A plain folder gives how its conditions are drawn (a field's Used
 * by says which families use it, U1, and a size is the job's, WB20, WB77). What cannot go is
 * listed: a class record of another book, a field of another book a family names.
 * A top folder holding conditions itself becomes a family under a tab of its name, as a tab prices
 * nothing. Conditions in no folder are gathered by how they are drawn under a tab, Other.
 *
 * **The project afterwards.** It reads as having applied that template, in one step of its history:
 * each folder keeps its id as the family's template id, a family's setup lands on its folder, and
 * its conditions take it by the move that keeps their sizes (WB69), so no quantity changes. Then the
 * ordinary apply adds what the project still lacks and records the pick. The book is not undone by
 * that step: a person removes it on the Takeoff template tab, as with Add to the book. A book that
 * takes requests (ED8) gets one, and the project stays as it was.
 *
 * What a template gave the project stays out: it is on its own book already. A copy of this book's
 * field is named by its template id; one of another book's is left out, listed.
 */
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import type { SetEditor } from '../../persistence/set-editor'
import type {
  TemplateFromProjectOutcome,
  TemplateFromProjectPreview,
  TemplateFromProjectTarget,
} from '../../platform/project-mode'
import type { EstimateLinkSource } from '../../shell/estimate-link'
import {
  EMPTY_TAKEOFF_TEMPLATE,
  type TakeoffBookTemplate,
  type TakeoffTemplateFamily,
  type TakeoffTemplateGroup,
} from '../../takeoff/contract/template'
import {
  addFromProject,
  addGroup,
  type TemplateFromProject,
} from '../../takeoff/contract/template-edits'
import { familyGivesValues } from '../model/condition-family'
import { isDefaultMeasurementType } from '../model/measurement-type'
import {
  CONDITION_KIND_NAMES,
  conditionKindOf,
  isTakeoffKind,
  type PdfConditionKind,
  type PdfTakeoffFolder,
} from '../model/takeoff'
import { isBuiltInFieldId, type PdfField } from '../model/field'
import { projectWithFamilyMove } from '../takeoff/workbook-family-moves'
import {
  bookFieldId,
  folderWithDrawnAs,
  linkedField,
  templateFamily,
  templateFieldOf,
  type FamilyLabels,
} from './add-family-to-book'
import { familyOf, fieldMapOf, planTakeoffTemplate } from './apply-takeoff-template'

export { templateFieldOf } from './add-family-to-book'
import { projectTakeoffOf } from './takeoff-setup'

const fold = (text: string | undefined) => (text ?? '').trim().toLowerCase()

export const OTHER_TAB = 'Other'

/** The folders and fields a landed template links back to, and how a tab was made. */
interface TemplateLinks {
  /** A tab made around a top folder that is a family: its id, by that folder's. */
  wrapped: ReadonlyMap<string, string>
  /** Plain folders that gave a family, so their conditions take it. */
  derived: ReadonlySet<string>
  /** The project's own fields that went across, by id (each its own template id). */
  fields: readonly string[]
}

export interface TemplateFromProjectPlan extends TemplateFromProjectPreview {
  made: TemplateFromProject | null
  links: TemplateLinks | null
}

/** What making `book`'s template of `project` does. Pure. */
export function planTemplateFromProject(
  project: ProjectDocument,
  input: {
    book: TakeoffBookTemplate
    labels: FamilyLabels
    picked: readonly TakeoffBookTemplate[]
    newId(): string
  },
): TemplateFromProjectPlan {
  const { book, labels, picked, newId } = input
  const head = { bookName: book.bookName, tabs: 0, families: 0, fields: 0, leftOut: [] }
  const refused = (refusal: string): TemplateFromProjectPlan => ({
    ...head,
    refusal,
    made: null,
    links: null,
  })
  const rival =
    fold(book.trade) &&
    picked.find((other) => other.bookId !== book.bookId && fold(other.trade) === fold(book.trade))
  if (rival)
    return refused(
      `This project already uses ${rival.bookName} for ${book.trade?.trim()}: one template per trade.`,
    )
  const setup = projectTakeoffOf(project)
  const held = setup.conditions?.folders ?? []
  const leftOut: string[] = []
  const conditions = (setup.conditions?.conditions ?? []).filter(
    (type) => isTakeoffKind(type.kind) && !isDefaultMeasurementType(type),
  )
  // WE8: a plain folder's conditions share no pricing to give it, so no plain folder gives a family
  // of its own: the set stays empty.
  const derived = new Set<string>()
  // The project's own fields go across under their ids; a copy of this book's goes by its link.
  const fields = setup.fields ?? []
  const own = fields.filter((field) => !field.templateLink && !isBuiltInFieldId(field.id))
  const folders = held
  const familyOfFolder = (folder: PdfTakeoffFolder) =>
    templateFamily(folder, folders, conditions, fields, book, labels, leftOut)
  const wrapped = new Map<string, string>()
  const groups: TakeoffTemplateGroup[] = []
  const blankGroup = (id: string, name: string) =>
    addGroup(id, name)(EMPTY_TAKEOFF_TEMPLATE).groups[0]!
  for (const root of folders.filter((folder) => folder.parentId === null)) {
    if (root.templateLink) {
      leftOut.push(`${root.name}: it came from a template, on its own book already`)
      continue
    }
    const holds = familyGivesValues(root) || conditions.some((type) => type.folderId === root.id)
    const families = holds
      ? [root]
      : folders.filter((folder) => folder.parentId === root.id && !folder.templateLink)
    const made: TakeoffTemplateFamily[] = []
    for (const folder of families) {
      const family = familyOfFolder(folder)
      if (typeof family === 'string') return refused(family)
      made.push(family)
    }
    const id = holds ? newId() : root.id
    if (holds) wrapped.set(root.id, id)
    groups.push({ ...blankGroup(id, root.name), families: made })
  }
  // In no folder: a tab of what is drawn, by kind, as a condition is not a template's.
  const known = new Set(folders.map((folder) => folder.id))
  const loose = new Set<PdfConditionKind>()
  for (const type of conditions)
    if (!type.folderId || !known.has(type.folderId))
      if (isTakeoffKind(type.kind)) loose.add(conditionKindOf(type.kind))
  if (loose.size)
    groups.push({
      ...blankGroup(
        newId(),
        groups.some((g) => fold(g.name) === 'other') ? `${OTHER_TAB} 2` : OTHER_TAB,
      ),
      families: [...loose].map((drawnAs) => ({
        id: newId(),
        name: CONDITION_KIND_NAMES[drawnAs],
        drawnAs,
        families: [],
      })),
    })
  if (!groups.length && !own.length)
    return refused('There is nothing of this project’s own to make a template of.')
  const count = (list: readonly TakeoffTemplateFamily[]): number =>
    list.reduce((sum, entry) => sum + 1 + count(entry.families), 0)
  const inTree = new Set<string>()
  const visit = (list: readonly TakeoffTemplateFamily[]) => {
    for (const entry of list) {
      inTree.add(entry.id)
      visit(entry.families)
    }
  }
  for (const group of groups) {
    inTree.add(group.id)
    visit(group.families)
  }
  const refs = {
    field: (id: string) =>
      isBuiltInFieldId(id)
        ? id
        : bookFieldId(
            fields.find((entry) => entry.id === id),
            book.bookId,
          ),
    family: (id: string) => {
      if (inTree.has(id)) return id
      const link = held.find((folder) => folder.id === id)?.templateLink
      return link?.bookId === book.bookId ? link.templateId : undefined
    },
  }
  const madeFields = own.map((field) => {
    const made = templateFieldOf(field, refs)
    // U1, TK28: a folder keeps its id as the template's, so the list holds; one that stayed out goes.
    if ((made.usedBy?.length ?? 0) !== (field.usedBy?.length ?? 0))
      leftOut.push(`${field.name}: the families it is used by that are not in this template`)
    return made
  })
  return {
    ...head,
    refusal: null,
    tabs: groups.length,
    families: groups.reduce((sum, group) => sum + count(group.families), 0),
    fields: own.length,
    leftOut,
    made: { groups, fields: madeFields },
    links: { wrapped, derived, fields: own.map((field) => field.id) },
  }
}

/** The project as `book`, now holding the plan, leaves it; the refusal when it cannot be. Pure. */
function projectWithTemplate(
  project: ProjectDocument,
  plan: TemplateFromProjectPlan,
  book: TakeoffBookTemplate,
  labels: FamilyLabels,
  picked: readonly TakeoffBookTemplate[],
  newId: () => string,
): ProjectDocument | string {
  const { made, links } = plan
  const setup = projectTakeoffOf(project)
  if (!made || !links || !setup.conditions) return plan.refusal ?? 'Nothing to make.'
  const { bookId } = book
  const link = (templateId: string) => ({ bookId, templateId })
  const fields: PdfField[] = (setup.fields ?? []).map((field) =>
    links.fields.includes(field.id) ? linkedField(field, bookId, field.id) : field,
  )
  const copies = fieldMapOf(fields, bookId)
  const inBook = new Map<string, TakeoffTemplateFamily>()
  const walk = (list: readonly TakeoffTemplateFamily[]) => {
    for (const entry of list) {
      inBook.set(entry.id, entry)
      walk(entry.families)
    }
  }
  for (const group of book.template.groups) walk(group.families)
  const tabs = new Set(made.groups.map((group) => group.id))
  // The folders each tab and family came from, by id, with the tabs made around a family.
  const folders: PdfTakeoffFolder[] = []
  for (const folder of setup.conditions.folders) {
    const entry = inBook.get(folder.id)
    if (tabs.has(folder.id)) {
      folders.push({ ...folder, templateLink: link(folder.id) })
      continue
    }
    if (!entry) {
      folders.push(folder)
      continue
    }
    const tab = links.wrapped.get(folder.id)
    if (tab)
      folders.push({
        id: newId(),
        name: folder.name,
        parentId: null,
        order: folder.order,
        templateLink: link(tab),
      })
    const family = links.derived.has(folder.id) ? familyOf(entry, book, copies) : undefined
    folders.push({
      ...folderWithDrawnAs(family ? { ...folder, family } : folder, entry),
      ...(tab ? { parentId: folders.at(-1)!.id, order: 0 } : {}),
      templateLink: link(folder.id),
    })
  }
  const taking = setup.conditions.conditions.filter(
    (type) => type.folderId && links.derived.has(type.folderId),
  )
  // Out of the folder for the moment: a move takes conditions of no family, and this one has one.
  let next = reviseProjectDocument(project, (draft) => {
    draft.takeoff = {
      ...draft.takeoff,
      conditions: {
        folders,
        conditions: setup.conditions!.conditions.map((type) =>
          taking.includes(type) ? { ...type, folderId: null } : type,
        ),
      },
      ...(fields.length ? { fields } : {}),
    }
  })
  for (const folderId of links.derived) {
    const ids = taking.filter((type) => type.folderId === folderId).map((type) => type.id)
    if (!ids.length) continue
    const moved = projectWithFamilyMove(next, ids, folderId)
    if (typeof moved === 'string') return moved
    next = moved.next
  }
  const applied = planTakeoffTemplate(next, { book, labels: labels ?? null, picked, newId })
  return applied.refusal ?? applied.next
}

export interface TemplateFromProjectRun {
  editor: Pick<SetEditor, 'read' | 'edit'>
  link(): Promise<Pick<
    EstimateLinkSource,
    'takeoffBookTemplate' | 'takeoffEditTemplate' | 'takeoffNewBook' | 'books'
  > | null> | null
  /** A new book goes where the project is: a workspace project holds its workspace's books. */
  placeBook?(projectId: string, bookId: string): Promise<void>
}

const NOT_READ = 'That cost book could not be read.'

const planInputs = async (
  run: TemplateFromProjectRun,
  project: ProjectDocument,
  bookId: string,
): Promise<{ labels: FamilyLabels; picked: TakeoffBookTemplate[] }> => {
  const link = await run.link()
  const books = await link?.books().catch(() => [])
  const others = await Promise.all(
    (project.takeoffTemplates ?? [])
      .filter((pick) => pick.bookId !== bookId)
      .map((pick) => link?.takeoffBookTemplate?.(pick.bookId).catch(() => null) ?? null),
  )
  return {
    labels: books?.find((entry) => entry.documentId === bookId),
    picked: others.filter((other) => other !== null),
  }
}

/** What it would do, changing nothing; `bookId` absent: a new book, with `bookName`. */
export async function previewTemplateFromProject(
  run: TemplateFromProjectRun,
  projectId: string,
  target: { bookId?: string; bookName: string; trade?: string },
): Promise<TemplateFromProjectPreview> {
  const project = await run.editor.read(projectId)
  const { bookId, bookName, trade } = target
  const book = bookId
    ? await (await run.link())?.takeoffBookTemplate?.(bookId).catch(() => null)
    : ({
        bookId: '',
        bookName,
        ...(trade ? { trade } : {}),
        revision: '',
        template: EMPTY_TAKEOFF_TEMPLATE,
      } satisfies TakeoffBookTemplate)
  if (!book) return { refusal: NOT_READ, bookName, tabs: 0, families: 0, fields: 0, leftOut: [] }
  const {
    made: _made,
    links: _links,
    ...preview
  } = planTemplateFromProject(project, {
    book,
    ...(await planInputs(run, project, book.bookId)),
    newId: () => crypto.randomUUID(),
  })
  return preview
}

/** The template on the book first, then one step of the project's history (see the top). */
export async function templateFromProject(
  run: TemplateFromProjectRun,
  projectId: string,
  target: TemplateFromProjectTarget,
): Promise<TemplateFromProjectOutcome> {
  const link = await run.link()
  if (!link?.takeoffEditTemplate) return { refusal: 'Cost books cannot be changed here.' }
  let bookId = target.bookId
  if (!bookId) {
    if (!link.takeoffNewBook || !target.newBook)
      return { refusal: 'Cost books cannot be changed here.' }
    // Before the book: a refusal leaves no empty book behind.
    const { refusal } = await previewTemplateFromProject(run, projectId, {
      bookName: target.newBook.name,
      ...(target.newBook.trade ? { trade: target.newBook.trade } : {}),
    })
    if (refusal) return { refusal }
    const made = await link.takeoffNewBook(target.newBook)
    if ('refusal' in made) return made
    bookId = made.bookId
    try {
      await run.placeBook?.(projectId, bookId)
    } catch (error) {
      return { refusal: error instanceof Error ? error.message : String(error) }
    }
  }
  const read = await link.takeoffBookTemplate?.(bookId).catch(() => null)
  if (!read) return { refusal: NOT_READ }
  const project = await run.editor.read(projectId)
  const inputs = await planInputs(run, project, bookId)
  const newId = () => crypto.randomUUID()
  const plan = planTemplateFromProject(project, { book: read, ...inputs, newId })
  if (plan.refusal || !plan.made) return { refusal: plan.refusal ?? NOT_READ }
  const landed = await link.takeoffEditTemplate({
    bookId,
    edit: addFromProject(plan.made),
    ...(target.note?.trim() ? { note: target.note.trim() } : {}),
  })
  if ('refusal' in landed) return landed
  if (landed.status === 'requested')
    return {
      status: 'requested',
      bookName: landed.bookName,
      requestId: landed.requestId,
      leftOut: plan.leftOut,
    }
  const stored = await link.takeoffBookTemplate?.(bookId).catch(() => null)
  if (!stored) return { refusal: NOT_READ }
  const label = `Make ${landed.bookName} template from this project`
  const outcome = await run.editor.edit(projectId, label, (current) =>
    projectWithTemplate(current, plan, stored, inputs.labels, inputs.picked, newId),
  )
  if (!outcome.ok) return { refusal: outcome.reason }
  return { status: 'made', bookId, bookName: landed.bookName, leftOut: plan.leftOut, label }
}
