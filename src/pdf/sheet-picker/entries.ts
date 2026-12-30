/**
 * The sheet picker's entries from what exists. Each adapter answers a `SheetPickerSource`, to
 * spread on the picker:
 *
 * - `projectSheetPickerSource`: a project's register through the Sheets section's own model
 *   (`sheetsGridGroups`), so the order and groups are the section's: current revisions only (SPK4),
 *   the user's hidden sheets left out, the issue each current revision came with.
 * - `tabSheetPickerSource`: the same for a project's sheets tab, with its hidden sheets.
 * - `pagesSheetPickerSource`: a plain PDF's pages by label, in document order, no disciplines.
 * - `sheetPickerSourceOf`: either, from what the pages browser reads (`PdfPagesSource`).
 * - `levelFactsOf`: levels, and if wanted views, from the drawing index's level navigation. A caller
 *   working on views passes them (SPK10); left out, no entry has a level or views.
 *
 * The caller filters `entries` further where it must (`entries.filter(...)`, as Other view…'s
 * sheets with a view): numeric ranges then count what it listed.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { AspectDef } from '../drawing-index/aspects'
import { isCurrentView, type LevelNavigation, viewLabel } from '../drawing-index/level-navigation'
import type { LevelView } from '../drawing-index/level-list'
import type { PdfDocument } from '../model/document'
import {
  DISCIPLINE_CODES,
  EMPTY_SHEETS_GRID_FILTER,
  groupLabel,
  NO_HIDDEN_VIEW,
  type SheetCard,
  type SheetsGridGroupKey,
  sheetsGridGroups,
} from '../panel/sheets-section/model'
import { type SheetCollectionChoice, sheetCollectionChoices } from '../project/sheet-collections'
import type { SheetPickerDiscipline, SheetPickerEntry, SheetPickerView } from './model'

export interface SheetPickerSource {
  noun: 'sheet' | 'page'
  entries: readonly SheetPickerEntry[]
  /** The Level menu's and level groups' order. */
  levelOrder?: readonly string[]
  /** The Issue menu's order: newest first. */
  issueOrder?: readonly string[]
  /**
   * The project's sheet collections for the dropdown; absent: none, so no dropdown.
   */
  collections?: readonly SheetCollectionChoice[]
}

/** What the drawing index knows of a page: its level and views. */
export interface SheetPickerPageFacts {
  level: string | null
  alsoAtLevels?: readonly string[]
  keywords?: readonly string[]
  views?: readonly SheetPickerView[]
}

export interface SheetPickerFacts {
  factsOf(pageId: string): SheetPickerPageFacts | null
  levelOrder: readonly string[]
}

/** A discipline as the chips and headings name it; null: none. */
export function sheetPickerDisciplineOf(group: SheetsGridGroupKey): SheetPickerDiscipline | null {
  if (group === 'none') return null
  if (group === 'specs') return { key: group, code: 'Sp', label: groupLabel(group) }
  return { key: group, code: DISCIPLINE_CODES[group], label: groupLabel(group) }
}

function entryOfCard(card: SheetCard, facts: SheetPickerFacts | undefined): SheetPickerEntry {
  const known = facts?.factsOf(card.pageId)
  return {
    id: card.sheetId,
    documentId: card.documentId,
    pageId: card.pageId,
    number: card.number,
    title: card.title,
    discipline: sheetPickerDisciplineOf(card.group),
    level: known?.level ?? null,
    issue: card.issueName,
    ...(known?.alsoAtLevels?.length ? { alsoAtLevels: known.alsoAtLevels } : {}),
    ...(known?.keywords?.length ? { keywords: known.keywords } : {}),
    ...(known?.views?.length ? { views: known.views } : {}),
    ...(card.spec ? { spec: true } : {}),
  }
}

/** A project's current revisions (see the file comment). */
export function projectSheetPickerSource(
  project: Pick<ProjectDocument, 'sheets' | 'issues' | 'sheetCollections'>,
  options: { hidden?: ReadonlySet<string>; facts?: SheetPickerFacts } = {},
): SheetPickerSource {
  const issues = project.issues ?? []
  const collections = sheetCollectionChoices(project)
  const groups = sheetsGridGroups(
    project.sheets ?? [],
    issues,
    EMPTY_SHEETS_GRID_FILTER,
    undefined,
    options.hidden ? { hidden: options.hidden, show: 'off' } : NO_HIDDEN_VIEW,
  )
  return {
    noun: 'sheet',
    entries: groups.flatMap((group) => group.cards.map((card) => entryOfCard(card, options.facts))),
    ...(options.facts ? { levelOrder: options.facts.levelOrder } : {}),
    issueOrder: issues.map((issue) => issue.name).reverse(),
    ...(collections.length ? { collections } : {}),
  }
}

