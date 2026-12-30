/**
 * Takeoff › Copy takeoff to pages… and the Pages panel's Copy takeoff to…: a small dialog in the
 * shape of Copy scale (`../measure/ui/copy-scale-dialog.tsx`): **From page** (pages with takeoff,
 * by label and count) and **To** (the page picker, with in a project Level above, Level below and
 * Levels… in the same dropdown: each level with its views, the covering one first and preselected;
 * `./copy-takeoff-levels`, resolved to target views, `toViewKeys`), then the checklists as
 * `TreeRow`s: **Conditions** (a row checking them all over a row for each), **Selected markups
 * only** when markups of that page are selected, and Levels…' levels. Copy runs the copy
 * (`../drawing-index/copy-takeoff.ts`) through `onCopy`, one undo step; the app then opens the
 * review of what differs.
 */
import { useState } from 'react'
import type { PasteLevelRow, PasteViewTargets } from '../clipboard/paste-views'
import { TreeRow } from '../../ui/components/tree-row'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { useCheckRange } from '../../ui/row-selection'
import { PdfPagePicker } from '../app/page-picker'
import { type PdfPageTarget, resolvePageTarget } from '../commands/page-target'
import type { PdfDocument } from '../model/document'
import { isCondition } from '../model/takeoff-tree'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { ConditionIcon } from '../takeoff/markup-drag'
import {
  type CopyTakeoffRequest,
  copiedTakeoffMarkups,
  pageTakeoffConditions,
} from './copy-takeoff-source'

/** What opens the dialog. */
export interface CopyTakeoffDialogRequest {
  /** The page copied from; absent: the current page when it has takeoff, else the first that has. */
  sourcePageId?: string
  /** The target picker's first value. */
  target: PdfPageTarget
  /** Selected pages of this dialog (a Pages panel row's selection); else the panel's. */
  selectedPageIds?: readonly string[]
}

export interface CopyTakeoffDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  request: CopyTakeoffDialogRequest | null
  currentPageId: string | null
  /** The Pages panel's selection. */
  selectedPageIds?: readonly string[]
  /** The selected markups (Selected markups only). */
  selectedMarkupIds?: readonly string[]
  /** Runs the copy: the refusal, or null when it was done (the dialog closes). */
  onCopy: (request: CopyTakeoffRequest) => Promise<string | null>
  /**
   * The levels and views the page's takeoff can be copied to (`copyTakeoffLevelTargets`), or the
   * reason there are none; absent or null outside a project (no level choices).
   */
  levelTargets?: (
    request: Pick<CopyTakeoffRequest, 'fromPageId' | 'conditionIds' | 'ids'>,
  ) => { ok: true; targets: PasteViewTargets } | { ok: false; reason: string } | null
}

/** Where To copies: the page picker, or levels (PL10). */
type CopyToMode = 'pages' | 'above' | 'below' | 'levels'

/** The view keys a level choice copies to; `chosen` holds Levels…' ticks. */
export function copyLevelViewKeys(
  targets: PasteViewTargets,
  mode: Exclude<CopyToMode, 'pages'>,
  chosen: { above?: string; below?: string; levels: readonly string[] },
): string[] {
  if (mode === 'levels') return [...chosen.levels]
  const row = mode === 'above' ? targets.above : targets.below
  const key = (mode === 'above' ? chosen.above : chosen.below) ?? row?.preselected
  return key && row?.views.some((view) => view.view.key === key) ? [key] : []
}

/** Levels…' ticks after a level row's tick: its covering view on, or all its views off (PL5). */
export function toggledCopyLevel(
  ticked: readonly string[],
  row: Pick<PasteLevelRow, 'views' | 'preselected'>,
): string[] {
  const keys = row.views.map((view) => view.view.key)
  if (keys.some((key) => ticked.includes(key))) return ticked.filter((key) => !keys.includes(key))
  return row.preselected ? [...ticked, row.preselected] : [...ticked]
}

/** The chosen conditions after a tick of `ids` (`all`: the page's); null: every condition. */
export function toggledCopyConditions(
  chosen: ReadonlySet<string> | null,
  all: readonly string[],
  ids: readonly string[],
  on: boolean,
): ReadonlySet<string> | null {
  const next = new Set(chosen ?? all)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return all.every((id) => next.has(id)) ? null : next
}

/** The pages with takeoff: "S2.B7 · 24 markups". */
export function copyTakeoffSourceOptions(
  document: PdfDocument,
): { pageId: string; label: string }[] {
  return document.pages.flatMap((page) => {
    const count = copiedTakeoffMarkups(document, { fromPageId: page.id }).length
    return count
      ? [
          {
            pageId: page.id,
            label: `${page.label} · ${count === 1 ? '1 markup' : `${count} markups`}`,
          },
        ]
      : []
  })
}

export function CopyTakeoffDialog(props: CopyTakeoffDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Copy takeoff"
      description="Copy a page's takeoff to pages drawn on the same grids, in one undo step, then review what differs."
    >
      {props.open && props.request && <CopyContents {...props} request={props.request} />}
    </PdfDialog>
  )
}

