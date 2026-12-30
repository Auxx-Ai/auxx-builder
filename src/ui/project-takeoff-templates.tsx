/**
 * Apply a takeoff template later: the library's books with a template, under Project › Cost books.
 * Apply opens the preview, what lands and what waits, and Apply template is one step of the
 * project's history. Template changes: what differs from the books the project picked, each with
 * its $ effect per bid, accepted as one step, with Undo. The work is the PDF chunk's, lent through
 * `projectMode` (`takeoff-template-steps.ts`). The Estimator's ribbons open the same preview and
 * the same changes (`TakeoffTemplatePreviewDialog`, `TemplateChangesDialog`).
 */
import { useEffect, useMemo, useState } from 'react'
import type { LibraryEntry } from '../persistence/library-entry'
import type { ProjectDocument } from '../persistence/project-document'
import {
  projectMode,
  type TakeoffTemplateBidEffect,
  type TakeoffTemplateChangeList,
  type TakeoffTemplatePreview,
} from '../platform/project-mode'
import {
  type TakeoffTemplateChoice,
  takeoffTemplateChoices,
  templateCountsText,
} from '../shell/takeoff-template-choices'
import { Button } from './components/button'
import { DialogNav } from './components/dialog-nav'
import { Notice } from './components/notice'
import { EmptySection, Section, SECTION_FLAT } from './components/section'
import { TreeRow } from './components/tree-row'
import { TreeRowList } from './components/tree-row-list'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from './document-dialog-parts'
import { EditorDialog } from './editor-dialog-frame'
import { FieldPanel, FieldPanelRow } from './field-panel'
import { estimatorDialogFieldPanel } from './field-panel-presets'
import { formatMoney } from './project-home/parts'
import { TreeList, ValueRow } from './tree-lists'
import {
  acceptTemplateChanges,
  applyTemplate,
  readTemplateChanges,
  readTemplatePreview,
  undoTemplateChanges,
} from './takeoff-template-steps'

type LandKind = TakeoffTemplatePreview['lands'][number]['kind']

const KIND_LABELS: Readonly<Record<LandKind, string>> = {
  tab: 'Tab',
  family: 'Family',
  categorySet: 'Category set',
  value: 'Value',
  property: 'Property',
  field: 'Field',
  choice: 'Choice',
  total: 'Total',
}

/** How many of each land, the tabs first; a list of sets must not bury them (flow test 22). */
const KIND_ORDER: readonly LandKind[] = [
  'tab',
  'family',
  'field',
  'choice',
  'categorySet',
  'value',
  'property',
  'total',
]
const KIND_WORDS: Readonly<Record<LandKind, readonly [string, string]>> = {
  tab: ['tab', 'tabs'],
  family: ['family', 'families'],
  categorySet: ['category set', 'category sets'],
  value: ['value', 'values'],
  property: ['property', 'properties'],
  field: ['field', 'fields'],
  choice: ['choice', 'choices'],
  total: ['total', 'totals'],
}

/** "9 tabs, 23 families and 11 category sets". */
export function landsText(lands: TakeoffTemplatePreview['lands']): string {
  const parts = KIND_ORDER.flatMap((kind) => {
    const count = lands.filter((row) => row.kind === kind).length
    return count ? [`${count} ${KIND_WORDS[kind][count === 1 ? 0 : 1]}`] : []
  })
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
    : (parts[0] ?? '')
}

/**
 * What happens to the conditions already drawn, in one line (WB72). "No quantity changes" only
 * while no existing family receives new defaults (WE38, `newDefaultsText`).
 */
export function existingWorkText(preview: TakeoffTemplatePreview, moved: number): string {
  const left = preview.unsorted + preview.matches.reduce((sum, m) => sum + m.conditions, 0) - moved
  const parts = [
    left
      ? `${left} ${moved ? (left === 1 ? 'other goes' : 'others go') : left === 1 ? 'condition goes' : 'conditions go'} to Unsorted.`
      : null,
    (moved || left) && !preview.familiesWithNewDefaults.length ? 'No quantity changes.' : null,
  ]
  return parts.filter(Boolean).join(' ')
}

/** How many family names `newDefaultsText` shows before "and N more". */
const NAMED_FAMILIES = 3

