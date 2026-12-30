/**
 * Document › Headers and footers…: the document's setups edited in one dialog, saved by OK in one
 * undo step ("Edit headers and footers").
 *
 * - **Left:** the setups (Add, Duplicate, Rename, Delete), each with a switch that turns it off.
 * - **Center:** the six slots as two rows of three fields with field chips (Insert field), then
 *   Font, Margins (in the app's length units), Bates and Date when a slot uses them, and Pages
 *   (the page picker without This page, Skip first page, Odd/Even).
 * - **Right:** a live preview of a page with every enabled setup drawn, and a page stepper.
 *
 * A slot is a small editable field (`FieldTextEditor`): typed text and chips, never `{Page}`
 * tokens. A chip shows its value on the previewed page on hover; Enter starts a new line (three at
 * most).
 */
import { isElement, isHTMLElement, isHTMLTag } from '../../app-windows/dom-guards'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  SquarePen,
  Trash2,
} from 'lucide-react'
import { type MouseEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TEXT_FONT_FILES } from '../../geometry/text-fonts'
import { pageMmToShownMm, shownSizeMm } from '../../integrations/pdf/page-geometry'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Switch } from '../../ui/components/switch'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { cn } from '../../ui/lib/utils'
import { setHeaderFootersMutation } from '../commands/header-footers'
import { type PdfPageTarget, selectedPagesInOrder } from '../commands/page-target'
import type { PdfRunCommand } from '../inspector/run-command'
import { PdfColorField, PdfNumberField, PdfSelectField } from '../inspector/fields'
import { fontBoldUnavailableReason } from '../../geometry/font-family-options'
import { FontFamilyField } from '../../ui/font-family-select'
import { newPdfId, type PdfDocument, type PdfPage } from '../model/document'
import {
  createHeaderFooter,
  DEFAULT_BATES,
  FIELD_LABELS,
  HEADER_FOOTER_LIMITS,
  HEADER_FOOTER_SLOT_LABELS,
  headerFooterLayout,
  headerFooterListErrors,
  headerFooterPageIds,
  maxHeaderFooterMarginMm,
  PDF_HEADER_FOOTER_SLOTS,
  type PdfDateFormat,
  type PdfField,
  type PdfFieldRun,
  type PdfFieldText,
  type PdfHeaderFooter,
  type PdfHeaderFooterSlot,
  resolveField,
  setupUsesField,
  slotOverlapWarning,
} from '../model/header-footer'
import type { PdfReader } from '../../integrations/pdf/reader'
import { markupDisplayColor } from '../appearance/markup-contrast'
import {
  usePreviewAppearance,
  usePreviewPaper,
  useTonedPreview,
} from '../appearance/use-preview-tone'
import { useThumbnail } from '../panel/reader-data'
import { PdfDialog, PdfDialogActions } from '../settings/dialog-parts'
import { PdfPagePicker } from './page-picker'

export interface PdfHeaderFooterDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  run: PdfRunCommand
  /** The page the preview opens on. */
  currentPageId: string | null
  /** The Pages panel's selection (Selected pages). */
  selectedPageIds: readonly string[]
  /** The Author field's text. */
  author: string
  /** The margins' units (the app's length units). */
  units: 'mm' | 'in'
  /** The document's reader: the preview's page image; null draws a blank page. */
  reader?: PdfReader | null
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

export function PdfHeaderFooterDialog(props: PdfHeaderFooterDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Headers and footers"
      description="Text on every page or a range of pages, written into the pages on Export."
      size="content"
    >
      {props.open && <HeaderFooterContents {...props} />}
    </PdfDialog>
  )
}

/** The Insert field menu: each field, a date in its three formats. */
const INSERT_CHOICES: readonly { label: string; run: Extract<PdfFieldRun, { kind: 'field' }> }[] = [
  { label: 'Page number', run: { kind: 'field', field: 'page-number' } },
  { label: 'Page count', run: { kind: 'field', field: 'page-count' } },
  { label: 'Page label', run: { kind: 'field', field: 'page-label' } },
  { label: 'Document name', run: { kind: 'field', field: 'document-name' } },
  { label: 'Date (10/12/2026)', run: { kind: 'field', field: 'date', format: { date: 'short' } } },
  {
    label: 'Date (October 12, 2026)',
    run: { kind: 'field', field: 'date', format: { date: 'long' } },
  },
  { label: 'Date (2026-10-12)', run: { kind: 'field', field: 'date', format: { date: 'iso' } } },
  { label: 'Author', run: { kind: 'field', field: 'author' } },
  { label: 'Bates number', run: { kind: 'field', field: 'bates' } },
]