function CopyContents({
  document,
  request,
  onOpenChange,
  currentPageId,
  selectedPageIds = [],
  selectedMarkupIds = [],
  onCopy,
  levelTargets,
}: CopyTakeoffDialogProps & { request: CopyTakeoffDialogRequest }) {
  const sources = copyTakeoffSourceOptions(document)
  const initialSource =
    (request.sourcePageId && sources.some((option) => option.pageId === request.sourcePageId)
      ? request.sourcePageId
      : undefined) ??
    sources.find((option) => option.pageId === currentPageId)?.pageId ??
    sources[0]?.pageId ??
    ''
  const [sourcePageId, setSourcePageId] = useState(initialSource)
  // Null: every condition.
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [target, setTarget] = useState<PdfPageTarget>(request.target)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const selected = request.selectedPageIds ?? selectedPageIds
  const conditions = sourcePageId ? pageTakeoffConditions(document, sourcePageId) : []
  const conditionIds = conditions.map((condition) => condition.typeId)
  const checkRange = useCheckRange(conditionIds)
  const onPage = new Set(
    copiedTakeoffMarkups(document, { fromPageId: sourcePageId }).map((markup) => markup.id),
  )
  const selectedHere = selectedMarkupIds.filter((id) => onPage.has(id))
  const [mode, setMode] = useState<CopyToMode>('pages')
  const [levelPick, setLevelPick] = useState<{ above?: string; below?: string }>({})
  const [ticked, setTicked] = useState<string[]>([])
  const scope = {
    ...(chosen ? { conditionIds: [...chosen] } : {}),
    ...(selectedOnly && selectedHere.length ? { ids: selectedHere } : {}),
  }
  const levels = sourcePageId && levelTargets ? levelTargets({ fromPageId: sourcePageId }) : null
  const targets = levels?.ok ? levels.targets : null
  const levelReason = levels && !levels.ok ? levels.reason : null
  const levelChoices = levels
    ? [
        {
          value: 'above',
          label: targets?.above
            ? `Level above (${targets.above.level.name})`
            : `Level above${levelReason ? `: ${levelReason}` : ''}`,
          disabled: !targets?.above,
        },
        {
          value: 'below',
          label: targets?.below
            ? `Level below (${targets.below.level.name})`
            : `Level below${levelReason ? `: ${levelReason}` : ''}`,
          disabled: !targets?.below,
        },
        { value: 'levels', label: 'Levels…', disabled: !targets },
      ]
    : []
  // PL5: a level of several views asks which, the covering one first.
  const levelRow = mode === 'above' ? targets?.above : mode === 'below' ? targets?.below : null
  const viewRow = levelRow && levelRow.views.length > 1 ? levelRow : null

  const submit = async () => {
    if (!sourcePageId) return setError('No page has takeoff to copy.')
    if (chosen && !chosen.size) return setError('Choose at least one condition.')
    let toPageIds: string[] = []
    let toViewKeys: string[] = []
    if (mode === 'pages') {
      const pages = resolvePageTarget(document, target, {
        currentPageId: currentPageId ?? sourcePageId,
        selectedPageIds: selected,
      })
      if (!pages.ok) return setError(pages.error)
      toPageIds = pages.pageIds.filter((pageId) => pageId !== sourcePageId)
      if (!toPageIds.length) return setError('Choose the pages to copy to (other than this one).')
    } else {
      if (!targets) return setError(levelReason ?? 'Copy to levels in a project.')
      toViewKeys = copyLevelViewKeys(targets, mode, { ...levelPick, levels: ticked })
      if (!toViewKeys.length) return setError('Choose the levels or views to copy to.')
    }
    setBusy(true)
    const refusal = await onCopy({
      fromPageId: sourcePageId,
      toPageIds,
      ...(toViewKeys.length ? { toViewKeys } : {}),
      ...scope,
    })
    setBusy(false)
    if (refusal) return setError(refusal)
    onOpenChange(false)
  }

  return (
    <>
      <PdfDialogBody>
        <FieldPanel orientation="horizontal" defaultLabelWidth={120} className="px-1.5 py-0.5">
          <FieldPanelRow title="From page">
            <FieldInputAdapter
              kind="select"
              aria-label="From page"
              value={sourcePageId}
              disabled={sources.length === 0 || busy}
              onValueChange={(pageId) => {
                setSourcePageId(pageId)
                setChosen(null)
                setError(null)
              }}
            >
              {sources.length === 0 ? (
                <option value="">No page has takeoff</option>
              ) : (
                sources.map((option) => (
                  <option key={option.pageId} value={option.pageId}>
                    {option.label}
                  </option>
                ))
              )}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="To">
            <PdfPagePicker
              value={target}
              onChange={(next) => {
                setTarget(next)
                setMode('pages')
                setError(null)
              }}
              selectedCount={selected.length}
              selectedPageIds={selected}
              label="Copy to"
              rangeLabel="Pages to copy to"
              disabled={busy}
              moreChoices={levelChoices}
              {...(mode === 'pages' ? {} : { moreValue: mode })}
              onMoreChange={(next) => {
                setMode(next as CopyToMode)
                setError(null)
              }}
            />
          </FieldPanelRow>
          {mode !== 'levels' && viewRow && (
            <FieldPanelRow title="View">
              <FieldInputAdapter
                kind="select"
                aria-label={`View on ${viewRow.level.name}`}
                value={levelPick[mode === 'above' ? 'above' : 'below'] ?? viewRow.preselected ?? ''}
                disabled={busy}
                onValueChange={(key) =>
                  setLevelPick((now) => ({ ...now, [mode === 'above' ? 'above' : 'below']: key }))
                }
              >
                {viewRow.views.map((view) => (
                  <option key={view.view.key} value={view.view.key}>
                    {view.label}
                    {view.covering ? ' (covers the takeoff)' : ''}
                  </option>
                ))}
              </FieldInputAdapter>
            </FieldPanelRow>
          )}
        </FieldPanel>
        {conditions.length > 0 && (
          <div role="group" aria-label="Conditions" data-copy-takeoff-conditions>
            <TreeRow
              compact
              selectable
              selecting
              toggleSelectionOnRowClick
              active={false}
              title="Conditions"
              selectionLabel="All conditions"
              secondary={`${chosen?.size ?? conditions.length} of ${conditions.length}`}
              secondaryClassName="tabular-nums"
              selected={chosen === null ? true : chosen.size ? 'indeterminate' : false}
              disabled={busy}
              onSelectChange={(on) => {
                setChosen(on ? null : new Set())
                setError(null)
              }}
            >
              {conditions.map((condition) => {
                const type = document.records.measurementTypes.find(
                  (item) => item.id === condition.typeId,
                )
                return (
                  <TreeRow
                    key={condition.typeId}
                    compact
                    selectable
                    selecting
                    toggleSelectionOnRowClick
                    active={false}
                    depth={1}
                    connector={false}
                    title={
                      // The icon's slot holds the check box: a condition's swatch leads its name.
                      <span className="flex min-w-0 items-center gap-2 [&_svg]:size-4">
                        {type && isCondition(type) && <ConditionIcon type={type} />}
                        <span className="truncate">{condition.name}</span>
                      </span>
                    }
                    selectionLabel={condition.name}
                    secondary={condition.count}
                    secondaryClassName="tabular-nums"
                    selected={chosen === null || chosen.has(condition.typeId)}
                    disabled={busy}
                    onSelectChange={(on, modifiers) => {
                      setChosen(
                        toggledCopyConditions(
                          chosen,
                          conditionIds,
                          checkRange.rows(condition.typeId, on, modifiers),
                          on,
                        ),
                      )
                      setError(null)
                    }}
                  />
                )
              })}
            </TreeRow>
            {selectedHere.length > 0 && (
              <TreeRow
                compact
                selectable
                selecting
                toggleSelectionOnRowClick
                active={false}
                connector={false}
                title="Selected markups only"
                description="Copy only the selected markups of the page."
                selectionLabel="Selected markups only"
                secondary={selectedHere.length}
                secondaryClassName="tabular-nums"
                selected={selectedOnly}
                disabled={busy}
                onSelectChange={setSelectedOnly}
              />
            )}
          </div>
        )}
        {mode === 'levels' && targets && (
          <div role="group" aria-label="Levels" data-copy-takeoff-levels>
            {targets.levels
              .filter((row) => row.relation !== 'this' || row.views.length)
              .map((row) => {
                const keys = row.views.map((view) => view.view.key)
                const on = keys.some((key) => ticked.includes(key))
                return (
                  <TreeRow
                    key={row.level.id}
                    compact
                    selectable
                    selecting
                    toggleSelectionOnRowClick
                    active={false}
                    title={row.level.name}
                    selectionLabel={row.level.name}
                    secondary={row.reason}
                    secondaryClassName="min-w-0 shrink truncate"
                    selected={on}
                    disabled={busy || !row.views.length}
                    onSelectChange={() => {
                      setTicked((now) => toggledCopyLevel(now, row))
                      setError(null)
                    }}
                  >
                    {on &&
                      row.views.length > 1 &&
                      row.views.map((view) => (
                        <TreeRow
                          key={view.view.key}
                          compact
                          selectable
                          selecting
                          toggleSelectionOnRowClick
                          active={false}
                          depth={1}
                          connector={false}
                          title={view.label}
                          selectionLabel={view.label}
                          secondary={view.covering ? 'covers the takeoff' : undefined}
                          selected={ticked.includes(view.view.key)}
                          disabled={busy}
                          onSelectChange={(next) =>
                            setTicked((now) =>
                              next
                                ? [...now, view.view.key]
                                : now.filter((key) => key !== view.view.key),
                            )
                          }
                        />
                      ))}
                  </TreeRow>
                )
              })}
          </div>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel="Copy"
        submitDisabled={sources.length === 0}
        busy={busy}
        onSubmit={() => void submit()}
      />
    </>
  )
}
