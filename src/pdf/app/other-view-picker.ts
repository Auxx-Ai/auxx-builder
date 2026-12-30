/**
 * Overlay › Other view… as sheet picker rows. The choices stay `level-wiring.ts`'s: every view at a
 * level but the one here, each with what it overlays. This lists them under their sheets:
 *
 * - **Entries** are the project's current sheets (`projectSheetPickerSource`) that have a choice,
 *   their views from `levelFactsOf` narrowed to the choices. The user's hidden sheets stay in: the
 *   list offered every view at a level. A choice no sheet holds (a PDF of a project without a
 *   register, a page the register does not name) gets an entry of its own page, so none is lost.
 * - **Notes** are per view: a choice's reason greys it, a view overlaid already is marked.
 * - **Pointing** gives what to preview: a view's sources, nothing for a refused row, `keep` for a
 *   sheet row, which is no overlay itself.
 *
 * Pure, no React. The Overlay menu reads one of these per opening.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { AspectDef } from '../drawing-index/aspects'
import { disciplineLabel, type LevelNavigation } from '../drawing-index/level-navigation'
import type { LevelView } from '../drawing-index/level-list'
import type { ViewRef } from '../drawing-index/view-fits'
import type { LiveOverlayCustom, LiveOverlayState, LiveOverlayView } from '../overlay/live-overlay'
import { DISCIPLINE_CODES } from '../panel/sheets-section/model'
import {
  levelFactsOf,
  projectSheetPickerSource,
  type SheetPickerDiscipline,
  type SheetPickerEntry,
  type SheetPickerNoteOf,
  type SheetPickerRow,
  type SheetPickerSource,
  type SheetPickerView,
} from '../sheet-picker'
import type { PdfLevelsMenu, PdfLevelsMenuItem } from './levels-toolbar'

/** A view Other view… offers. */
export interface OtherViewItem extends PdfLevelsMenuItem {
  view: LevelView
  /** What choosing it overlays. */
  custom: LiveOverlayCustom
}

export interface OtherViewGroup {
  /** The level it is listed under. */
  label: string
  items: OtherViewItem[]
}

/** The choices of the view here (`otherViewsFor`). */
export interface OtherViewsMenu extends PdfLevelsMenu {
  groups: OtherViewGroup[]
  /** The view here: what is overlaid. */
  target: ViewRef
  /** The level here, whose group comes first. */
  currentLevel: string | null
  nav: LevelNavigation
  aspects?: readonly AspectDef[]
  /** The project whose register names the sheets; null or none listed: the views' own pages. */
  project: Pick<ProjectDocument, 'sheets' | 'issues'> | null
}

export interface OtherViewPicker extends SheetPickerSource {
  currentLevel: string | null
  noteOf: SheetPickerNoteOf
  /** The view overlaid already, the list opening on it. */
  openOn: { entryId: string; rowKey: string } | null
  itemOf(row: SheetPickerRow): OtherViewItem | null
  /** What a row pointed at previews: its sources; null: what is chosen; `keep`: what is drawn. */
  pointOf(row: SheetPickerRow): LiveOverlayCustom | 'keep' | null
}

const viewKeyOf = (ref: ViewRef) => `${ref.documentId}|${ref.viewId}`

/** The views overlaid on the view here as `LevelView.key`s, for the list's marks. */
export function overlaidViewKeys(
  state: LiveOverlayState,
  views: readonly LiveOverlayView[],
  target: ViewRef,
): ReadonlySet<string> {
  const isTarget = (ref: ViewRef) => viewKeyOf(ref) === viewKeyOf(target)
  // Chosen sources count even when unaligned and so not drawn.
  if (state.custom)
    return new Set(isTarget(state.custom.target) ? state.custom.sources.map(viewKeyOf) : [])
  return new Set(
    views.filter(isTarget).flatMap((view) => view.sources.map((source) => viewKeyOf(source))),
  )
}

