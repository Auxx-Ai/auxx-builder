/**
 * The Guide tile: a follower tile in the bottom strip, as the Markups List. It follows the
 * selection: the entries the selected markups' condition links (`guideEntryIds`), each with its
 * title, summary, body and images; with nothing selected, or a condition that links none, the
 * guide's index at the takeoff's phase, by kind. A row of the index (or a row of a markup's
 * Inspector Guide section) shows that entry until it is closed or a new selection. A wide tile is
 * split: the index stays on the left (the shown entries marked) and the entries read on the right,
 * the divider between them dragged; a narrow one drills in, with Back.
 */
import { ArrowLeft, Pencil, X } from 'lucide-react'
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  DRAWING_PHASE_LABELS,
  type DrawingPhase,
  GUIDE_ENTRY_KIND_LABELS,
  type GuideCategoryMatch,
  type GuideEntryPatch,
  type GuideImage,
  guideDisciplineLabel,
  type MergedGuide,
  type MergedGuideEntry,
} from '../../guides'
import { ownerWindow } from '../../app-windows/owner'
import { PDF_ONLY } from '../../config/app-edition'
import { usePlatform } from '../../platform/platform-context'
import { Button } from '../../ui/components/button'
import { RESIZE_HANDLE_X } from '../../ui/lib/resize-handle'
import { cn } from '../../ui/lib/utils'
import { Input } from '../../ui/components/input'
import { EmptySection } from '../../ui/components/section'
import { Textarea } from '../../ui/components/textarea'
import { IconButton } from '../../ui/components/icon-button'
import { TileToolbar, TileToolbarTitle } from '../../ui/components/tile-toolbar'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { GuideKindIcon } from '../../ui/guide-kind-icon'
import { markdownToRichText, richTextToMarkdown } from '../../model/markdown-rich-text'
import { RichTextField } from '../../ui/rich-text-field'
import { RichTextView } from '../../ui/rich-text-view'
import { GuideCategoriesField, type GuideCategoriesSource } from './guide-categories-field'
import { guideIndexGroups, linkedEntries, type MarkupGuideLink } from './guide-links'
import { type GuideEditing, useGuideEditing } from './guides-context'

export interface GuidePanelProps {
  guides: readonly MergedGuide[]
  /** The takeoff's phase (the index's filter); undefined: not set. */
  phase: DrawingPhase | undefined
  /** The selected markups' condition and its entries, or null. */
  link: MarkupGuideLink | null
  /** An entry asked for (an index row, the Inspector's Guide section); null: follow the selection. */
  focus: string | null
  onFocus(entryId: string | null): void
  /** The open PDF's category sets, for an entry's Categories; absent without a PDF. */
  categories?: GuideCategoriesSource
}

/** Below this width the tile shows the index or the entries, not both (an entry drills in). */
const SPLIT_MIN_WIDTH = 480
const INDEX_DEFAULT_WIDTH = 260
const INDEX_MIN_WIDTH = 160
const ENTRIES_MIN_WIDTH = 220