const DATE_FORMAT_SUFFIX: Readonly<Record<PdfDateFormat, string>> = {
  short: '',
  long: ' (long)',
  iso: ' (ISO)',
}

const chipLabel = (run: Extract<PdfFieldRun, { kind: 'field' }>) =>
  run.field === 'date'
    ? `${FIELD_LABELS.date}${DATE_FORMAT_SUFFIX[run.format?.date ?? 'short']}`
    : FIELD_LABELS[run.field]

const MM_PER_INCH = 25.4

const uniqueName = (base: string, taken: readonly PdfHeaderFooter[]) => {
  const names = new Set(taken.map((setup) => setup.name.trim().toLowerCase()))
  if (!names.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

function HeaderFooterContents({
  document,
  run,
  onOpenChange,
  currentPageId,
  selectedPageIds,
  author,
  units,
  reader,
}: PdfHeaderFooterDialogProps) {
  const [setups, setSetups] = useState<PdfHeaderFooter[]>(() =>
    structuredClone(document.records.headerFooters),
  )
  const [selectedId, setSelectedId] = useState<string | null>(setups[0]?.id ?? null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewIndex, setPreviewIndex] = useState(() =>
    Math.max(
      0,
      document.pages.findIndex((page) => page.id === currentPageId),
    ),
  )
  const setup = setups.find((item) => item.id === selectedId) ?? null
  const previewPage = document.pages[Math.min(previewIndex, document.pages.length - 1)]
  const now = useMemo(() => new Date(), [])

  const change = (patch: (draft: PdfHeaderFooter) => void) => {
    if (!setup) return
    setSetups((list) =>
      list.map((item) => {
        if (item.id !== setup.id) return item
        const next = structuredClone(item)
        patch(next)
        return next
      }),
    )
    setError(null)
  }

  const add = () => {
    const id = newPdfId()
    const name = uniqueName(setups.length ? 'Header and footer' : 'Footer', setups)
    setSetups((list) => [...list, createHeaderFooter(id, name)])
    setSelectedId(id)
    setError(null)
  }
  const duplicate = () => {
    if (!setup) return
    const id = newPdfId()
    setSetups((list) => [
      ...list,
      { ...structuredClone(setup), id, name: uniqueName(`${setup.name} copy`, list) },
    ])
    setSelectedId(id)
  }
  const remove = () => {
    if (!setup) return
    const index = setups.findIndex((item) => item.id === setup.id)
    const rest = setups.filter((item) => item.id !== setup.id)
    setSetups(rest)
    setSelectedId(rest[Math.min(index, rest.length - 1)]?.id ?? null)
    setError(null)
  }
  const rename = (id: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return setRenamingId(null)
    if (
      setups.some(
        (item) => item.id !== id && item.name.trim().toLowerCase() === trimmed.toLowerCase(),
      )
    )
      return setError(`Another setup is named "${trimmed}".`)
    setSetups((list) => list.map((item) => (item.id === id ? { ...item, name: trimmed } : item)))
    setRenamingId(null)
    setError(null)
  }

  const submit = () => {
    const errors = headerFooterListErrors(setups, document.pages)
    if (errors.length) return setError(errors[0])
    const refusal = run(setHeaderFootersMutation(setups))
    if (refusal) return setError(refusal)
    onOpenChange(false)
  }

  const fieldContext = (field: Extract<PdfFieldRun, { kind: 'field' }>) => {
    if (!setup || !previewPage) return ''
    const applied = headerFooterPageIds(document, setup)
    return resolveField(field, {
      pageIndex: document.pages.indexOf(previewPage),
      pageCount: document.pages.length,
      pageLabel: previewPage.label,
      documentName: document.name,
      author,
      now,
      batesIndex: Math.max(0, applied.indexOf(previewPage.id)),
      ...(setup.bates ? { bates: setup.bates } : {}),
      ...(setup.fixedDate ? { fixedDate: setup.fixedDate } : {}),
    })
  }

  const toUnit = (mm: number) => (units === 'in' ? mm / MM_PER_INCH : mm)
  const fromUnit = (value: number) => (units === 'in' ? value * MM_PER_INCH : value)
  const maxMargin = maxHeaderFooterMarginMm(document.pages)
  // Saved as Selected with their ids (no schema step): the panel's selection shows as Selected
  // pages, any other ids as picked pages.
  const savedIds = selectedPagesInOrder(document, setup?.pageIds ?? [])
  const pagesTarget: PdfPageTarget =
    setup?.pages.kind === 'selected' &&
    !(savedIds.length > 0 && sameIds(savedIds, selectedPagesInOrder(document, selectedPageIds)))
      ? { kind: 'picked', pageIds: savedIds }
      : (setup?.pages ?? { kind: 'all' })

  return (
    <>
      <div
        className="grid max-h-[min(70dvh,calc(100dvh-220px))] w-[min(68rem,95vw)] grid-cols-[11rem_minmax(0,1fr)_16rem] gap-0 overflow-hidden"
        data-testid="pdf-header-footer-dialog"
      >
        {/* Left: the setups. */}
        <div className="flex min-h-0 flex-col border-r">
          <ul
            className="min-h-0 flex-1 overflow-y-auto p-1.5"
            aria-label="Header and footer setups"
          >
            {setups.map((item) => (
              <li
                key={item.id}
                className={cn(
                  'flex items-center gap-2 rounded-md px-1.5 py-1 text-sm',
                  item.id === selectedId && 'bg-accent',
                )}
              >
                <Switch
                  aria-label={`${item.name} on`}
                  checked={item.enabled}
                  onCheckedChange={(on) =>
                    setSetups((list) =>
                      list.map((other) =>
                        other.id === item.id ? { ...other, enabled: on } : other,
                      ),
                    )
                  }
                />
                {renamingId === item.id ? (
                  <FieldInputAdapter
                    aria-label="Setup name"
                    autoFocus
                    defaultValue={item.name}
                    maxLength={HEADER_FOOTER_LIMITS.nameChars}
                    onBlur={(event) => rename(item.id, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        rename(item.id, event.currentTarget.value)
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        setRenamingId(null)
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left"
                    onClick={() => setSelectedId(item.id)}
                    onDoubleClick={() => setRenamingId(item.id)}
                  >
                    {item.name}
                  </button>
                )}
              </li>
            ))}
            {!setups.length && (
              <li className="px-1.5 py-2 text-xs text-muted-foreground">No headers or footers.</li>
            )}
          </ul>
          <div className="flex items-center gap-0.5 border-t p-1">
            <Button variant="ghost" size="icon-sm" aria-label="Add" title="Add" onClick={add}>
              <Plus />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Duplicate"
              title="Duplicate"
              disabled={!setup}
              onClick={duplicate}
            >
              <Copy />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Rename"
              title="Rename"
              disabled={!setup}
              onClick={() => setup && setRenamingId(setup.id)}
            >
              <SquarePen />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Delete"
              title="Delete"
              disabled={!setup}
              onClick={remove}
            >
              <Trash2 />
            </Button>
          </div>
        </div>

        {/* Center: the selected setup. */}
        <div className="min-h-0 overflow-y-auto p-3">
          {!setup ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
              <p>No header or footer yet.</p>
              <Button variant="outline" size="sm" onClick={add}>
                <Plus /> Add a header or footer
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {(['header', 'footer'] as const).map((row) => (
                <div key={row} className="grid grid-cols-3 gap-2">
                  {PDF_HEADER_FOOTER_SLOTS.filter((slot) => slot.startsWith(row)).map((slot) => (
                    <SlotField
                      key={`${setup.id}:${slot}`}
                      slot={slot}
                      value={setup.slots[slot]}
                      sample={fieldContext}
                      warning={slotOverlapWarning(document, setup, slot, {
                        author,
                        now,
                        limit: 200,
                      })}
                      onChange={(runs) =>
                        change((draft) => {
                          draft.slots[slot] = runs
                          if (runs.some((r) => r.kind === 'field' && r.field === 'bates'))
                            draft.bates ??= { ...DEFAULT_BATES }
                        })
                      }
                    />
                  ))}
                </div>
              ))}
              <FieldPanel
                orientation="horizontal"
                defaultLabelWidth={110}
                className="px-1.5 py-0.5"
              >
                <FontFamilyField
                  label="Font"
                  state={{ value: setup.font.family, mixed: false }}
                  onCommit={(family) => {
                    change((draft) => {
                      draft.font.family = family
                    })
                    return null
                  }}
                />
                <PdfNumberField
                  label="Size"
                  state={{ value: setup.font.sizePt, mixed: false }}
                  unit="pt"
                  min={HEADER_FOOTER_LIMITS.minSizePt}
                  max={HEADER_FOOTER_LIMITS.maxSizePt}
                  step={1}
                  onCommit={(sizePt) => {
                    if (
                      sizePt < HEADER_FOOTER_LIMITS.minSizePt ||
                      sizePt > HEADER_FOOTER_LIMITS.maxSizePt
                    )
                      return `Enter a size from ${HEADER_FOOTER_LIMITS.minSizePt} to ${HEADER_FOOTER_LIMITS.maxSizePt} pt.`
                    change((draft) => {
                      draft.font.sizePt = sizePt
                    })
                    return null
                  }}
                />
                <PdfColorField
                  label="Color"
                  state={{ value: setup.font.color, mixed: false }}
                  onCommit={(color) => {
                    if (!color) return null
                    change((draft) => {
                      draft.font.color = color.toLowerCase()
                    })
                    return null
                  }}
                />
                <FieldPanelRow title="Bold">
                  {/* A family without bold (FNTQ5): unavailable with its reason, the value kept. */}
                  <span
                    className="inline-flex"
                    title={fontBoldUnavailableReason(setup.font.family) ?? undefined}
                  >
                    <Checkbox
                      aria-label="Bold"
                      checked={setup.font.bold}
                      disabled={fontBoldUnavailableReason(setup.font.family) !== null}
                      onCheckedChange={(on) =>
                        change((draft) => {
                          draft.font.bold = on === true
                        })
                      }
                    />
                  </span>
                </FieldPanelRow>
                {(['top', 'bottom', 'left', 'right'] as const).map((side) => (
                  <PdfNumberField
                    key={side}
                    label={`Margin ${side}`}
                    state={{
                      value: Math.round(toUnit(setup.marginsMm[side]) * 1000) / 1000,
                      mixed: false,
                    }}
                    unit={units}
                    min={0}
                    step={units === 'in' ? 0.125 : 1}
                    onCommit={(value) => {
                      const mm = fromUnit(value)
                      if (mm < 0 || mm > maxMargin + 1e-9)
                        return 'Margins run from 0 to half the smallest page side.'
                      change((draft) => {
                        draft.marginsMm[side] = mm
                      })
                      return null
                    }}
                  />
                ))}
                {setupUsesField(setup, 'bates') && <BatesRows setup={setup} change={change} />}
                {setupUsesField(setup, 'date') && <DateRows setup={setup} change={change} />}
                <FieldPanelRow title="Pages">
                  <PdfPagePicker
                    value={pagesTarget}
                    hideThisPage
                    selectedCount={selectedPageIds.length}
                    selectedPageIds={selectedPageIds}
                    label="Pages"
                    rangeLabel="Pages to apply to"
                    onChange={(next) =>
                      change((draft) => {
                        if (next.kind === 'this') return
                        if (next.kind === 'picked') {
                          draft.pages = { kind: 'selected' }
                          draft.pageIds = [...next.pageIds]
                          return
                        }
                        draft.pages = next
                        if (next.kind === 'selected')
                          draft.pageIds = selectedPagesInOrder(document, selectedPageIds)
                        else delete draft.pageIds
                      })
                    }
                  />
                </FieldPanelRow>
                <FieldPanelRow title="Skip first page">
                  <Checkbox
                    aria-label="Skip first page"
                    checked={setup.skipFirst}
                    onCheckedChange={(on) =>
                      change((draft) => {
                        draft.skipFirst = on === true
                      })
                    }
                  />
                </FieldPanelRow>
                <PdfSelectField
                  label="Odd/Even"
                  state={{ value: setup.parity, mixed: false }}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'odd', label: 'Odd pages' },
                    { value: 'even', label: 'Even pages' },
                  ]}
                  onCommit={(parity) => {
                    change((draft) => {
                      draft.parity = parity
                    })
                    return null
                  }}
                />
              </FieldPanel>
            </div>
          )}
        </div>

        {/* Right: the preview. */}
        <div className="flex min-h-0 flex-col gap-2 border-l p-3">
          {previewPage && (
            <HeaderFooterPreview
              document={document}
              setups={setups}
              page={previewPage}
              author={author}
              now={now}
              reader={reader ?? null}
            />
          )}
          <div className="flex items-center justify-center gap-1 text-xs">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Previous page"
              disabled={previewIndex <= 0}
              onClick={() => setPreviewIndex((index) => Math.max(0, index - 1))}
            >
              <ChevronLeft />
            </Button>
            <span data-testid="pdf-header-footer-preview-page">
              {previewIndex + 1} of {document.pages.length}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next page"
              disabled={previewIndex >= document.pages.length - 1}
              onClick={() =>
                setPreviewIndex((index) => Math.min(document.pages.length - 1, index + 1))
              }
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel="OK"
        onSubmit={submit}
      />
    </>
  )
}

