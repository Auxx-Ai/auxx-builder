/**
 * The page picker (PDF scales across pages): which pages a command acts on, shared by the Calibrate
 * dialog, Copy scale, Detect scales, Detect rooms, Copy takeoff, Export, headers and footers and
 * hidden rules. A dropdown with This page, Selected pages (N) (disabled with "Select pages in the
 * Pages panel" when none), All pages and Pages…. Pages… opens the sheet picker over the dialog,
 * picking many; a button beside the dropdown shows the count ("8 pages", "8 sheets" on a project)
 * and opens it again. A typed range still works in its search field (SPK7). The value is the pure
 * `PdfPageTarget` (`../commands/page-target`); the caller resolves it when the command runs: picked
 * pages with none yet refuse with "Pick pages."
 *
 * What it lists is the active tab's (`PdfPagePickerSourceContext`, provided once by the app): only
 * pages of the document the dialog acts on, so on a filtered Sheets tab the sheets of its filter.
 * With no source (no pages tab) Pages… is not offered.
 */
import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '../../ui/components/button'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import {
  PAGE_TARGET_CHOICES,
  type PdfPageTarget,
  pagesOfPagesTarget,
  pagesTargetLabel,
  pageTargetOf,
} from '../commands/page-target'
import {
  entryIdsOfPages,
  pagesSheetPictures,
  SheetPickerPagePreview,
  SheetPickerPopover,
  type SheetPickerRow,
  sheetPickerSourceOf,
} from '../sheet-picker'
import type { PdfPagesSource } from './ports'

/** The active tab's pages or sheets, for every `PdfPagePicker` under it. */
export const PdfPagePickerSourceContext = createContext<PdfPagesSource | null>(null)

export interface PdfPagePickerProps {
  value: PdfPageTarget
  onChange: (value: PdfPageTarget) => void
  /** How many pages the Pages panel has selected (Selected pages is disabled at 0). */
  selectedCount: number
  /** The Pages panel's selection: what the sheet picker starts ticked when nothing is picked. */
  selectedPageIds?: readonly string[]
  /** This page's label, shown as "This page"; absent: "This page". */
  currentLabel?: string
  /** Leave This page out (a command with no current page of its own). */
  hideThisPage?: boolean
  /** The dropdown's accessible name. */
  label?: string
  /** The Pages… button's accessible name, before its count. */
  rangeLabel?: string
  disabled?: boolean
  /** Choices after the pages' in the same dropdown (Copy takeoff's levels). */
  moreChoices?: readonly { value: string; label: string; disabled?: boolean }[]
  /** The chosen one of `moreChoices`; absent: `value` shows. */
  moreValue?: string
  onMoreChange?: (value: string) => void
}

const NO_PAGES: readonly string[] = []

/**
 * The sheet picker of Pages…, mounted only while open: entries are read per opening. The tab's own
 * pages only, so a filtered Sheets tab lists its filter. Also a Scope's Selected sheets….
 */
export function PagesPopover({
  source,
  startPageIds,
  anchor,
  onApply,
  onClose,
}: {
  source: PdfPagesSource
  startPageIds: readonly string[]
  anchor: RefObject<Element | null>
  onApply: (pageIds: readonly string[]) => void
  onClose: () => void
}) {
  const { document, projectSheets, reader, contentOf, presentation } = source
  const { layerVisibility, pageId: currentPageId } = presentation
  const { noun, entries, ...filters } = useMemo(() => {
    const listed = sheetPickerSourceOf({ document, ...(projectSheets ? { projectSheets } : {}) })
    const inDocument = new Set(document.pages.map((page) => page.id))
    return { ...listed, entries: listed.entries.filter((entry) => inDocument.has(entry.pageId)) }
  }, [document, projectSheets])
  // A plain PDF's pages draw through its reader; a project's sheets from their stored pictures.
  const pictures = useMemo(
    () =>
      projectSheets
        ? null
        : {
            document,
            reader,
            ...(contentOf ? { contentOf } : {}),
            presentation: { layerVisibility },
          },
    [projectSheets, document, reader, contentOf, layerVisibility],
  )
  const renderPicture = useMemo(() => (pictures ? pagesSheetPictures(pictures) : null), [pictures])
  const renderPreview = useCallback(
    (row: SheetPickerRow | null) =>
      row && (
        <SheetPickerPagePreview
          entry={row.entry}
          noun={noun}
          document={document}
          pictures={pictures}
        />
      ),
    [noun, document, pictures],
  )
  const initialTicked = useMemo(
    () => entryIdsOfPages(entries, startPageIds),
    [entries, startPageIds],
  )
  const currentCode = entries.find((entry) => entry.pageId === currentPageId)?.discipline?.code
  return (
    <SheetPickerPopover
      open
      onOpenChange={(open) => open || onClose()}
      anchor={anchor}
      many
      noun={noun}
      entries={entries}
      {...filters}
      placeholder={noun === 'sheet' ? 'Search, or type A-201-A-205…' : 'Pages, or type 1-5, 8…'}
      {...(noun === 'sheet' ? { groupBy: 'discipline' as const } : {})}
      {...(currentCode ? { currentCode } : {})}
      {...(renderPicture ? { renderPicture } : {})}
      renderPreview={renderPreview}
      initialTicked={initialTicked}
      onApply={(picked) => onApply(picked.map((row) => row.entry.pageId))}
    />
  )
}