export function GuidePanel({ guides, phase, link, focus, onFocus, categories }: GuidePanelProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const width = useWidth(rootRef)
  const [indexWidth, setIndexWidth] = useState(INDEX_DEFAULT_WIDTH)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const split = width >= SPLIT_MIN_WIDTH
  const maxIndexWidth = Math.max(INDEX_MIN_WIDTH, width - ENTRIES_MIN_WIDTH)
  const shownIndexWidth = Math.min(Math.max(indexWidth, INDEX_MIN_WIDTH), maxIndexWidth)
  const resize = (next: number) =>
    setIndexWidth(Math.min(Math.max(next, INDEX_MIN_WIDTH), maxIndexWidth))

  const focused = focus ? linkedEntries(guides, [focus]) : []
  const linked = link ? linkedEntries(guides, link.entryIds) : []
  const phaseText = phase ? DRAWING_PHASE_LABELS[phase] : 'Phase not set'
  const indexTitle = `${guides.map((guide) => guideDisciplineLabel(guide.discipline)).join(', ') || 'Guide'} · ${phaseText}`
  const shown = focused.length ? focused : link && linked.length ? linked : []
  const shownIds = new Set(shown.map((row) => row.merged.entry.id))
  const title = focused.length
    ? focused[0].merged.entry.title
    : link && linked.length
      ? `${link.conditionName} · ${linked.length} ${linked.length === 1 ? 'entry' : 'entries'}`
      : indexTitle
  const groups = guideIndexGroups(guides, phase)
  const index = groups.length ? (
    <div role="list" aria-label="Guide index" data-guide-index="">
      {groups.map((group) => (
        <div key={group.kind} role="group" aria-label={GUIDE_ENTRY_KIND_LABELS[group.kind].many}>
          <TreeRow
            compact
            icon={<GuideKindIcon kind={group.kind} />}
            label={GUIDE_ENTRY_KIND_LABELS[group.kind].many}
            secondary={String(group.rows.length)}
            secondaryClassName="tabular-nums"
          />
          <TreeRowList
            items={group.rows}
            getKey={(row) => `${row.guide.discipline}:${row.merged.entry.id}`}
            renderRow={(row) => (
              <div role="listitem">
                <TreeRow
                  compact
                  depth={1}
                  label={row.merged.entry.title}
                  secondary={row.merged.entry.id}
                  description={row.merged.entry.summary || undefined}
                  active={split && shownIds.has(row.merged.entry.id)}
                  onRowClick={() => onFocus(row.merged.entry.id)}
                  rowProps={{ 'data-guide-entry': row.merged.entry.id }}
                />
              </div>
            )}
          />
        </div>
      ))}
    </div>
  ) : (
    <EmptySection
      className="m-3"
      title="No guide entries"
      description={
        guides.length
          ? `No entry applies at ${phaseText}.`
          : `No guide in the library.${PDF_ONLY ? '' : ' Make one with File › New › Guide in the Estimator.'}`
      }
    />
  )
  const entries = shown.length ? (
    <EntryList rows={shown} categories={categories} />
  ) : (
    <EmptySection
      className="m-3"
      title="No entry open"
      description="Choose an entry in the index to read it here."
    />
  )

  return (
    <div
      ref={rootRef}
      // The canvas's floating toolbar (`.scene-toolbar`, 42px up, about 32px tall) covers the
      // tile's last rows: the panes scroll their ends clear of it.
      className="flex h-full min-h-0 flex-col text-xs [--guide-tile-clearance:5rem]"
      data-pdf-guide-tile=""
      data-guide-split={split ? '' : undefined}
    >
      <TileToolbar data-testid="pdf-guide-tile-header">
        <TileToolbarTitle className="min-w-0 flex-1 truncate">{title}</TileToolbarTitle>
        {focused.length > 0 && (
          // Split, the index stays in view: the button closes the entry. Narrow, it goes back.
          <IconButton
            size="icon-xs"
            label={
              split
                ? 'Close the entry'
                : link && linked.length
                  ? 'Back to the condition'
                  : 'Back to the index'
            }
            onClick={() => onFocus(null)}
          >
            {split ? <X /> : <ArrowLeft />}
          </IconButton>
        )}
      </TileToolbar>
      {split ? (
        <div className="relative flex min-h-0 flex-1">
          <div
            className="min-h-0 shrink-0 overflow-auto border-r border-border pb-(--guide-tile-clearance)"
            style={{ width: shownIndexWidth }}
          >
            {index}
          </div>
          <div
            role="separator"
            aria-label="Resize guide index"
            aria-orientation="vertical"
            aria-valuenow={shownIndexWidth}
            aria-valuemin={INDEX_MIN_WIDTH}
            aria-valuemax={maxIndexWidth}
            tabIndex={0}
            // Centred on the index's right rule, where its line shows.
            className={cn(
              'absolute inset-y-0 z-10 w-[5px] -translate-x-[3px] touch-none cursor-col-resize',
              RESIZE_HANDLE_X,
            )}
            style={{ left: shownIndexWidth }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                resize(shownIndexWidth + (event.key === 'ArrowRight' ? 20 : -20))
              }
            }}
            onPointerDown={(event) => {
              event.preventDefault()
              drag.current = { x: event.clientX, width: shownIndexWidth }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={(event) => {
              if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId))
                resize(drag.current.width + event.clientX - drag.current.x)
            }}
            onPointerUp={(event) => {
              drag.current = null
              event.currentTarget.releasePointerCapture(event.pointerId)
            }}
            onLostPointerCapture={() => {
              drag.current = null
            }}
          />
          <div
            className="min-h-0 min-w-0 flex-1 overflow-auto pb-(--guide-tile-clearance)"
            data-guide-entries=""
          >
            {entries}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto pb-(--guide-tile-clearance)">
          {shown.length ? entries : index}
        </div>
      )}
    </div>
  )
}