type Change = (patch: (draft: PdfHeaderFooter) => void) => void

function BatesRows({ setup, change }: { setup: PdfHeaderFooter; change: Change }) {
  const bates = setup.bates ?? DEFAULT_BATES
  const text = (key: 'prefix' | 'suffix', label: string) => (
    <FieldPanelRow title={label}>
      <FieldInputAdapter
        aria-label={label}
        value={bates[key]}
        maxLength={50}
        onChange={(event) =>
          change((draft) => {
            draft.bates = { ...(draft.bates ?? DEFAULT_BATES), [key]: event.target.value }
          })
        }
      />
    </FieldPanelRow>
  )
  return (
    <>
      {text('prefix', 'Bates prefix')}
      <PdfNumberField
        label="Bates start"
        state={{ value: bates.start, mixed: false }}
        min={0}
        step={1}
        integer
        onCommit={(start) => {
          if (!Number.isSafeInteger(start) || start < 0) return 'Enter a whole number from 0.'
          change((draft) => {
            draft.bates = { ...(draft.bates ?? DEFAULT_BATES), start }
          })
          return null
        }}
      />
      <PdfNumberField
        label="Bates digits"
        state={{ value: bates.digits, mixed: false }}
        min={HEADER_FOOTER_LIMITS.minDigits}
        max={HEADER_FOOTER_LIMITS.maxDigits}
        step={1}
        integer
        onCommit={(digits) => {
          if (digits < HEADER_FOOTER_LIMITS.minDigits || digits > HEADER_FOOTER_LIMITS.maxDigits)
            return `Enter ${HEADER_FOOTER_LIMITS.minDigits} to ${HEADER_FOOTER_LIMITS.maxDigits} digits.`
          change((draft) => {
            draft.bates = { ...(draft.bates ?? DEFAULT_BATES), digits }
          })
          return null
        }}
      />
      {text('suffix', 'Bates suffix')}
    </>
  )
}

