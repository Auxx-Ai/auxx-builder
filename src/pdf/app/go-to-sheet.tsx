/**
 * Go to sheet: Document › Go to sheet in the command search and the chord `GS`. A picker over the
 * project's register: the sheet number and title matched as they are typed (`matchSheets`, the
 * Sheets section's model: "m101" finds M-101, "roof plan" the titles), the discipline chips and
 * Drawings / Specs as in the Sheets section's header, current revisions only, in the section's
 * order; Up / Down, Enter, Escape. The picker's chips are its own and leave the tab's filter alone,
 * and so is its Collections dropdown: the list only, from All sheets, shown once the project has a
 * collection.
 *
 * - **Enter on the project's sheets tab** shows the sheet there: the tab's request path
 *   (`ProjectSheetTab.applyRequest`), which widens the scroll's filter when it hides the sheet
 *   (`revealPages`), then the app's `show` (as the Drawing index's Go to and a followed link).
 * - **Elsewhere in a project** (a member PDF, a board of the project) Enter opens the project's
 *   sheets tab at the sheet (`openProjectSheets` with `sheetId`, which reveals it the same way).
 * - **No project** (a PDF in no project, or a project without sheets): the action is disabled
 *   with `GO_TO_SHEET_NO_PROJECT`.
 * - **Hidden sheets**: the user's are left out unless only they match the query; then they are
 *   listed faded, "Hidden" as their secondary text, and Enter opens one in place (`revealPages`
 *   shows it for now, the filter stays).
 * - **⌘/Ctrl Enter** opens the sheet in a new Sheets tab of the project: a copy of the active tab
 *   when it is one of the project's, else every sheet.
 *
 * The register is the tab's live project on the sheets tab, else read through
 * `registerOfDocument` (`PdfSheetFileSource`: the shell's project of a member PDF, or a project's
 * own id), again each time the picker opens.
 */
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectSheet } from '../../persistence/project-register'
import { openProjectSheets } from '../../shell/project-sheets-route'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '../../ui/components/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../ui/components/dialog'
import { PressedButtons } from '../../ui/components/pressed-buttons'
import { cn } from '../../ui/lib/utils'
import { CollectionsDropdown } from '../panel/sheets-section/collections-dropdown'
import { type SheetMatch, matchSheets } from '../panel/sheets-section/go-to-sheet-model'
import {
  type SheetsGridFilter,
  type SheetsGridKind,
  sheetsGridFacets,
  toggledDiscipline,
} from '../panel/sheets-section/model'
import { type SheetCollectionChoice, sheetCollectionChoices } from '../project/sheet-collections'
import type { SheetRegister } from '../project/sheet-file-source'
import { useSheetHidden } from '../project/use-sheet-hidden'
import type { ProjectSheetTab } from './project-sheet-tab'

/** Why Go to sheet is off: the active tab is in no project with sheets. */
export const GO_TO_SHEET_NO_PROJECT = 'Open a project with sheets first'
/** The most rows drawn at once; typing narrows the rest. */
const GO_TO_SHEET_LIMIT = 200

const KIND_OPTIONS: readonly { value: SheetsGridKind; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'drawings', label: 'Drawings' },
  { value: 'specs', label: 'Specs' },
]

export interface GoToSheetOptions {
  /** The active PDF tab's document id (a project's sheets tab, a member PDF), or null. */
  activeId: string | null
  /** The project of the active board (a board tab), or null. */
  boardProjectId: string | null
  projectTab(id: string | null | undefined): ProjectSheetTab | null
  /** The register a document belongs to (`PdfSheetFileSource.registerOfDocument`). */
  registerOf(documentId: string): Promise<SheetRegister | null>
  /** Shows a page of an open tab (the app's `showPlace`). */
  show(documentId: string, pageId: string): void
  refused(message: string): void
}

export interface GoToSheet {
  /** Why Go to sheet cannot run now, or null (the action's `goToSheetReason`). */
  reason: string | null
  /** Opens the picker (the action's `run`). */
  open(): void
  /** The picker, rendered once by the app. */
  dialog: ReactNode
}

/** The register of a project's sheets tab; null: it holds no sheets yet. */
function registerOfTab(tab: ProjectSheetTab): SheetRegister | null {
  const project = tab.project()
  if (!project?.sheets?.length) return null
  return {
    projectId: tab.projectId,
    sheets: project.sheets,
    ...(project.sheetCollections ? { sheetCollections: project.sheetCollections } : {}),
  }
}