/** The element's width, kept current as it resizes; 0 until measured. */
function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.getBoundingClientRect().width)
    const observer = new (ownerWindow(element).ResizeObserver)(([entry]) =>
      setWidth(entry.contentRect.width),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

/** The rich text field's look in the tile (the tile's 12 px text). */
const BODY_DEFAULTS = {
  family: 'inter' as const,
  sizePt: 9,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#000000',
  align: 'left' as const,
  lineSpacing: 1.5,
}

type EntryRow = { guide: MergedGuide; merged: MergedGuideEntry }

/** The entries shown whole: kind, title, summary, body and images; each edited in place. */
function EntryList({
  rows,
  categories,
}: {
  rows: EntryRow[]
  categories: GuideCategoriesSource | undefined
}) {
  const editing = useGuideEditing()
  return (
    <div className="flex flex-col divide-y divide-border">
      {rows.map((row) => (
        <EntryArticle
          key={`${row.guide.discipline}:${row.merged.entry.id}`}
          row={row}
          editing={editing}
          categories={categories}
        />
      ))}
    </div>
  )
}

/** Category matches as one line: `Production = Podium, Tower typical; Level`. */
const categoriesLine = (categories: readonly GuideCategoryMatch[]): string =>
  categories
    .map((match) =>
      match.values?.length ? `${match.set} = ${match.values.join(', ')}` : match.set,
    )
    .join('; ')

/**
 * One entry: read, or (Edit) its title, summary, body and Categories as fields, saved together to
 * the company guide as one revision. Edit is disabled with the reason for anyone but an admin (TG2).
 */
function EntryArticle({
  row,
  editing,
  categories,
}: {
  row: EntryRow
  editing: GuideEditing
  categories: GuideCategoriesSource | undefined
}) {
  const { guide, merged } = row
  const { entry } = merged
  const refusal = editing.refusal(guide, merged)
  const [draft, setDraft] = useState<{
    title: string
    summary: string
    body: string
    categories: GuideCategoryMatch[]
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rich = useMemo(() => markdownToRichText(entry.body), [entry.body])
  const cancel = () => {
    setDraft(null)
    setError(null)
  }
  const save = async () => {
    if (!draft) return
    const patch: GuideEntryPatch = {}
    const title = draft.title.trim()
    const summary = draft.summary.trim()
    if (title !== entry.title) patch.title = title
    if (summary !== entry.summary) patch.summary = summary
    // The field writes the body back in its own Markdown: unchanged text is not a change.
    if (draft.body !== entry.body && draft.body !== richTextToMarkdown(rich))
      patch.body = draft.body
    if (JSON.stringify(draft.categories) !== JSON.stringify(entry.appliesWhen?.categories ?? [])) {
      const { categories: _old, ...rest } = entry.appliesWhen ?? {}
      patch.appliesWhen = draft.categories.length ? { ...rest, categories: draft.categories } : rest
    }
    if (!Object.keys(patch).length) return cancel()
    setSaving(true)
    const refused = await editing.edit(guide, entry.id, patch)
    setSaving(false)
    if (refused) setError(refused)
    else cancel()
  }
  return (
    <article
      className="flex flex-col gap-1.5 px-3 py-2"
      aria-label={entry.title}
      data-guide-entry-body={entry.id}
    >
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <GuideKindIcon kind={entry.kind} size={12} />
        <span>{GUIDE_ENTRY_KIND_LABELS[entry.kind].one}</span>
        <span aria-hidden>·</span>
        <span className="tabular-nums">{entry.id}</span>
        <span aria-hidden>·</span>
        <span className="me-auto">{guideDisciplineLabel(guide.discipline)}</span>
        {!draft && (
          <IconButton
            size="icon-xs"
            label={`Edit ${entry.title}`}
            disabledReason={refusal ?? undefined}
            disabled={!!refusal}
            onClick={() =>
              setDraft({
                title: entry.title,
                summary: entry.summary,
                body: entry.body,
                categories: entry.appliesWhen?.categories ?? [],
              })
            }
          >
            <Pencil />
          </IconButton>
        )}
      </div>
      {draft ? (
        <form
          className="flex flex-col gap-2"
          aria-label={`Edit ${entry.title}`}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
          onKeyDown={(event) => {
            // An Escape closing a Categories picker (portaled, its keys bubble here) is not Cancel.
            if (event.key === 'Escape' && event.currentTarget.contains(event.target as Node)) {
              event.preventDefault()
              cancel()
            }
          }}
        >
          <Input
            size="sm"
            aria-label="Title"
            value={draft.title}
            autoFocus
            onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
          />
          <Textarea
            aria-label="Summary"
            placeholder="Summary"
            className="h-auto min-h-0 text-xs md:text-xs"
            rows={2}
            value={draft.summary}
            onChange={(event) => setDraft({ ...draft, summary: event.currentTarget.value })}
          />
          <div className="min-h-20 rounded-md border px-3 py-2 focus-within:border-info">
            <RichTextField
              value={rich as never}
              autoFocus={false}
              label="Entry body"
              style={{ fontSize: 12, minHeight: 64, outline: 'none' }}
              defaults={BODY_DEFAULTS}
              onChange={(value) =>
                setDraft((now) => now && { ...now, body: richTextToMarkdown(value) })
              }
              onCommit={(value) =>
                setDraft((now) => now && { ...now, body: richTextToMarkdown(value) })
              }
              onCancel={cancel}
            />
          </div>
          <GuideCategoriesField
            value={draft.categories}
            source={categories}
            onChange={(next) => setDraft((now) => now && { ...now, categories: next })}
          />
          {error && (
            <span role="alert" className="text-destructive">
              {error}
            </span>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" size="xs" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
            <Button type="submit" size="xs" disabled={saving || !draft.title.trim()}>
              Save
            </Button>
          </div>
        </form>
      ) : (
        <>
          <h3 className="text-sm font-medium">{entry.title}</h3>
          {entry.summary && <p className="text-muted-foreground">{entry.summary}</p>}
          <GuideBody text={entry.body} />
          {!!entry.appliesWhen?.categories?.length && (
            <p className="text-muted-foreground" data-guide-entry-categories="">
              Categories: {categoriesLine(entry.appliesWhen.categories)}
            </p>
          )}
        </>
      )}
      {entry.images?.map((image) => (
        <GuideImageView key={image.assetId} image={image} />
      ))}
    </article>
  )
}

/** An entry's Markdown body, read only (the shared rich text view). */
export function GuideBody({ text }: { text: string }) {
  return <RichTextView value={markdownToRichText(text)} className="text-xs leading-relaxed" />
}

/** An image of the asset store, with its caption; nothing while it is missing. */
function GuideImageView({ image }: { image: GuideImage }) {
  const { assets } = usePlatform()
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    let made: string | null = null
    void assets.get(image.assetId).then(
      (blob) => {
        if (!current || !blob) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      },
      () => {},
    )
    return () => {
      current = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [assets, image.assetId])
  if (!url) return null
  return (
    <figure className="flex flex-col gap-1">
      <img src={url} alt={image.caption ?? ''} className="max-w-full rounded-sm border" />
      {image.caption && <figcaption className="text-muted-foreground">{image.caption}</figcaption>}
    </figure>
  )
}