/** The setup's dates: Export date or Fixed date (every Date field of the setup follows it). */
function DateRows({ setup, change }: { setup: PdfHeaderFooter; change: Change }) {
  const fixed = PDF_HEADER_FOOTER_SLOTS.some((slot) =>
    setup.slots[slot].some(
      (run) => run.kind === 'field' && run.field === 'date' && run.format?.dateSource === 'fixed',
    ),
  )
  const setSource = (source: 'export' | 'fixed') =>
    change((draft) => {
      for (const slot of PDF_HEADER_FOOTER_SLOTS)
        draft.slots[slot] = draft.slots[slot].map((run) =>
          run.kind === 'field' && run.field === 'date'
            ? { ...run, format: { ...run.format, dateSource: source } }
            : run,
        )
      if (source === 'fixed' && !draft.fixedDate) {
        const now = new Date()
        draft.fixedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      }
    })
  return (
    <>
      <PdfSelectField
        label="Date"
        state={{ value: fixed ? 'fixed' : 'export', mixed: false }}
        options={[
          { value: 'export', label: 'Export date' },
          { value: 'fixed', label: 'Fixed date' },
        ]}
        onCommit={(source) => {
          setSource(source)
          return null
        }}
      />
      {fixed && (
        <FieldPanelRow title="Fixed date">
          <FieldInputAdapter
            kind="date"
            aria-label="Fixed date"
            required
            value={setup.fixedDate ?? ''}
            onValueChange={(value) =>
              change((draft) => {
                if (value) draft.fixedDate = value
              })
            }
          />
        </FieldPanelRow>
      )}
    </>
  )
}