/** Go to sheet for the active tab (see the file comment). */
export function useGoToSheet(options: GoToSheetOptions): GoToSheet {
  const latest = useRef(options)
  latest.current = options
  const tab = options.projectTab(options.activeId)
  const lookupId = tab ? null : (options.activeId ?? options.boardProjectId)
  const [found, setFound] = useState<{ id: string; register: SheetRegister | null } | null>(null)
  useEffect(() => {
    if (!lookupId) return
    let live = true
    void latest.current
      .registerOf(lookupId)
      .catch(() => null)
      .then((register) => {
        if (live) setFound({ id: lookupId, register })
      })
    return () => {
      live = false
    }
  }, [lookupId])
  const register: SheetRegister | null = tab
    ? registerOfTab(tab)
    : lookupId && found?.id === lookupId
      ? found.register
      : null
  const [picker, setPicker] = useState<SheetRegister | null>(null)
  const hidden = useSheetHidden(picker?.projectId ?? null)

  const open = () => {
    const now = latest.current
    const shownTab = now.projectTab(now.activeId)
    if (shownTab) {
      const read = registerOfTab(shownTab)
      if (read) setPicker(read)
      else now.refused(GO_TO_SHEET_NO_PROJECT)
      return
    }
    const id = now.activeId ?? now.boardProjectId
    if (!id) return now.refused(GO_TO_SHEET_NO_PROJECT)
    // Read again: the register may have changed since the tab was opened.
    void now
      .registerOf(id)
      .catch(() => null)
      .then((read) => {
        if (read?.sheets.length) setPicker(read)
        else latest.current.refused(GO_TO_SHEET_NO_PROJECT)
      })
  }

  const go = (projectId: string, match: SheetMatch, newTab = false) => {
    setPicker(null)
    const now = latest.current
    const shownTab = now.projectTab(now.activeId)
    if (newTab) {
      if (!openProjectSheets({ projectId, sheetId: match.sheetId, newTab: 'tab' }))
        now.refused('This project’s sheets cannot be opened here.')
      return
    }
    if (shownTab && shownTab.projectId === projectId) {
      // The app's `show` widens the filter when it hides the sheet and waits for the view to
      // hold the page (`revealHidden`), as a Markups List row or a search hit does.
      if (match.revision.current) {
        now.show(shownTab.documentId, match.revision.pageId)
        return
      }
      void shownTab.applyRequest({ projectId, sheetId: match.sheetId }).then((pageId) => {
        if (pageId) latest.current.show(shownTab.documentId, pageId)
      })
      return
    }
    if (!openProjectSheets({ projectId, sheetId: match.sheetId }))
      now.refused('This project’s sheets cannot be opened here.')
  }

  return {
    reason: register ? null : GO_TO_SHEET_NO_PROJECT,
    open,
    dialog: (
      <GoToSheetDialog
        open={!!picker}
        sheets={picker?.sheets ?? EMPTY}
        // The tab's store holds a step not saved yet (its project document follows once it is).
        collections={
          picker ? sheetCollectionChoices(tab?.store()?.registerState() ?? picker) : NO_COLLECTIONS
        }
        hidden={hidden}
        onOpenChange={(next) => {
          if (!next) setPicker(null)
        }}
        onGo={(match, newTab) => picker && go(picker.projectId, match, newTab)}
      />
    ),
  }
}

const EMPTY: readonly ProjectSheet[] = []
const NO_COLLECTIONS: readonly SheetCollectionChoice[] = []
const NO_HIDDEN: ReadonlySet<string> = new Set()