export function PdfPagePicker({
  value,
  onChange,
  selectedCount,
  selectedPageIds = NO_PAGES,
  currentLabel,
  hideThisPage,
  label = 'Apply to',
  rangeLabel = 'Pages to apply to',
  disabled,
  moreChoices = [],
  moreValue,
  onMoreChange,
}: PdfPagePickerProps) {
  const source = useContext(PdfPagePickerSourceContext)
  const [open, setOpen] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const pagesKind = value.kind === 'picked' || value.kind === 'range'
  const named = source && pagesKind ? pagesOfPagesTarget(source.document, value) : []
  const countText = pagesTargetLabel(named.length, source?.projectSheets ? 'sheet' : 'page')
  const close = () => {
    setOpen(false)
    // The picker's field leaves with it: the focus comes back to the dialog.
    button.current?.focus()
  }
  return (
    <div ref={row} className="flex w-full min-w-0 items-center gap-2" data-pdf-page-picker>
      <FieldInputAdapter
        kind="select"
        aria-label={label}
        value={moreValue ?? (pagesKind ? 'range' : value.kind)}
        disabled={disabled}
        onValueChange={(kind) => {
          if (moreChoices.some((choice) => choice.value === kind)) return onMoreChange?.(kind)
          if (kind !== 'range') return onChange(pageTargetOf(kind, value))
          onChange(pagesKind ? value : { kind: 'picked', pageIds: [] })
          setOpen(true)
        }}
      >
        {PAGE_TARGET_CHOICES.filter(
          (choice) =>
            !(hideThisPage && choice.kind === 'this') &&
            // No pages to list: Pages… shows only as what a saved or passed value holds.
            !(choice.kind === 'range' && !source && !pagesKind),
        ).map((choice) => (
          <option
            key={choice.kind}
            value={choice.kind}
            disabled={
              (choice.kind === 'selected' && selectedCount === 0) ||
              (choice.kind === 'range' && !source)
            }
          >
            {choice.kind === 'this' && currentLabel
              ? `${choice.label} (${currentLabel})`
              : choice.kind === 'selected'
                ? selectedCount === 0
                  ? `${choice.label}: select pages in the Pages panel`
                  : `${choice.label} (${selectedCount})`
                : choice.label}
          </option>
        ))}
        {moreChoices.map((choice) => (
          <option key={choice.value} value={choice.value} disabled={choice.disabled}>
            {choice.label}
          </option>
        ))}
      </FieldInputAdapter>
      {source && pagesKind && moreValue === undefined && (
        <Button
          ref={button}
          variant="outline"
          size="sm"
          className="shrink-0"
          aria-label={`${rangeLabel}: ${countText}`}
          disabled={disabled}
          onClick={() => setOpen(true)}
          data-pdf-page-picker-pages
        >
          {countText}
        </Button>
      )}
      {source && open && (
        <PagesPopover
          source={source}
          startPageIds={named.length ? named : selectedPageIds}
          anchor={row}
          onApply={(pageIds) => {
            onChange({ kind: 'picked', pageIds })
            close()
          }}
          onClose={close}
        />
      )}
    </div>
  )
}