function disciplineOfView(view: LevelView): SheetPickerDiscipline | null {
  if (view.discipline === null) return null
  const label = disciplineLabel(view.discipline)
  const code = (DISCIPLINE_CODES as Readonly<Record<string, string>>)[view.discipline]
  return { key: view.discipline, code: code ?? label.slice(0, 2), label }
}

export function otherViewPicker(
  menu: OtherViewsMenu,
  overlaid: ReadonlySet<string> = new Set(),
): OtherViewPicker {
  const items = new Map<string, OtherViewItem>()
  const levelOfItem = new Map<string, string>()
  for (const group of menu.groups)
    for (const item of group.items) {
      items.set(item.view.key, item)
      levelOfItem.set(item.view.key, group.label)
    }
  const facts = levelFactsOf(menu.nav, {
    views: true,
    ...(menu.aspects ? { aspects: menu.aspects } : {}),
  })
  const source = menu.project?.sheets?.length
    ? projectSheetPickerSource(menu.project, { facts })
    : null
  const placed = new Set<string>()
  const entries: SheetPickerEntry[] = []
  for (const entry of source?.entries ?? []) {
    const views = (entry.views ?? []).filter(
      (view) => view.documentId === entry.documentId && items.has(view.id),
    )
    if (!views.length) continue
    for (const view of views) placed.add(view.id)
    entries.push({
      ...entry,
      views,
      discipline: entry.discipline ?? disciplineOfView(items.get(views[0]!.id)!.view),
    })
  }
  // A choice no sheet holds: an entry of its own page.
  const pages = new Map<string, OtherViewItem[]>()
  for (const item of items.values()) {
    if (placed.has(item.view.key)) continue
    const key = `${item.view.documentId}|${item.view.pageId}`
    pages.set(key, [...(pages.get(key) ?? []), item])
  }
  for (const [key, onPage] of pages) {
    const { view } = onPage[0]!
    const known = facts.factsOf(view.pageId)
    const names = new Map((known?.views ?? []).map((each) => [each.id, each]))
    const views = onPage.map(
      (item): SheetPickerView =>
        names.get(item.view.key) ?? {
          id: item.view.key,
          name: item.label,
          documentId: item.view.documentId,
          viewId: item.view.view.entryId,
        },
    )
    entries.push({
      id: `page:${key}`,
      documentId: view.documentId,
      pageId: view.pageId,
      number: view.sheetNumber ?? view.documentName,
      title: view.view.title ?? '',
      discipline: disciplineOfView(view),
      level: known?.level ?? levelOfItem.get(view.key) ?? null,
      issue: null,
      views,
      ...(known?.alsoAtLevels?.length ? { alsoAtLevels: known.alsoAtLevels } : {}),
      ...(known?.keywords?.length ? { keywords: known.keywords } : {}),
    })
  }
  const itemOfView = (view: SheetPickerView | undefined) => (view && items.get(view.id)) ?? null
  const shownKey = entries.flatMap((entry) =>
    (entry.views ?? [])
      .filter((view) => overlaid.has(view.id))
      .map((view) => ({ entryId: entry.id, rowKey: `${entry.id}/${view.id}` })),
  )[0]
  return {
    noun: source ? 'sheet' : 'page',
    entries,
    levelOrder: facts.levelOrder,
    ...(source?.issueOrder ? { issueOrder: source.issueOrder } : {}),
    currentLevel: menu.currentLevel,
    openOn: shownKey ?? null,
    noteOf(entry, { view }) {
      const item = itemOfView(view)
      if (!item) return null
      if (item.disabledReason) return { refused: item.disabledReason }
      if (!item.current && !overlaid.has(item.view.key)) return null
      const discipline = entry.discipline ? ` · ${entry.discipline.label}` : ''
      return { current: true, text: `Overlaid${discipline}` }
    },
    itemOf: (row) => itemOfView(row.view),
    pointOf(row) {
      if (row.hasViews) return 'keep'
      const item = itemOfView(row.view)
      return item && !item.disabledReason ? item.custom : null
    },
  }
}