/**
 * WE38: the existing families new defaults reach, said before Apply: the sentence, and their
 * names, the first few; null when none.
 */
export function newDefaultsText(
  names: readonly string[],
): { sentence: string; names: string } | null {
  const count = names.length
  if (!count) return null
  const shown = names.slice(0, NAMED_FAMILIES).join(', ')
  return {
    sentence:
      count === 1
        ? '1 existing family gets new defaults; its quantities can change.'
        : `${count} existing families get new defaults; their quantities can change.`,
    names: count > NAMED_FAMILIES ? `${shown} and ${count - NAMED_FAMILIES} more` : shown,
  }
}

/** A person's unticks, for one offer: another offer's folder ids say nothing here. */
export interface PreviewUnticks {
  scope: string
  unticked: ReadonlySet<string>
}

const NOTHING_UNTICKED: ReadonlySet<string> = new Set()

/** The unticks that hold for `scope`. */
export const untickedFor = (held: PreviewUnticks, scope: string): ReadonlySet<string> =>
  held.scope === scope ? held.unticked : NOTHING_UNTICKED

/** `held` after a tick of `folderId` under `scope`, started over when the scope has changed. */
export function withTick(
  held: PreviewUnticks,
  scope: string,
  folderId: string,
  on: boolean,
): PreviewUnticks {
  const unticked = new Set(untickedFor(held, scope))
  if (on) unticked.delete(folderId)
  else unticked.add(folderId)
  return { scope, unticked }
}

/** The matches of `preview`, ticked by default, and a person's unticks, reset per offer `scope`. */
export function usePreviewTicks(preview: TakeoffTemplatePreview | null, scope: string) {
  const [held, setHeld] = useState<PreviewUnticks>({ scope, unticked: NOTHING_UNTICKED })
  const unticked = untickedFor(held, scope)
  const ticked = useMemo(
    () =>
      new Set(
        (preview?.matches ?? []).flatMap((match) =>
          unticked.has(match.folderId) ? [] : [match.folderId],
        ),
      ),
    [preview, unticked],
  )
  const tick = (folderId: string, on: boolean) =>
    setHeld((before) => withTick(before, scope, folderId, on))
  return { ticked, tick }
}

/** A preview as read, with the offer it was read for. */
export interface HeldPreview {
  scope: string
  preview: TakeoffTemplatePreview | null
  error: string | null
}

/** What may be shown and acted on for `scope`: another offer's preview never is. */
export const previewFor = (held: HeldPreview, scope: string): Omit<HeldPreview, 'scope'> =>
  held.scope === scope ? held : { preview: null, error: null }

/** Reads one offer's preview with `read`; `scope` names the offer, and nothing outlives it. */
export function useTemplatePreview(scope: string, read: () => Promise<TakeoffTemplatePreview>) {
  const [held, setHeld] = useState<HeldPreview>({ scope, preview: null, error: null })
  useEffect(() => {
    let current = true
    setHeld({ scope, preview: null, error: null })
    void read().then(
      (preview) => current && setHeld({ scope, preview, error: null }),
      (reason: unknown) => {
        if (current)
          setHeld({
            scope,
            preview: null,
            error: reason instanceof Error ? reason.message : String(reason),
          })
      },
    )
    return () => {
      current = false
    }
    // `scope` says all of `read` that moves.
  }, [scope])
  const setError = (error: string | null) => setHeld((before) => ({ ...before, error }))
  return { ...previewFor(held, scope), setError }
}

/**
 * Whether a preview's primary is held back; the page says why each time: reading shows, a refusal
 * is the footer's, and "Nothing to add" is the body's. A refused apply can be tried again.
 */
export const previewPrimaryDisabled = (
  preview: TakeoffTemplatePreview | null,
  ticked: ReadonlySet<string>,
): boolean => !preview || !!preview.refusal || (!preview.lands.length && !ticked.size)

/** What the preview says of the template itself; `Adds…` below it is what is new to the project. */
export interface TemplateFacts {
  source: string
  trade?: string
  contains?: string
}

/** The source row of a starter. */
export const STARTER_SOURCE = 'Starter: makes a new cost book'

/**
 * What Apply does: the facts, the work already here, what lands, what it can change of the
 * families already here (WE38), then what cannot land.
 */
