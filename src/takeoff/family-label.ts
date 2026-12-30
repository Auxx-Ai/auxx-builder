/**
 * How a family reads. A takeoff folder is a family: one word, one tree, and what a person reads is
 * worked out here, so no saved name changes.
 *
 * - **A label** reads `Beams` or `Decks > PT decks`. A copy of a template's family that landed beside
 *   a name already taken keeps that saved name ("Beams (Cast-in-place concrete)"), and reads as the
 *   book calls it: the bracket is display only. A name a person changed afterwards is theirs, so only
 *   the book's name with a bracket after it goes. A tab and a family of one name read once.
 * - **The trade** shows only with two templates on the project (WB36, WB44), cut at its first
 *   bracket, since the Trade field can run to a sentence.
 * - **The tree** a person sees (`familyTree`): an empty family with nothing set, beside another that
 *   reads the same, is what a ticked match leaves behind (WB72), and is not drawn; a family holding
 *   only a family of its own name is one row (the tab Beams and its family Beams). Both are display
 *   only: the records stay, and a condition moved back brings the row back.
 *
 * `folderPathName` keeps the saved path with its "›": tabs of no template are keyed by it, and the
 * agent tools name folders by it. Pure.
 */
import type { FamilyPickerFamily } from '../ui/family-picker'
import type {
  TakeoffBookTemplate,
  TakeoffTemplate,
  TakeoffTemplateFamily,
} from './contract/template'

/** What a label reads of a folder: the Conditions panel's record or the port's. */
export interface FamilyFolder {
  id: string
  name: string
  parentId: string | null
  /** Truthy: it gives its conditions something. */
  family?: unknown
  templateLink?: { bookId: string; templateId: string }
}

type TemplateLink = NonNullable<FamilyFolder['templateLink']>

/** What the project's books say of its copies. */
export interface FamilyNames {
  /** The book's own name of a copy; undefined: not read. */
  nameOf(link: TemplateLink): string | undefined
  /** The trade to show; undefined with one template (WB36). */
  tradeOf(link: TemplateLink): string | undefined
}

/** Nothing read: a family reads as saved. */
export const NO_FAMILY_NAMES: FamilyNames = { nameOf: () => undefined, tradeOf: () => undefined }

export const FAMILY_LABEL_SEPARATOR = ' > '

const fold = (text: string) => text.trim().toLowerCase()

const nameKey = ({ bookId, templateId }: TemplateLink) => `${bookId}\u0000${templateId}`

/** A trade as a label shows it: "Cast-in-place concrete (self-performed, …)" reads to its bracket. */
const shortTrade = ({ trade, bookName }: Pick<TakeoffBookTemplate, 'trade' | 'bookName'>) =>
  (trade?.trim() || bookName).split(' (')[0]!.trim()

/** The names of `templates`, the project's as read. */
export function familyNamesOf(templates: readonly TakeoffBookTemplate[]): FamilyNames {
  const names = new Map<string, string>()
  const walk = (bookId: string, families: readonly TakeoffTemplateFamily[]) => {
    for (const family of families) {
      names.set(nameKey({ bookId, templateId: family.id }), family.name)
      walk(bookId, family.families)
    }
  }
  for (const { bookId, template } of templates)
    for (const group of template.groups) {
      names.set(nameKey({ bookId, templateId: group.id }), group.name)
      walk(bookId, group.families)
    }
  const trades =
    templates.length > 1 ? new Map(templates.map((book) => [book.bookId, shortTrade(book)])) : null
  return {
    nameOf: (link) => names.get(nameKey(link)),
    tradeOf: (link) => trades?.get(link.bookId),
  }
}

/** Whether `saved` is `book`, with a landing's bracket or not, and numbered or not. */
function isBooksName(saved: string, book: string): boolean {
  if (fold(saved) === fold(book)) return true
  return fold(saved).startsWith(`${fold(book)} (`) && /\)(?: \d+)?$/.test(saved.trim())
}

/** One family's name as read: the book's where the saved name is only that with a bracket. */
export function shownFamilyName(
  folder: Pick<FamilyFolder, 'name' | 'templateLink'>,
  names: FamilyNames,
): string {
  const book = folder.templateLink && names.nameOf(folder.templateLink)
  return book && isBooksName(folder.name, book) ? book : folder.name.trim()
}

/** The folders from `folderId` to the top, outermost first (a cycle ends it). */
function chainOf<T extends FamilyFolder>(folders: readonly T[], folderId: string): T[] {
  const chain: T[] = []
  const seen = new Set<string>()
  let id: string | null = folderId
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = folders.find((entry) => entry.id === id)
    if (!folder) break
    chain.unshift(folder)
    id = folder.parentId
  }
  return chain
}

/** `names`, outermost first, as a label reads them: a tab and a family of one name read once. */
export function familyPath(names: readonly string[]): string {
  const parts: string[] = []
  for (const name of names)
    if (!parts.length || fold(parts.at(-1)!) !== fold(name)) parts.push(name)
  return parts.join(FAMILY_LABEL_SEPARATOR)
}

