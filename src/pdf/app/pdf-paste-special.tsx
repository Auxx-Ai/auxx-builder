/**
 * Paste Special in the PDF app: the shared row-list menu (`src/ui/row-list-menu.tsx`, also the
 * builder's paste menu) with Place at cursor (preselected), Paste in place, Aligned to current
 * page, Aligned to same pages and Aligned to selected sheets… (pages… on a plain PDF), which opens
 * the sheet picker (`PdfPasteSheetsPicker`). With an image as the newest copy the menu offers Place
 * image at cursor and Insert as page, the markup rows disabled with their reason. The same rows
 * make the Paste Special submenu of the page's right-click menu.
 *
 * In a project the level rows follow in their own group: Aligned to selected levels… and Aligned to
 * discipline…. The first opens Level above and Level below, naming their target and opening a
 * sub-list of the level's views when it has more than one (the covering one first), then All levels
 * above, All levels below, All levels and Levels…, the last opening the Level picker dialog with
 * each level's views as ticks.
 */
import { useCallback, useContext, useMemo, useState } from 'react'
import { TileWindowContext } from '../../app-windows/tile-window-context'
import {
  type RowListAnchor,
  type RowListChoice,
  type RowListChoiceMade,
  RowListMenu,
  type RowListRow,
  rowListWindow,
} from '../../ui/row-list-menu'
import type { PdfMarkupClipboard } from '../clipboard/clipboard'
import {
  PASTE_LEVELS_REASONS,
  PDF_PASTE_LEVELS_CHOICES,
  PDF_PASTE_VIEW_IDS,
  type PasteLanding,
  type PasteLandingReader,
  pasteGhostsOn,
  type PdfPasteViewRow,
  type PdfPasteViewRowId,
  pasteLandingReader,
  pasteSpecialRows,
  pasteViewRows,
} from '../clipboard/paste-special'
import type { PasteTargetView, PasteViewTargets, PasteViewsContext } from '../clipboard/paste-views'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '../../ui/components/command'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import {
  entryIdsOfPages,
  levelFactsOf,
  type PagesPictureSource,
  pagesSheetPictures,
  type SheetPickerNoteOf,
  SheetPickerPagePreview,
  SheetPickerPopover,
  type SheetPickerRow,
  sheetPickerSourceOf,
  type SheetPickerTab,
} from '../sheet-picker'

/** The rows of an image paste (the newest copy is an image of the system clipboard). */
export const PASTE_IMAGE_ROWS = Object.freeze({
  cursor: { id: 'image-cursor', label: 'Place image at cursor' },
  page: { id: 'image-page', label: 'Insert as page' },
})

/** What the menu's rows are built from. */
export interface PdfPasteSpecialMenuInput {
  document: PdfDocument | null
  clipboard: PdfMarkupClipboard | null
  /** Image files of the system clipboard (an image is the newest copy). */
  imageCount: number
  /** A project's sheets: the `pages` row reads Aligned to selected sheets…. */
  sheets?: boolean
  /** The page Aligned to current page pastes on; absent: the row is disabled. */
  currentPageId?: string
  /** The project's levels; absent: no level rows. */
  views?: PasteViewsContext
}

/** The id of a level row. */
export const isPasteViewRowId = (id: string): id is PdfPasteViewRowId =>
  (PDF_PASTE_VIEW_IDS as readonly string[]).includes(id)

/** The note on the covering view of a level's sub-list (PL5). */
export const COVERING_VIEW_NOTE = 'Covering'

const viewChoices = (views: readonly PasteTargetView[], preselected: string | null) =>
  views.map((view) => ({
    id: view.view.key,
    name: view.label,
    enabled: true,
    ...(view.view.key === preselected && view.covering ? { detail: COVERING_VIEW_NOTE } : {}),
  }))

/** Level above or below in the sub-list of Selected levels, with the level's views (PL5). */
function neighbourChoice(row: PdfPasteViewRow, level: PasteViewTargets['above']): RowListChoice {
  const { id, label, enabled, reason, detail } = row
  return {
    id,
    name: label,
    enabled,
    ...(reason ? { reason } : {}),
    ...(detail ? { detail } : {}),
    ...(level && level.views.length > 1
      ? {
          branch: {
            label: `${level.level.name} views`,
            noun: ['view', 'views'],
            choices: viewChoices(level.views, level.preselected),
            mode: 'single',
          },
        }
      : {}),
  }
}