export function TemplatePreviewBody({
  facts,
  preview,
  ticked,
  onTick,
}: {
  facts: TemplateFacts
  preview: TakeoffTemplatePreview | null
  ticked: ReadonlySet<string>
  onTick(folderId: string, on: boolean): void
}) {
  const factRows = (
    <FieldPanel {...estimatorDialogFieldPanel}>
      <FieldPanelRow title="Source">
        <output className="block" data-testid="takeoff-template-source">
          {facts.source}
        </output>
      </FieldPanelRow>
      {facts.trade && (
        <FieldPanelRow title="Trade">
          <output className="block">{facts.trade}</output>
        </FieldPanelRow>
      )}
      {facts.contains && (
        <FieldPanelRow title="Contains">
          <output className="block" data-testid="takeoff-template-contains">
            {facts.contains}
          </output>
        </FieldPanelRow>
      )}
    </FieldPanel>
  )
  if (!preview)
    return (
      <>
        {factRows}
        <EmptySection loading orientation="horizontal" />
      </>
    )
  const { matches, lands, waits, refusal } = preview
  const changes = newDefaultsText(preview.familiesWithNewDefaults)
  const moved = matches
    .filter((match) => ticked.has(match.folderId))
    .reduce((sum, match) => sum + match.conditions, 0)
  const said = existingWorkText(preview, moved)
  const adds = landsText(lands)
  const ordered = KIND_ORDER.flatMap((kind) => lands.filter((row) => row.kind === kind))
  return (
    <>
      {factRows}
      {matches.length > 0 && (
        <Section
          title="Existing work"
          secondary={`${ticked.size} of ${matches.length}`}
          collapsible={false}
          plainTitle
          className={SECTION_FLAT}
        >
          <TreeList
            label="Matches for existing work"
            items={matches}
            getKey={(match) => match.folderId}
            renderRow={(match) => (
              <TreeRow
                compact
                connector={false}
                title={`${match.folderName} (${match.conditions}) to ${match.familyName} family`}
                rowProps={{ 'data-template-match': match.folderName }}
                selectable
                selecting
                selected={ticked.has(match.folderId)}
                active={false}
                selectionLabel={`Move ${match.folderName} to the ${match.familyName} family`}
                toggleSelectionOnRowClick
                onSelectChange={(on) => onTick(match.folderId, on)}
              />
            )}
          />
        </Section>
      )}
      {said && <p data-testid="takeoff-template-existing">{said}</p>}
      {!refusal && lands.length === 0 && (
        <p className="text-muted-foreground">Nothing to add: the project has all of it.</p>
      )}
      {lands.length > 0 && (
        <div className="flex flex-col gap-1">
          <p data-testid="takeoff-template-adds">{`Adds ${adds}.`}</p>
          <Section title="What it adds" initialOpen={false} className={SECTION_FLAT}>
            {ordered.map((row, index) => (
              <ValueRow
                key={`${row.kind}-${row.name}-${index}`}
                // A family's bracket is saved and never read (WB75); a set's shows.
                label={
                  row.kind === 'tab' || row.kind === 'family' ? row.name : (row.as ?? row.name)
                }
                value={row.in ? `${KIND_LABELS[row.kind]} in ${row.in}` : KIND_LABELS[row.kind]}
              />
            ))}
          </Section>
        </div>
      )}
      {changes && (
        <Notice tone="warning" layout="box">
          <span className="block" data-testid="takeoff-template-new-defaults">
            {changes.sentence}
          </span>
          <span className="mt-1 block text-muted-foreground">{changes.names}</span>
        </Notice>
      )}
      {waits.length > 0 && (
        <Notice tone="neutral" layout="box">
          <span className="block" data-testid="takeoff-template-not-added">
            Not added:
          </span>
          {waits.map((row) => (
            <span key={row.name} className="mt-1 block text-foreground">
              {row.name}: <span className="text-muted-foreground">{row.why}</span>
            </span>
          ))}
        </Notice>
      )}
    </>
  )
}