// ── Slot fields ──────────────────────────────────────────────────────────────────────────────

function SlotField({
  slot,
  value,
  sample,
  warning,
  onChange,
}: {
  slot: PdfHeaderFooterSlot
  value: PdfFieldText
  sample: (run: Extract<PdfFieldRun, { kind: 'field' }>) => string
  warning: string | null
  onChange: (runs: PdfFieldText) => void
}) {
  const label = HEADER_FOOTER_SLOT_LABELS[slot]
  const editor = useRef<FieldTextEditorHandle | null>(null)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {warning && (
          <AlertTriangle
            className="size-3.5 text-warning"
            aria-label={warning}
            data-testid={`pdf-header-footer-overlap-${slot}`}
          >
            <title>{warning}</title>
          </AlertTriangle>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="xs" aria-label={`Insert field: ${label}`}>
              Insert field
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              // Back into the field, after the inserted chip.
              event.preventDefault()
              editor.current?.focus()
            }}
          >
            {INSERT_CHOICES.map((choice) => (
              <DropdownMenuItem
                key={choice.label}
                onSelect={() => editor.current?.insert(choice.run)}
              >
                {choice.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <FieldTextEditor
        handleRef={editor}
        label={label}
        value={value}
        sample={sample}
        onChange={onChange}
      />
    </div>
  )
}

interface FieldTextEditorHandle {
  insert(run: Extract<PdfFieldRun, { kind: 'field' }>): void
  /** Focuses the field with the caret where it was (after an inserted chip). */
  focus(): void
}

const isField = (run: PdfFieldRun): run is Extract<PdfFieldRun, { kind: 'field' }> =>
  run.kind === 'field'

/** The runs of an editor's DOM: text, chips (`data-field`), line breaks. */
function readRuns(root: HTMLElement): PdfFieldText {
  const out: PdfFieldText = []
  const literal = (text: string) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last?.kind === 'literal') last.text += text
    else out.push({ kind: 'literal', text })
  }
  const walk = (node: Node, first: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) return literal(node.textContent ?? '')
    if (!isHTMLElement(node)) return
    if (node.dataset.field) {
      const format = node.dataset.format ? JSON.parse(node.dataset.format) : undefined
      out.push({
        kind: 'field',
        field: node.dataset.field as PdfField,
        ...(format ? { format } : {}),
      })
      return
    }
    if (node.tagName === 'BR') return literal('\n')
    // A block the browser made for a new line.
    if ((node.tagName === 'DIV' || node.tagName === 'P') && !first) literal('\n')
    node.childNodes.forEach((child, index) => walk(child, index === 0))
  }
  root.childNodes.forEach((child, index) => walk(child, index === 0))
  // A trailing line break the browser keeps for the caret is not text.
  const last = out[out.length - 1]
  if (last?.kind !== 'literal') return out
  if (last.text.endsWith('\n\n')) last.text = last.text.slice(0, -1)
  // That break alone behind a chip inserted on the empty last line.
  else if (last.text === '\n' && out[out.length - 2]?.kind === 'field') out.pop()
  return out
}