/** The picker itself: a search field, the chips and the matching sheets. */
export function GoToSheetDialog({
  open,
  sheets,
  collections = NO_COLLECTIONS,
  hidden = NO_HIDDEN,
  onOpenChange,
  onGo,
}: {
  open: boolean
  sheets: readonly ProjectSheet[]
  /** The project's sheet collections; none: no dropdown (SC16). */
  collections?: readonly SheetCollectionChoice[]
  /** The user's hidden sheets of the project (HS5). */
  hidden?: ReadonlySet<string>
  onOpenChange(open: boolean): void
  /** `newTab`: ⌘/Ctrl Enter, the sheet in a new Sheets tab (STB4). */
  onGo(match: SheetMatch, newTab?: boolean): void
}) {
  const [query, setQuery] = useState('')
  const [disciplines, setDisciplines] = useState<SheetsGridFilter['disciplines']>([])
  const [kind, setKind] = useState<SheetsGridKind>('all')
  const [collectionId, setCollectionId] = useState<string | null>(null)
  const [selected, setSelected] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const collection = collections.find((each) => each.id === collectionId) ?? null
  const collectionSheetIds = collection?.sheetIds
  // A fresh picker each time it opens.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setDisciplines([])
    setKind('all')
    setCollectionId(null)
  }, [open])
  const facets = useMemo(
    () => sheetsGridFacets(sheets, [], { hidden, show: 'off' }),
    [sheets, hidden],
  )
  const matches = useMemo(
    () =>
      open
        ? matchSheets(sheets, query, {
            disciplines,
            kind,
            hidden,
            limit: GO_TO_SHEET_LIMIT + 1,
            ...(collectionSheetIds ? { collectionSheetIds } : {}),
          })
        : [],
    [open, sheets, query, disciplines, kind, hidden, collectionSheetIds],
  )
  const shown = matches.slice(0, GO_TO_SHEET_LIMIT)
  // The best match is the one Enter opens, whenever the list changes.
  const first = shown[0]?.key ?? ''
  useEffect(() => setSelected(first), [first, query, disciplines, kind, collectionSheetIds])
  const chipsFilter: SheetsGridFilter = {
    disciplines,
    kind,
    issueIds: [],
    revision: 'all',
    query: '',
  }
  // Chips keep the focus in the search field, so the arrows and Enter go on working.
  const keepFocus = (event: MouseEvent) => event.preventDefault()
  // So does a pick from the dropdown, once its menu has given the focus back.
  const focusSearch = (event: Event) => {
    event.preventDefault()
    searchRef.current?.focus()
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden p-0" data-testid="go-to-sheet">
        <DialogHeader className="sr-only">
          <DialogTitle>Go to sheet</DialogTitle>
          <DialogDescription>Type a sheet number or words of its title</DialogDescription>
        </DialogHeader>
        <Command
          shouldFilter={false}
          loop
          value={selected}
          onValueChange={setSelected}
          // ⌘/Ctrl Enter: the selected sheet in a new tab (the list's own Enter is held back).
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
            const match = shown.find((candidate) => candidate.key === selected)
            if (!match) return
            event.preventDefault()
            onGo(match, true)
          }}
        >
          <CommandInput
            ref={searchRef}
            autoFocus
            aria-label="Sheet number or title"
            placeholder="Sheet number or title (M-101, roof plan)"
            value={query}
            onValueChange={setQuery}
          />
          {(facets.disciplines.length > 1 ||
            collections.length > 0 ||
            (facets.specs > 0 && facets.drawings > 0)) && (
            <div
              className="flex flex-wrap items-center gap-1 border-b border-border/50 px-2 py-1.5 text-xs"
              data-go-to-sheet-chips
            >
              {facets.disciplines.length > 1 && (
                <div className="flex flex-wrap gap-1" role="group" aria-label="Disciplines">
                  {facets.disciplines.map((discipline) => {
                    const on = disciplines.includes(discipline.key)
                    return (
                      <button
                        key={discipline.key}
                        type="button"
                        aria-pressed={on}
                        title={`${discipline.label}: ${discipline.count}`}
                        data-go-to-sheet-discipline={discipline.key}
                        className={cn(
                          'min-w-7 rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium tabular-nums hover:bg-accent',
                          on && 'border-info bg-info/10 text-foreground',
                        )}
                        onMouseDown={keepFocus}
                        onClick={() =>
                          setDisciplines(toggledDiscipline(chipsFilter, discipline.key).disciplines)
                        }
                      >
                        {discipline.code}
                      </button>
                    )
                  })}
                </div>
              )}
              {collections.length > 0 && (
                <CollectionsDropdown
                  collections={collections}
                  active={collection}
                  onPick={setCollectionId}
                  hook="data-go-to-sheet-collections"
                  onCloseAutoFocus={focusSearch}
                />
              )}
              {facets.specs > 0 && facets.drawings > 0 && (
                <div className="ml-auto" onMouseDown={keepFocus}>
                  <PressedButtons
                    label="Drawings or specs"
                    options={KIND_OPTIONS}
                    value={kind}
                    onValueChange={setKind}
                  />
                </div>
              )}
            </div>
          )}
          <CommandList>
            <CommandEmpty>No sheet matches</CommandEmpty>
            {shown.length > 0 && (
              <CommandGroup>
                {shown.map((match) => (
                  <CommandDetailItem
                    key={match.key}
                    value={match.key}
                    title={match.number}
                    secondary={match.hidden ? 'Hidden' : match.title || undefined}
                    {...(match.hidden
                      ? { className: 'text-muted-foreground', 'data-go-to-sheet-hidden': true }
                      : {})}
                    trailing={
                      match.revision.label ? (
                        <span className="text-xs text-muted-foreground">
                          {match.revision.label}
                        </span>
                      ) : undefined
                    }
                    data-go-to-sheet-row={match.sheetId}
                    onSelect={() => onGo(match)}
                  />
                ))}
              </CommandGroup>
            )}
            {matches.length > GO_TO_SHEET_LIMIT && (
              <div className="px-3 py-1.5 text-xs text-muted-foreground">
                Type more of the number or title to see the rest
              </div>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