/** The level rows with their sub-lists (PL1, PL5), in the `levels` group. */
function levelRows(input: PdfPasteSpecialMenuInput, image: boolean): RowListRow[] {
  if (!input.views) return []
  const { rows, targets } = pasteViewRows(input.document, input.clipboard, input.views, { image })
  const neighbours = rows.filter((row) => row.id === 'level-above' || row.id === 'level-below')
  const menuRows = rows.filter((row) => !neighbours.includes(row))
  return menuRows.map((row): RowListRow => {
    const base: RowListRow = { ...row, group: 'levels' }
    if (!row.enabled || !targets) return base
    if (row.id === 'levels') {
      const some = (which: 'above' | 'below' | 'all') =>
        targets.levels.some(
          (level) =>
            level.preselected &&
            level.relation !== 'this' &&
            (which === 'all' || level.relation === which),
        )
      return {
        ...base,
        branch: {
          label: 'Aligned to selected levels',
          noun: ['level', 'levels'],
          choices: [
            ...neighbours.map((neighbour) =>
              neighbourChoice(
                neighbour,
                neighbour.id === 'level-above' ? targets.above : targets.below,
              ),
            ),
            ...PDF_PASTE_LEVELS_CHOICES.map((choice) => {
              const none = choice.id !== 'pick' && !some(choice.id)
              return {
                id: choice.id,
                name: choice.label,
                enabled: !none,
                ...(none
                  ? {
                      reason:
                        choice.id === 'above'
                          ? PASTE_LEVELS_REASONS.noLevelsAbove
                          : choice.id === 'below'
                            ? PASTE_LEVELS_REASONS.noLevelsBelow
                            : PASTE_LEVELS_REASONS.noOtherLevel,
                    }
                  : {}),
              }
            }),
          ],
          mode: 'single',
        },
      }
    }
    return {
      ...base,
      branch: {
        label: 'Aligned to discipline',
        noun: ['discipline', 'disciplines'],
        choices: targets.disciplines.map((discipline) => ({
          id: discipline.preselected,
          name: `${discipline.label} (${discipline.views[0]?.label ?? ''})`,
          enabled: true,
        })),
        mode: 'single',
      },
    }
  })
}

/** The menu's rows, in order (Q4); an image paste puts its two rows first. */
export function pdfPasteSpecialMenuRows(input: PdfPasteSpecialMenuInput): RowListRow[] {
  const image = input.imageCount > 0
  const rows: RowListRow[] = pasteSpecialRows(input.document, input.clipboard, {
    image,
    ...(input.sheets ? { sheets: true } : {}),
    ...(input.currentPageId ? { currentPageId: input.currentPageId } : {}),
  }).map((row) => ({ ...row }))
  rows.push(...levelRows(input, image))
  if (!image) return rows
  return [
    { ...PASTE_IMAGE_ROWS.cursor, enabled: true },
    { ...PASTE_IMAGE_ROWS.page, enabled: !!input.document },
    ...rows,
  ]
}

/** The rows of the right-click menu's Paste Special submenu (no image: it is read on a paste). */
export interface PdfPasteSpecialSubmenu {
  rows: readonly RowListRow[]
  onChoose(choice: RowListChoiceMade): void
}

