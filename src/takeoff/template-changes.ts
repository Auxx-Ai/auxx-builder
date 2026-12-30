/**
 * Template changes. Tabs, columns and layout are read live from the book, so nothing here touches
 * them and they need no accepting. What can change a price waits: this compares a book's template
 * with the project's own copy and lists what differs, and an accepted change is written on the
 * copy.
 *
 * **What is listed.** Only what a project holds a copy of and a book can move:
 *
 * - A family's setup, when the book has moved on from the revision the project last accepted. The
 *   revision is only a gate: the comparison is by content, so a column's change lists nothing, and
 *   a family added from the project, whose copy came from this folder, lists nothing though its
 *   revision was left behind. The project saves no base, so an edit made to the copy after the book
 *   moved reads as a change, and accepting replaces it (as `WB-8`'s book changes do).
 *
 * A field's, a choice's and a total's changes are the PDF side's (`src/pdf/project/template-changes.ts`).
 * The category sets' property defaults and values listed here went with cost book 37.
 *
 * **What is the project's own.** A reference to a field that is not this book's never reaches the book
 * (`add-family-to-book.ts`, "leftOut"). A family gives no pricing (WE8): what it gives is Drawn as,
 * its rules, whether it is an Extras family (WE23) and the record its lines are classed as (WE30),
 * compared by code, since a project resolves the id as it goes. A family the book no longer holds stays, and a
 * family or field the book gained lands through Apply, which adds what is missing. A rename or a move
 * in the tree moves no price: tabs read the book.
 *
 * Pure and structural: the PDF app's types stay on its side (`src/pdf/project/template-changes.ts`),
 * which gives a family's copy as a project would hold it.
 */
import type { TakeoffBookTemplate, TakeoffTemplateFamily } from './contract/template'

/** A family's fields a template gives; everything else on a project's copy stays as it is. */
export const TEMPLATE_FAMILY_FIELDS = [
  'drawnAs',
  'extra',
  'classRecord',
  'measureTo',
  'drawFrom',
] as const
export type TemplateFamilyField = (typeof TEMPLATE_FAMILY_FIELDS)[number]

const FIELD_LABELS: Readonly<Record<TemplateFamilyField, string>> = {
  drawnAs: 'Drawn as',
  extra: 'Extras',
  classRecord: 'Classed as',
  measureTo: 'Measure to',
  drawFrom: 'Draw from',
}

/** A class record as a project's copy saves it (`PdfClassRecord`). */
export interface TemplateCopyClassRecord {
  bookId: string
  assemblyCode?: string
  itemCode?: string
  recordId?: string
}

/**
 * A family as a project's copy saves it, with what a template has no field for. Its fields'
 * defaults (`fieldDefaults`) are compared on the PDF side (`src/pdf/project/template-changes.ts`).
 */
export interface TemplateCopyFamily {
  drawnAs?: string
  extra?: true
  classRecord?: TemplateCopyClassRecord
  measureTo?: string
  drawFrom?: unknown
}

type Link = { bookId: string; templateId: string }

export interface TemplateCopyFolder {
  id: string
  name: string
  parentId: string | null
  templateLink?: Link
  family?: TemplateCopyFamily
}

/** What differs between a book's template and the project's copy, to accept. */
export interface TemplateChange {
  /** Stable while the change stands: `template:<book>:<what>:<template id>:<book revision>`. */
  key: string
  bookId: string
  bookName: string
  bookRevision: string
  /** `field`, `choice`, `total`: a field's, a choice's or a total's (the PDF side's). */
  kind: 'family' | 'field' | 'choice' | 'total'
  /** The template's id of the family, field, choice or total. */
  templateId: string
  /** "Decks › Topping", as a list shows it. */
  name: string
  /** What changes, in words. */
  what: string
}

/** What the comparison reads of one picked book. */
export interface TemplateCompareInput<Folder extends TemplateCopyFolder> {
  book: TakeoffBookTemplate
  /** The revision the project last accepted (`takeoffTemplates[].revision`). */
  accepted: string
  folders: readonly Folder[]
  /** Template family `entry` as the project would hold it, or undefined when it gives nothing. */
  familyCopy(entry: TakeoffTemplateFamily): TemplateCopyFamily | undefined
}