/** What a project's sheets tab reads for the adapter (`ProjectSheetTab`). */
export interface SheetPickerTab {
  project(): Pick<ProjectDocument, 'sheets' | 'issues' | 'sheetCollections'> | null
  hiddenSheets(): { hidden: ReadonlySet<string> }
}

/** A project's sheets tab: its project, without the user's hidden sheets. */
export const tabSheetPickerSource = (
  tab: SheetPickerTab,
  options: { facts?: SheetPickerFacts } = {},
): SheetPickerSource =>
  projectSheetPickerSource(tab.project() ?? {}, { ...options, hidden: tab.hiddenSheets().hidden })

/** A plain PDF's pages: the label first, its place in the PDF as the title when they differ. */
export function pagesSheetPickerSource(
  document: Pick<PdfDocument, 'pages'> & { id?: string },
): SheetPickerSource {
  return {
    noun: 'page',
    entries: document.pages.map((page, index) => {
      const place = String(index + 1)
      const number = page.label.trim() || place
      return {
        id: page.id,
        documentId: document.id ?? '',
        pageId: page.id,
        number,
        title: number === place ? '' : `Page ${place}`,
        discipline: null,
        level: null,
        issue: null,
      }
    }),
  }
}

/** The source for a pages tab: its project's sheets, else its PDF's pages (`PdfPagesSource`). */
export const sheetPickerSourceOf = (
  source: { document: Pick<PdfDocument, 'pages'>; projectSheets?: SheetPickerTab },
  options: { facts?: SheetPickerFacts } = {},
): SheetPickerSource =>
  source.projectSheets
    ? tabSheetPickerSource(source.projectSheets, options)
    : pagesSheetPickerSource(source.document)

/** A view's name beside its sheet's number: `viewLabel` without the sheet. */
function viewName(view: LevelView, aspects?: readonly AspectDef[]): string {
  const label = viewLabel(view, aspects)
  const sheet = view.sheetNumber ?? view.documentName
  if (label.startsWith(`${sheet} · `)) return label.slice(sheet.length + 3)
  return label === sheet ? (view.view.title ?? view.view.number ?? 'View') : label
}

/**
 * Levels and views of current sheets from the level navigation (`readLevelNavigation`): a page's
 * level is that of its first view, a typical floor's its highest (as Other view… lists it), and the
 * levels run highest first. `views: false` for a caller that lists sheets only.
 */
export function levelFactsOf(
  nav: LevelNavigation,
  options: { aspects?: readonly AspectDef[]; views?: boolean } = {},
): SheetPickerFacts {
  const levels = [...nav.list.levels].reverse()
  const nameOf = new Map(levels.map((level) => [level.id, level.name]))
  const seen = new Set<string>()
  const facts = new Map<
    string,
    { levels: string[]; keywords: string[]; views: SheetPickerView[] }
  >()
  for (const level of levels)
    for (const view of level.views) {
      if (seen.has(view.key) || !isCurrentView(nav, view)) continue
      seen.add(view.key)
      let page = facts.get(view.pageId)
      if (!page) {
        page = { levels: [], keywords: [], views: [] }
        facts.set(view.pageId, page)
      }
      for (const id of [...view.levelIds].reverse()) {
        const name = nameOf.get(id)
        if (name && !page.levels.includes(name)) page.levels.push(name)
      }
      page.keywords.push(...level.aliases)
      if (options.views !== false)
        page.views.push({
          id: view.key,
          name: viewName(view, options.aspects),
          documentId: view.documentId,
          viewId: view.view.entryId,
        })
    }
  return {
    levelOrder: levels.map((level) => level.name),
    factsOf(pageId) {
      const page = facts.get(pageId)
      if (!page) return null
      const [level = null, ...alsoAtLevels] = page.levels
      return { level, alsoAtLevels, keywords: page.keywords, views: page.views }
    },
  }
}