/** ⇧⌘/Ctrl V pressed again in the open menu takes the highlighted row (Q3). */
const isPasteSpecialKey = (event: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}) => (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'v'

export function PdfPasteSpecialMenu({
  at,
  rows,
  onChoose,
  onClose,
}: {
  at: RowListAnchor | null
  rows: readonly RowListRow[]
  onChoose: (choice: RowListChoiceMade) => void
  onClose: () => void
}) {
  return (
    <RowListMenu
      at={at}
      rows={rows}
      onChoose={onChoose}
      onClose={onClose}
      title="Paste Special"
      placeholder="Paste…"
      searchLabel="Paste options"
      className="pdf-paste-special-menu"
      repeatKey={isPasteSpecialKey}
    />
  )
}

/** The note on a row of Aligned to selected sheets: how the paste lands there (SPK9). */
export const PASTE_LANDING_NOTES: Readonly<Record<PasteLanding['by'], string>> = {
  saved: 'Saved alignment',
  grid: 'By grid',
  corners: 'Page corners',
}

/** The source sheet while the copied markups are on it: the paste leaves it out. */
export const HOLDS_COPY_NOTE = 'Holds the copied markups'

/** A sheet outside the tab's filter: the paste has no page to land on. */
export const NOT_IN_TAB_NOTE = 'Not in this tab'

/**
 * The rows' notes (SPK8, SPK9). Page corners warns only on a plan sheet (the index knows a level
 * for it) or a ticked sheet: notes and details sheets stay quiet until ticked. The picker asks every
 * row whether it is refused, so the landing is left to getters: read only for rows drawn or ticked.
 */
export function pasteSheetNoteOf(reader: PasteLandingReader): SheetPickerNoteOf {
  return ({ pageId, level }, { ticked }) => {
    if (reader.holdsCopy(pageId)) return { refused: HOLDS_COPY_NOTE }
    if (!reader.inDocument(pageId)) return { refused: NOT_IN_TAB_NOTE }
    return {
      get text() {
        return PASTE_LANDING_NOTES[reader.landingOf(pageId)]
      },
      get warn() {
        return reader.landingOf(pageId) === 'corners' && (ticked || level !== null)
      },
    }
  }
}

/** The warning under the preview of a sheet the paste lands on by its corners. */
export const PASTE_CORNERS_WARNING = 'No shared grid: the markups land by the page corners.'

/** What the preview of a row says (SPK3): the landing or the refusal; `lands`: it has ghosts. */
export function pastePreviewNotes(
  reader: PasteLandingReader,
  pageId: string,
): { note: string; warning?: string; lands: boolean } {
  if (reader.holdsCopy(pageId)) return { note: HOLDS_COPY_NOTE, lands: false }
  if (!reader.inDocument(pageId)) return { note: NOT_IN_TAB_NOTE, lands: false }
  const by = reader.landingOf(pageId)
  return {
    note: PASTE_LANDING_NOTES[by],
    ...(by === 'corners' ? { warning: PASTE_CORNERS_WARNING } : {}),
    lands: true,
  }
}

/** Aligned to selected sheets… as it was opened: read once, the picker's list stays still. */
export interface PdfPasteSheetsRequest {
  anchor: RowListAnchor
  clipboard: PdfMarkupClipboard
  context: PasteViewsContext
  /** The Pages or Sheets selection: the starting ticks (SPK6). */
  selectedPageIds: readonly string[]
  /** Its discipline comes first. */
  currentPageId: string | null
  /** A plain PDF's page thumbnails; null: a sheet's stored picture. */
  pictures: PagesPictureSource | null
}

/**
 * Aligned to selected sheets… (selected pages on a plain PDF): the sheet picker in place of the old
 * sub-list and dialog (SPK9). All is Tick all, This page the Aligned to current page row, Selected
 * pages the starting ticks.
 */
export function PdfPasteSheetsPicker({
  request,
  document,
  projectTab,
  onClose,
  onPaste,
}: {
  request: PdfPasteSheetsRequest
  document: PdfDocument
  /** The project's sheets tab; absent: a plain PDF. */
  projectTab?: SheetPickerTab | null
  onClose: () => void
  onPaste: (pageIds: string[]) => void
}) {
  const { anchor, clipboard, context, selectedPageIds, currentPageId, pictures } = request
  const source = useMemo(
    () =>
      sheetPickerSourceOf(
        { document, ...(projectTab ? { projectSheets: projectTab } : {}) },
        context.nav ? { facts: levelFactsOf(context.nav, { views: false }) } : {},
      ),
    [document, projectTab, context.nav],
  )
  const landings = useMemo(
    () => pasteLandingReader(document, clipboard, context.documents, context),
    [document, clipboard, context],
  )
  const noteOf = useMemo(() => pasteSheetNoteOf(landings), [landings])
  // The picker draws its pane again on every pointer move: each sheet's ghosts are read once.
  const ghostsOf = useMemo(() => {
    const known = new Map<string, ReturnType<typeof pasteGhostsOn>>()
    return (pageId: string) => {
      let ghosts = known.get(pageId)
      if (!ghosts) {
        ghosts = pasteGhostsOn(document, clipboard, pageId, context.documents, context)
        known.set(pageId, ghosts)
      }
      return ghosts
    }
  }, [document, clipboard, context])
  const renderPicture = useMemo(
    () => (pictures ? pagesSheetPictures(pictures) : undefined),
    [pictures],
  )
  const initialTicked = useMemo(
    () => entryIdsOfPages(source.entries, selectedPageIds),
    [source.entries, selectedPageIds],
  )
  const inherited = useContext(TileWindowContext)
  const opensIn = useMemo(
    () => rowListWindow(anchor.document, inherited),
    [anchor.document, inherited],
  )
  const sheets = source.noun === 'sheet'
  const { noun } = source
  const renderPreview = useCallback(
    (row: SheetPickerRow | null) => {
      if (!row) return null
      const { note, warning, lands } = pastePreviewNotes(landings, row.entry.pageId)
      return (
        <SheetPickerPagePreview
          entry={row.entry}
          noun={noun}
          document={document}
          pictures={pictures}
          note={note}
          warning={warning}
          {...(lands ? { ghosts: ghostsOf(row.entry.pageId) } : {})}
        />
      )
    },
    [landings, noun, document, pictures, ghostsOf],
  )
  return (
    <TileWindowContext value={opensIn}>
      <SheetPickerPopover
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
        anchor={{ x: anchor.x, y: anchor.y }}
        many
        {...source}
        placeholder={sheets ? 'Search, or type S2.01-S2.05…' : 'Search, or type 1-5, 8…'}
        groupBy={sheets ? 'discipline' : 'none'}
        currentCode={
          source.entries.find((entry) => entry.pageId === currentPageId)?.discipline?.code ?? null
        }
        initialTicked={initialTicked}
        noteOf={noteOf}
        {...(renderPicture ? { renderPicture } : {})}
        renderPreview={renderPreview}
        applyLabel={(count) => `Paste on ${count} ${source.noun}${count === 1 ? '' : 's'}`}
        warningLabel={(count) => `${count} by page corners`}
        onApply={(picked) => {
          onClose()
          onPaste(picked.map((row) => row.entry.pageId))
        }}
      />
    </TileWindowContext>
  )
}

/**
 * Levels… of Aligned to selected levels (PL1, PL5): the Level picker's searchable list (as
 * `LevelsPickerList`, `./levels-toolbar`) with checkboxes, each level with its views under it;
 * ticking a level ticks its covering view, a level without a view of the discipline is greyed
 * with why. Paste answers the refusal to show, or null when it pasted.
 */
export function PdfPasteLevelsDialog({
  open,
  onOpenChange,
  targets,
  onPaste,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  targets: PasteViewTargets | null
  onPaste: (viewKeys: string[]) => string | null
}) {
  return (
    <PdfDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Paste on levels"
      description="Paste the copied markups on these views, aligned by the project grid."
    >
      {open && targets && (
        <PasteLevelsContents targets={targets} onPaste={onPaste} onOpenChange={onOpenChange} />
      )}
    </PdfDialog>
  )
}

/** The views of `levelKeys` ticked: a level row toggles its preselected view (and unticks all). */
export function toggledPasteLevel(
  checked: readonly string[],
  level: Pick<PasteViewTargets['levels'][number], 'views' | 'preselected'>,
): string[] {
  const keys = level.views.map((view) => view.view.key)
  const any = keys.some((key) => checked.includes(key))
  if (any) return checked.filter((key) => !keys.includes(key))
  return level.preselected ? [...checked, level.preselected] : [...checked]
}

function PasteLevelsContents({
  targets,
  onPaste,
  onOpenChange,
}: {
  targets: PasteViewTargets
  onPaste: (viewKeys: string[]) => string | null
  onOpenChange: (open: boolean) => void
}) {
  const [checked, setChecked] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const toggle = (key: string) => {
    setError(null)
    setChecked((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key]))
  }
  const levels = useMemo(
    () => targets.levels.filter((level) => level.relation !== 'this' || level.views.length),
    [targets],
  )
  const submit = () => {
    const refusal = onPaste(checked)
    if (refusal) return setError(refusal)
    onOpenChange(false)
  }
  return (
    <>
      <PdfDialogBody>
        <Command className="max-h-[50vh]" data-paste-levels-picker="">
          <CommandInput aria-label="Search levels" placeholder="Search levels…" />
          <CommandList>
            <CommandEmpty>Nothing found</CommandEmpty>
            {levels.map((level) => {
              const keys = level.views.map((view) => view.view.key)
              const ticked = keys.some((key) => checked.includes(key))
              return (
                <CommandGroup key={level.level.id} data-paste-level={level.level.id}>
                  <CommandDetailItem
                    value={`level:${level.level.id}`}
                    keywords={[level.level.name]}
                    title={level.level.name}
                    secondary={level.relation === 'this' ? 'This level' : undefined}
                    disabled={!level.views.length}
                    trailing={
                      level.reason ? (
                        <span className="text-xs text-muted-foreground">{level.reason}</span>
                      ) : undefined
                    }
                    selected={ticked}
                    selectionMode="checkbox"
                    aria-checked={ticked}
                    onSelect={() => {
                      setError(null)
                      setChecked((now) => toggledPasteLevel(now, level))
                    }}
                  />
                  {level.views.length > 1 &&
                    level.views.map((view) => (
                      <CommandDetailItem
                        key={view.view.key}
                        className="pl-6"
                        value={`view:${view.view.key}`}
                        keywords={[level.level.name, view.label]}
                        title={view.label}
                        secondary={
                          view.view.key === level.preselected && view.covering
                            ? COVERING_VIEW_NOTE
                            : undefined
                        }
                        selected={checked.includes(view.view.key)}
                        selectionMode="checkbox"
                        aria-checked={checked.includes(view.view.key)}
                        onSelect={() => toggle(view.view.key)}
                      />
                    ))}
                </CommandGroup>
              )
            })}
          </CommandList>
        </Command>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel={
          checked.length
            ? `Paste on ${checked.length} ${checked.length === 1 ? 'view' : 'views'}`
            : 'Paste'
        }
        submitDisabled={!checked.length}
        onSubmit={submit}
      />
    </>
  )
}