/** A family's label: `Beams`, `Decks > PT decks`, its trade with two templates. */
export function familyLabel(
  folders: readonly FamilyFolder[],
  folderId: string,
  names: FamilyNames = NO_FAMILY_NAMES,
): string {
  const chain = chainOf(folders, folderId)
  const link = chain.find((folder) => folder.templateLink)?.templateLink
  const trade = link && names.tradeOf(link)
  const label = familyPath(chain.map((folder) => shownFamilyName(folder, names)))
  return trade ? `${label} (${trade})` : label
}

/** What the tree leaves out, by the rule at the top of this file. */
export interface FamilyTree {
  /** Empty families with nothing set, beside one that reads the same. */
  hidden: ReadonlySet<string>
  /** Families holding only a family of their name, each with that family. */
  merged: ReadonlyMap<string, string>
}

/** What a person sees of `folders`; `holdsCondition` says a condition sits right in a folder. */
export function familyTree(
  folders: readonly FamilyFolder[],
  holdsCondition: (folderId: string) => boolean,
  names: FamilyNames = NO_FAMILY_NAMES,
): FamilyTree {
  const childrenOf = (id: string | null) => folders.filter((folder) => folder.parentId === id)
  const shown = (folder: FamilyFolder) => fold(shownFamilyName(folder, names))
  const empty = (folder: FamilyFolder) =>
    !folder.family &&
    !folder.templateLink &&
    !holdsCondition(folder.id) &&
    !childrenOf(folder.id).length
  const hidden = new Set(
    folders
      .filter(
        (folder) =>
          empty(folder) &&
          childrenOf(folder.parentId).some(
            (other) => other.id !== folder.id && shown(other) === shown(folder) && !empty(other),
          ),
      )
      .map((folder) => folder.id),
  )
  const merged = new Map<string, string>()
  for (const folder of folders) {
    if (folder.family || holdsCondition(folder.id)) continue
    const children = childrenOf(folder.id).filter((child) => !hidden.has(child.id))
    if (children.length === 1 && shown(children[0]!) === shown(folder))
      merged.set(folder.id, children[0]!.id)
  }
  return { hidden, merged }
}

/**
 * `rows` (a tree in panel order, each with its depth) as `tree` draws them: what it leaves out gone,
 * and what sat under it a level up. A folder reads by `name`.
 */
export function familyTreeRows<
  Row extends { id: string; parentId: string | null; depth: number; name: string },
>(rows: readonly Row[], tree: FamilyTree, name: (row: Row, depth: number) => string): Row[] {
  const gone = new Set([...tree.hidden, ...tree.merged.keys()])
  const byId = new Map(rows.map((row) => [row.id, row]))
  return rows.flatMap((row) => {
    if (gone.has(row.id)) return []
    let parentId = row.parentId
    while (parentId && gone.has(parentId)) parentId = byId.get(parentId)?.parentId ?? null
    let depth = row.depth
    for (let at = row.parentId; at; at = byId.get(at)?.parentId ?? null) if (gone.has(at)) depth--
    return [{ ...row, parentId, depth, name: name(row, depth) }]
  })
}

/** A row of Used by in a template: a tab or family, and every id it stands for. */
export interface TemplateUsedByRow {
  id: string
  name: string
  path: string
  ids?: readonly string[]
}

/**
 * The rows of a template's Used by, parents first. A tab holding only a family of its name is one
 * row for both ids, as the tree reads it.
 */
export function templateUsedByRows(template: TakeoffTemplate): TemplateUsedByRow[] {
  const out: TemplateUsedByRow[] = []
  const visit = (families: readonly TakeoffTemplateFamily[], above: readonly string[]) => {
    for (const family of families) {
      const names = [...above, family.name]
      out.push({ id: family.id, name: family.name, path: familyPath(names) })
      visit(family.families, names)
    }
  }
  for (const group of template.groups) {
    const only = group.families.length === 1 ? group.families[0]! : null
    if (only && fold(only.name) === fold(group.name)) {
      out.push({
        id: group.id,
        name: group.name,
        path: familyPath([group.name]),
        ids: [group.id, only.id],
      })
      visit(only.families, [group.name, only.name])
      continue
    }
    out.push({ id: group.id, name: group.name, path: familyPath([group.name]) })
    visit(group.families, [group.name])
  }
  return out
}

/**
 * The project's families as the family picker lists them: a label "Walls > CIP walls" is the leaf
 * "CIP walls" under its path ["Walls"]. No "not priced yet" note.
 */
export function familyPickerFamilies(
  choices: readonly { id: string; name: string }[],
): FamilyPickerFamily[] {
  return choices.map(({ id, name }) => {
    const path = name.split(FAMILY_LABEL_SEPARATOR)
    const leaf = path.pop() ?? name
    return { id, name: leaf, path }
  })
}