/** Apply's preview on its own, for a book already chosen; Apply is one step of the history. */
export function TakeoffTemplatePreviewDialog({
  projectId,
  choice,
  onClose,
}: {
  projectId: string
  choice: TakeoffTemplateChoice
  onClose(): void
}) {
  const { preview, error, setError } = useTemplatePreview(`${projectId}\n${choice.bookId}`, () =>
    readTemplatePreview(projectId, choice.bookId),
  )
  const [busy, setBusy] = useState(false)
  const { ticked, tick } = usePreviewTicks(preview, choice.bookId)
  const apply = async () => {
    setBusy(true)
    setError(null)
    const refusal = await applyTemplate(projectId, choice.bookId, [...ticked])
    setBusy(false)
    if (refusal) setError(refusal)
    else onClose()
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Apply takeoff template"
      description={choice.trade ? `${choice.bookName}, ${choice.trade}` : choice.bookName}
      size="md"
      dismissable={!busy}
    >
      <DocumentDialogBody>
        <div className="flex flex-col gap-3 text-sm" data-testid="takeoff-template-preview">
          <TemplatePreviewBody
            facts={{
              source: choice.bookName,
              ...(choice.trade ? { trade: choice.trade } : {}),
              ...(choice.counts ? { contains: templateCountsText(choice.counts) } : {}),
            }}
            preview={preview}
            ticked={ticked}
            onTick={tick}
          />
        </div>
      </DocumentDialogBody>
      <DocumentDialogActions
        error={error ?? preview?.refusal ?? null}
        busy={busy}
        onCancel={onClose}
        submitLabel="Apply template"
        submitDisabled={previewPrimaryDisabled(preview, ticked)}
        onSubmit={() => void apply()}
      />
    </DocumentDialog>
  )
}

type Bid = TakeoffTemplateChangeList['bids'][number]

function effectText(effect: TakeoffTemplateBidEffect | undefined, bid: Bid): string {
  const state = bid.state === 'frozen' ? 'Frozen, queues' : 'Live'
  if (!effect || effect.delta === null) return `${state}: effect not known`
  const sign = effect.delta > 0 ? '+' : ''
  const held = effect.held ? `, ${effect.held} wait for you in Review` : ''
  const later = bid.readsPdf ? ', once its PDF is open' : ''
  return `${state}: ${sign}${formatMoney(effect.delta, bid.currency)}${held}${later}`
}