const isEmptyText = (node: Node | null | undefined) =>
  node?.nodeType === Node.TEXT_NODE && !node.textContent

/** The next node that way, past the empty text nodes inserting a chip leaves. */
function besideNode(node: Node, back: boolean): Node | null {
  let next = back ? node.previousSibling : node.nextSibling
  while (next && isEmptyText(next)) next = back ? next.previousSibling : next.nextSibling
  return next
}

/**
 * Removes the line break beside the caret when it touches a chip, where browsers won't (Backspace
 * leaves it, Delete takes the chip too, `execCommand` refuses): the DOM is edited directly. A line
 * break here is a `\n` of a text node or a `<br>`, never a block (Enter is `insertLineBreak`).
 */
function deleteLineBreakAtChip(root: HTMLElement, direction: -1 | 1): boolean {
  const selection = root.ownerDocument.getSelection()
  const caret = selection?.anchorNode
  if (!selection?.isCollapsed || !caret) return false
  const back = direction < 0
  const step = back ? -1 : 0
  const atEdge = isElement(caret) || !caret.textContent
  let node: Node | null | undefined = isElement(caret)
    ? caret.childNodes[selection.anchorOffset + step]
    : caret
  if (node && isEmptyText(node)) node = besideNode(node, back)
  if (!node) return false
  const isChip = (near: Node | null) => isHTMLElement(near) && !!near.dataset.field
  if (isHTMLTag(node, 'br')) {
    if (!isChip(besideNode(node, true)) && !isChip(besideNode(node, false))) return false
    node.remove()
    return true
  }
  if (node.nodeType !== Node.TEXT_NODE) return false
  const data = node.textContent ?? ''
  const at = atEdge ? (back ? data.length - 1 : 0) : selection.anchorOffset + step
  if (data[at] !== '\n') return false
  const previous = at === 0 ? besideNode(node, true) : null
  const next = at === data.length - 1 ? besideNode(node, false) : null
  if (!isChip(previous) && !isChip(next)) return false
  node.textContent = data.slice(0, at) + data.slice(at + 1)
  selection.collapse(node, at)
  return true
}