/** Structural equality of saved values; absent and `undefined` are equal, key order is not read. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((entry, at) => same(entry, other[at]))
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)]))
    if (!same(x[key], y[key])) return false
  return true
}

const filled = <T extends object>(value: T | undefined): T | undefined =>
  value && Object.keys(value).length ? value : undefined

/** A class record as compared: by code, since a project resolves its id as it goes. */
function classShape(record: TemplateCopyClassRecord | undefined) {
  if (!record) return undefined
  return { bookId: record.bookId, assemblyCode: record.assemblyCode, itemCode: record.itemCode }
}

function fieldShape(family: TemplateCopyFamily, field: TemplateFamilyField) {
  return field === 'classRecord' ? classShape(family.classRecord) : family[field]
}

/** The fields where the copy differs from the book's. */
function familyDiff(held: TemplateCopyFamily, wanted: TemplateCopyFamily) {
  return TEMPLATE_FAMILY_FIELDS.filter(
    (field) => !same(fieldShape(held, field), fieldShape(wanted, field)),
  )
}

/** `held` with `fields` taken from `wanted`; undefined when empty. */
function mergedFamily(
  held: TemplateCopyFamily,
  wanted: TemplateCopyFamily,
  fields: readonly TemplateFamilyField[],
): TemplateCopyFamily | undefined {
  const next: Record<string, unknown> = { ...held }
  for (const field of fields) {
    const value = wanted[field]
    if (value === undefined) delete next[field]
    else next[field] = value
  }
  return filled(next as TemplateCopyFamily)
}

const familiesOf = (list: readonly TakeoffTemplateFamily[]): TakeoffTemplateFamily[] =>
  list.flatMap((entry) => [entry, ...familiesOf(entry.families)])

const isLinked = (held: { templateLink?: Link }, bookId: string, templateId: string) =>
  held.templateLink?.bookId === bookId && held.templateLink.templateId === templateId

/** What one step of the walk found: the change, and how to write it. */
interface Found<F> {
  change: TemplateChange
  folder: (folder: F) => F
  targetId: string
}

function pathOf(folders: readonly TemplateCopyFolder[], folder: TemplateCopyFolder): string {
  const names = [folder.name]
  const seen = new Set([folder.id])
  let parent = folder.parentId
  while (parent && !seen.has(parent)) {
    seen.add(parent)
    const above = folders.find((entry) => entry.id === parent)
    if (!above) break
    names.unshift(above.name)
    parent = above.parentId
  }
  return names.join(' › ')
}

function walk<F extends TemplateCopyFolder>(input: TemplateCompareInput<F>): Found<F>[] {
  const { book, folders } = input
  const found: Found<F>[] = []
  const head = (kind: TemplateChange['kind'], templateId: string, name: string, what: string) => ({
    key: `template:${book.bookId}:${kind}:${templateId}:${book.revision}`,
    bookId: book.bookId,
    bookName: book.bookName,
    bookRevision: book.revision,
    kind,
    templateId,
    name,
    what,
  })
  if (book.revision !== input.accepted) {
    for (const entry of book.template.groups.flatMap((group) => familiesOf(group.families))) {
      const folder = folders.find((held) => isLinked(held, book.bookId, entry.id))
      if (!folder) continue
      const held = folder.family ?? {}
      const wanted = input.familyCopy(entry) ?? {}
      const fields = familyDiff(held, wanted)
      if (!fields.length) continue
      found.push({
        change: head(
          'family',
          entry.id,
          pathOf(folders, folder),
          fields.map((field) => FIELD_LABELS[field]).join(', '),
        ),
        targetId: folder.id,
        folder: (current) => {
          const { family: _family, ...rest } = current
          const family = mergedFamily(current.family ?? {}, wanted, fields)
          return { ...rest, ...(family ? { family } : {}) } as F
        },
      })
    }
  }
  return found
}

/** What differs between `input.book` and the project's copy. */
export const templateChanges = <F extends TemplateCopyFolder>(
  input: TemplateCompareInput<F>,
): TemplateChange[] => walk(input).map(({ change }) => change)

/** `input`'s folders with the changes `keys` taken; other changes stay as they are. */
export function withTemplateChanges<F extends TemplateCopyFolder>(
  input: TemplateCompareInput<F>,
  keys: ReadonlySet<string>,
): { folders: F[]; taken: string[] } {
  let folders = [...input.folders]
  const taken: string[] = []
  for (const { change, folder, targetId } of walk(input)) {
    if (!keys.has(change.key)) continue
    taken.push(change.key)
    folders = folders.map((entry) => (entry.id === targetId ? folder(entry) : entry))
  }
  return { folders, taken }
}