function BidEffects({
  bids,
  effects,
}: {
  bids: TakeoffTemplateChangeList['bids']
  effects: readonly TakeoffTemplateBidEffect[]
}) {
  if (!bids.length)
    return <p className="pl-3 text-xs text-muted-foreground">No bid read, so no effect shown.</p>
  return (
    <ul className="flex flex-col pl-3 text-xs text-muted-foreground">
      {bids.map((bid) => (
        <li key={bid.id} data-template-effect={bid.state} className="tabular-nums">
          {bid.name}:{' '}
          {effectText(
            effects.find((row) => row.bidId === bid.id),
            bid,
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * What differs from the books the project picked. Nothing when nothing does, unless `inDialog`,
 * which says so. `revisionId` reads again when the project changes around it.
 */
function TemplateChanges({
  projectId,
  revisionId,
  inDialog = false,
  openBidId,
}: {
  projectId: string
  revisionId?: string
  inDialog?: boolean
  /** The bid open behind the dialog: it reads the change now, with no PDF to wait for. */
  openBidId?: string
}) {
  const [list, setList] = useState<TakeoffTemplateChangeList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [undoable, setUndoable] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let current = true
    void readTemplateChanges(projectId).then(
      (read) => {
        if (!current || !read) return
        setList(read.list)
        setUndoable(read.undoable)
      },
      (reason: unknown) => {
        if (current) setError(reason instanceof Error ? reason.message : String(reason))
      },
    )
    return () => {
      current = false
    }
  }, [projectId, revisionId, tick])
  const run = async (step: () => Promise<string | null>) => {
    setBusy(true)
    setError(null)
    const refusal = await step()
    setBusy(false)
    if (refusal) setError(refusal)
    setTick((n) => n + 1)
  }
  const changes = list?.changes ?? []
  const bids = (list?.bids ?? []).map((bid) =>
    bid.id === openBidId ? { ...bid, readsPdf: false } : bid,
  )
  if (!changes.length && !undoable && !error) {
    if (!inDialog) return null
    return (
      <p className="text-sm text-muted-foreground">
        {list ? 'No changes from the cost book.' : 'Reading the changes…'}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2 pt-2 text-sm" data-testid="project-template-changes">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          Changes from the cost book. No bid moves until you accept. Tabs, columns and layout need
          no accepting.
        </span>
        {undoable && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={busy}
            onClick={() => void run(() => undoTemplateChanges(projectId))}
          >
            Undo
          </Button>
        )}
        {changes.length > 1 && (
          <Button
            type="button"
            size="sm"
            loading={busy}
            onClick={() => void run(() => acceptTemplateChanges(projectId))}
          >
            Accept all
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {list?.unread.map((name) => (
        <p key={name} className="text-xs text-muted-foreground">
          {name} could not be read.
        </p>
      ))}
      {changes.map((change) => (
        <div key={change.key} data-template-change={change.kind} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">
              {change.name}
              <span className="text-muted-foreground"> · {change.what}</span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={busy}
              onClick={() => void run(() => acceptTemplateChanges(projectId, [change.key]))}
            >
              Accept
            </Button>
          </div>
          <BidEffects bids={bids} effects={change.effects} />
        </div>
      ))}
      {changes.length > 1 && (
        <div data-template-total>
          <span className="text-xs text-muted-foreground">All together</span>
          <BidEffects bids={bids} effects={list?.total ?? []} />
        </div>
      )}
    </div>
  )
}

/** The project's template changes as a dialog: Project settings' panel, from the ribbons. */
export function TemplateChangesDialog({
  projectId,
  projectName,
  openBidId,
  onClose,
}: {
  projectId: string
  projectName: string
  /** The estimate this was opened from, if it is one of the project's bids. */
  openBidId?: string
  onClose(): void
}) {
  return (
    <EditorDialog open onOpenChange={(open) => !open && onClose()} size="md">
      <DialogNav
        title="Takeoff template changes"
        description={projectName}
        crumbs={[{ label: 'Takeoff template changes' }]}
      />
      <div
        className="flex max-h-[70vh] flex-col gap-3 overflow-auto p-4"
        data-testid="template-changes-dialog"
      >
        <TemplateChanges projectId={projectId} inDialog openBidId={openBidId} />
        <div className="flex items-center justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </EditorDialog>
  )
}

/** The books with a takeoff template, each with Apply…; nothing when the library has none. */
export function ProjectTakeoffTemplates({
  project,
  entries,
}: {
  project: ProjectDocument
  entries: readonly LibraryEntry[]
}) {
  const [choices, setChoices] = useState<readonly TakeoffTemplateChoice[]>([])
  const [applying, setApplying] = useState<TakeoffTemplateChoice | null>(null)
  const key = entries
    .filter((entry) => entry.kind === 'cost-book' && !entry.trashed)
    .map((entry) => entry.id)
    .join('\n')
  useEffect(() => {
    let current = true
    void takeoffTemplateChoices(key ? key.split('\n') : []).then(
      (list) => current && setChoices(list),
      () => {},
    )
    return () => {
      current = false
    }
  }, [key])
  const picked = useMemo(
    () => new Set((project.takeoffTemplates ?? []).map((pick) => pick.bookId)),
    [project.takeoffTemplates],
  )
  if (!choices.length || !projectMode()) return null
  return (
    <Section
      title="Takeoff templates"
      secondary={`${picked.size} applied`}
      collapsible={false}
      plainTitle
      className={SECTION_FLAT}
    >
      <div data-testid="project-settings-takeoff-templates">
        <TreeRowList
          items={[...choices]}
          getKey={(choice) => choice.bookId}
          renderRow={(choice) => (
            <TreeRow
              compact
              title={choice.trade ? `${choice.bookName} · ${choice.trade}` : choice.bookName}
              trailing={
                <Button type="button" variant="ghost" size="sm" onClick={() => setApplying(choice)}>
                  {picked.has(choice.bookId) ? 'Add what is new…' : 'Apply…'}
                </Button>
              }
            />
          )}
        />
      </div>
      {picked.size > 0 && (
        <TemplateChanges projectId={project.documentId} revisionId={project.revisionId} />
      )}
      {applying && (
        <TakeoffTemplatePreviewDialog
          projectId={project.documentId}
          choice={applying}
          onClose={() => setApplying(null)}
        />
      )}
    </Section>
  )
}