function chipNode(run: Extract<PdfFieldRun, { kind: 'field' }>, sample: string): HTMLElement {
  const chip = globalThis.document.createElement('span')
  chip.contentEditable = 'false'
  chip.dataset.field = run.field
  if (run.format) chip.dataset.format = JSON.stringify(run.format)
  chip.className =
    'mx-px inline-block rounded bg-info/15 px-1 text-[11px] leading-4 text-info select-none'
  chip.textContent = chipLabel(run)
  chip.title = sample
  return chip
}

function FieldTextEditor({
  handleRef,
  label,
  value,
  sample,
  onChange,
}: {
  handleRef: { current: FieldTextEditorHandle | null }
  label: string
  value: PdfFieldText
  sample: (run: Extract<PdfFieldRun, { kind: 'field' }>) => string
  onChange: (runs: PdfFieldText) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const shown = useRef<string>('')
  const range = useRef<Range | null>(null)
  const emit = () => {
    const el = root.current
    if (!el) return
    const runs = readRuns(el)
    shown.current = JSON.stringify(runs)
    onChange(runs)
  }
  // Writes the DOM only when the value is not what the editor shows (opening, another setup).
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const key = JSON.stringify(value)
    if (key !== shown.current) {
      el.replaceChildren(
        ...value.map((run) =>
          isField(run) ? chipNode(run, sample(run)) : globalThis.document.createTextNode(run.text),
        ),
      )
      shown.current = key
    }
    // Chips show their value on the previewed page.
    for (const chip of el.querySelectorAll<HTMLElement>('[data-field]')) {
      const format = chip.dataset.format ? JSON.parse(chip.dataset.format) : undefined
      chip.title = sample({
        kind: 'field',
        field: chip.dataset.field as PdfField,
        ...(format ? { format } : {}),
      })
    }
  })
  const keepRange = () => {
    const selection = globalThis.getSelection()
    const el = root.current
    if (el && selection?.rangeCount && el.contains(selection.getRangeAt(0).startContainer))
      range.current = selection.getRangeAt(0).cloneRange()
  }
  /** WebKit leaves the caret where it was when a click lands on the empty line above a chip. */
  const placeCaret = (event: MouseEvent<HTMLDivElement>) => {
    const owner = event.currentTarget.ownerDocument
    const selection = owner.getSelection()
    if (event.shiftKey || !selection?.isCollapsed) return
    if (isElement(event.target) && event.target.closest('[data-field]')) return
    const at = owner.caretRangeFromPoint?.(event.clientX, event.clientY)
    if (!at || !event.currentTarget.contains(at.startContainer)) return
    selection.collapse(at.startContainer, at.startOffset)
    keepRange()
  }
  handleRef.current = {
    insert(run) {
      const el = root.current
      if (!el) return
      const chip = chipNode(run, sample(run))
      const at = range.current && el.contains(range.current.startContainer) ? range.current : null
      if (at) {
        at.deleteContents()
        at.insertNode(chip)
      } else el.appendChild(chip)
      const after = globalThis.document.createRange()
      after.setStartAfter(chip)
      after.collapse(true)
      range.current = after
      emit()
    },
    focus() {
      const el = root.current
      if (!el) return
      el.focus()
      if (range.current && el.contains(range.current.startContainer)) {
        const selection = globalThis.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range.current)
      }
    },
  }
  return (
    <div
      ref={root}
      role="textbox"
      tabIndex={0}
      aria-label={label}
      aria-multiline="true"
      contentEditable
      suppressContentEditableWarning
      data-header-footer-slot
      className="min-h-14 rounded-md border bg-transparent px-2 py-1 text-xs leading-5 break-words whitespace-pre-wrap focus:outline-none focus-visible:border-info"
      onInput={emit}
      onKeyUp={keepRange}
      onMouseUp={keepRange}
      onBlur={keepRange}
      onClick={placeCaret}
      onKeyDown={(event) => {
        if (event.key === 'Backspace' || event.key === 'Delete') {
          if (!deleteLineBreakAtChip(event.currentTarget, event.key === 'Delete' ? 1 : -1)) return
          event.preventDefault()
          keepRange()
          emit()
          return
        }
        if (event.key !== 'Enter' || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        const lines =
          (
            readRuns(event.currentTarget)
              .map((r) => (r.kind === 'literal' ? r.text : ''))
              .join('')
              .match(/\n/g) ?? []
          ).length + 1
        if (lines >= HEADER_FOOTER_LIMITS.slotLines) return
        event.currentTarget.ownerDocument.execCommand('insertLineBreak')
      }}
      onPaste={(event) => {
        event.preventDefault()
        const text = event.clipboardData.getData('text/plain')
        const owner = event.currentTarget.ownerDocument
        text.split(/\r\n?|\n/).forEach((line, index) => {
          if (index > 0) owner.execCommand('insertLineBreak')
          if (line) owner.execCommand('insertText', false, line)
        })
      }}
    />
  )
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────

function HeaderFooterPreview({
  document,
  setups,
  page,
  author,
  now,
  reader,
}: {
  document: PdfDocument
  setups: readonly PdfHeaderFooter[]
  page: PdfPage
  author: string
  now: Date
  reader: PdfReader | null
}) {
  const size = { widthMm: page.widthMm, heightMm: page.heightMm }
  const shown = shownSizeMm(size, page.rotation)
  const image = useThumbnail(reader, page.sourceIndex, page.rotation, NO_LAYERS, true)
  const look = usePreviewAppearance()
  const shownUrl = useTonedPreview(image.url)
  const paper = usePreviewPaper()
  const lines = setups.flatMap((setup) => {
    const layout = headerFooterLayout(document, setup, page, now, { author })
    if (!layout) return []
    return layout.slots.flatMap((slot) =>
      slot.lines.map((line, index) => ({
        key: `${setup.id}:${slot.slot}:${index}`,
        at: pageMmToShownMm(size, page.rotation, line.start),
        text: line.text,
        font: slot.font,
      })),
    )
  })
  return (
    <svg
      viewBox={`0 0 ${shown.widthMm} ${shown.heightMm}`}
      className="max-h-full w-full flex-1 rounded-sm border bg-white"
      role="img"
      aria-label={`Preview of page ${page.label}`}
      data-testid="pdf-header-footer-preview"
      style={paper}
    >
      {shownUrl && (
        <image href={shownUrl} x={0} y={0} width={shown.widthMm} height={shown.heightMm} />
      )}
      {lines.map((line) => (
        <text
          key={line.key}
          x={line.at.x}
          y={line.at.y}
          fontSize={line.font.sizePt * (25.4 / 72)}
          fontFamily={`'${TEXT_FONT_FILES[line.font.family].name}', ${TEXT_FONT_FILES[line.font.family].generic}`}
          fontWeight={line.font.bold ? 700 : 400}
          fill={markupDisplayColor(line.font.color, look)}
          xmlSpace="preserve"
        >
          {line.text}
        </text>
      ))}
    </svg>
  )
}

const NO_LAYERS: Readonly<Record<string, boolean>> = Object.freeze({})
