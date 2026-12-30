/**
 * One pair in the Revision links dialog's scroll: its line of status and fixes pinned above its
 * drawings. Memoized: every prop is a per-row value or stable, so a change of the selection renders
 * only the two pairs it touches.
 */
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, Link2, X } from 'lucide-react'
import { memo, useRef, useState } from 'react'
import type { ProjectDocument } from '../../../persistence/project-document'
import { Button } from '../../../ui/components/button'
import { Input } from '../../../ui/components/input'
import { Kbd } from '../../../ui/components/kbd'
import { Spinner } from '../../../ui/components/spinner'
import { cn } from '../../../ui/lib/utils'
import type { SheetStore } from '../../store/types'
import type { RevisionPageGeometry } from '../align'
import {
  fixLabel,
  isRegisterPair,
  revisionLinkDetailWords,
  revisionLinkStatusWords,
} from './dialog-model'
import type { RevisionLinkFix, RevisionMarkupsChoice } from './link-fixes'
import { RevisionLinkPairPages } from './revision-link-pair'
import { Thumbnail } from './revision-link-pictures'
import { isRevisionLinkProblem, type RevisionLinkRow } from './rows'

/** What a pair's buttons and rename fields do; `useStableActions` keeps the object the same. */
export interface RevisionLinkRowActions {
  select(row: RevisionLinkRow): void
  toggleCollapsed(row: RevisionLinkRow): void
  removeFix(fix: RevisionLinkFix): void
  accept(row: RevisionLinkRow): void
  newSheet(row: RevisionLinkRow): void
  /** `anchor`: the button the picker opens at. */
  startLink(row: RevisionLinkRow, anchor: Element): void
  startRename(row: RevisionLinkRow): void
  align(row: RevisionLinkRow, how: 'frame' | 'grids'): void
  toggleMarkups(row: RevisionLinkRow): void
  changeRename(values: RevisionLinkRename): void
  finishRename(): void
  cancelRename(): void
}

export interface RevisionLinkRename {
  sheetId: string
  number: string
  title: string
}

/**
 * The same object for the dialog's life, each function calling the latest of the ones given, so the
 * handlers can close over the render's state without defeating a memoized row.
 */
export function useStableActions<Actions extends object>(actions: Actions): Actions {
  const latest = useRef(actions)
  latest.current = actions
  const [stable] = useState(() =>
    Object.fromEntries(
      Object.keys(actions).map((name) => [
        name,
        (...args: unknown[]) =>
          (latest.current as Record<string, (...args: unknown[]) => unknown>)[name]!(...args),
      ]),
    ),
  )
  return stable as Actions
}

const hint = (key: string) => (
  <Kbd variant="ghost" size="sm">
    {key}
  </Kbd>
)

export const RevisionLinkPairRow = memo(function RevisionLinkPairRow({
  row,
  index,
  total,
  isSelected,
  closed,
  perView,
  pending,
  renamedTitle,
  numberShared,
  numberOf,
  editing,
  busy,
  markupChoice,
  project,
  store,
  olderName,
  newerName,
  overlay,
  opacity,
  geometryOfRow,
  measure,
  actions,
}: {
  row: RevisionLinkRow
  /** Its place in the shown rows, for the virtualizer and the "3/160". */
  index: number
  total: number
  isSelected: boolean
  closed: boolean
  perView: '1' | '2' | '3'
  /** The fixes waiting on this row (`pendingFixesByRow`). */
  pending: readonly RevisionLinkFix[]
  /** A pending Rename's title; absent: none. */
  renamedTitle: string | null | undefined
  /** RL8: a current sheet sharing its number with another after a New sheet: rename it. */
  numberShared: boolean
  numberOf(sheetId: string): string | null
  /** The rename fields' values while this row is the one being renamed. */
  editing: RevisionLinkRename | null
  busy: boolean
  markupChoice: RevisionMarkupsChoice
  project: ProjectDocument
  store: Pick<SheetStore, 'indexDocumentOf'>
  olderName: string
  newerName: string
  overlay: boolean
  opacity: number
  geometryOfRow(row: RevisionLinkRow): Promise<{
    older: RevisionPageGeometry
    newer: RevisionPageGeometry
  } | null>
  /** The virtualizer's measuring ref. */
  measure(node: HTMLDivElement | null): void
  actions: RevisionLinkRowActions
}) {
  const pair = isRegisterPair(row)
  const problem = isRevisionLinkProblem(row)
  const side = row.newer ?? row.older
  const detail = revisionLinkDetailWords(row)
  return (
    <div
      ref={measure}
      data-index={index}
      role="group"
      aria-label={side?.number}
      aria-current={isSelected || undefined}
      data-revision-link-id={row.id}
      data-revision-link-row={row.status}
      data-revision-link-number={side?.number}
      {...(isSelected && { 'data-revision-link-selected': '' })}
      {...(closed && { 'data-revision-link-collapsed': '' })}
      className={cn(
        'flex snap-start flex-col border-b-2 border-border bg-background dark:bg-primary-100',
        !closed && 'min-h-44',
      )}
      style={closed ? undefined : { height: `calc(100cqh / ${perView})` }}
      onClick={() => actions.select(row)}
    >
      <div
        className={cn(
          'sticky top-0 z-10 flex min-h-8 shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-b bg-background py-0.5 pr-2 pl-1 dark:bg-primary-100',
          isSelected && 'shadow-[inset_2px_0_0_var(--color-info)]',
        )}
      >
        <button
          type="button"
          aria-expanded={!closed}
          aria-label={closed ? `Expand ${side?.number}` : `Collapse ${side?.number}`}
          title={closed ? 'Expand (C)' : 'Collapse (C)'}
          data-revision-link-collapse
          className="flex size-6 shrink-0 items-center justify-center rounded-sm hover:bg-accent"
          onClick={(event) => {
            event.stopPropagation()
            actions.toggleCollapsed(row)
          }}
        >
          {closed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
        {closed && (
          <>
            <Thumbnail side={row.older} />
            <Thumbnail side={row.newer} />
          </>
        )}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {index + 1}/{total}
        </span>
        <span className="shrink-0 text-sm font-medium">{side?.number}</span>
        <span className="min-w-16 flex-1 truncate text-xs text-muted-foreground">
          {renamedTitle ?? side?.title ?? ''}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs">
          {row.status === 'suggested' ? (
            <ArrowRight className="size-3.5 text-primary" />
          ) : row.status === 'different-area' ? (
            <X className="size-3.5 text-destructive" />
          ) : problem ? (
            <AlertTriangle className="size-3.5 text-(--severity-warning-fg)" />
          ) : pair ? (
            <Link2 className="size-3.5 text-muted-foreground" />
          ) : null}
          <span
            className={cn(
              problem ? 'font-medium' : 'text-muted-foreground',
              row.status === 'different-area' && 'text-destructive',
            )}
          >
            {revisionLinkStatusWords(row)}
          </span>
          {detail && <span className="text-muted-foreground">{detail}</span>}
          {numberShared && (
            <span className="text-(--severity-warning-fg)">
              Two sheets with this number: rename one
            </span>
          )}
          {pending.map((fix, at) => (
            <button
              key={`${fix.kind}-${at}`}
              type="button"
              className="inline-flex items-center gap-0.5 rounded-sm bg-primary/10 px-1 text-xs text-primary"
              title="Take this fix back"
              data-revision-link-pending={fix.kind}
              onClick={(event) => {
                event.stopPropagation()
                actions.removeFix(fix)
              }}
            >
              {fixLabel(fix, numberOf)}
              <X className="size-3" />
            </button>
          ))}
        </span>
        {editing ? (
          <div
            className="flex shrink-0 items-center gap-1"
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Enter') {
                event.preventDefault()
                actions.finishRename()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                actions.cancelRename()
              }
            }}
          >
            <Input
              aria-label="Sheet number"
              className="h-6 w-24 text-xs"
              autoFocus
              value={editing.number}
              onChange={(event) => actions.changeRename({ ...editing, number: event.target.value })}
            />
            <Input
              aria-label="Sheet title"
              className="h-6 w-64 text-xs"
              value={editing.title}
              onChange={(event) => actions.changeRename({ ...editing, title: event.target.value })}
            />
            <Button variant="outline" size="xs" onClick={() => actions.finishRename()}>
              OK
            </Button>
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {busy && <Spinner className="size-3" />}
            {row.status === 'suggested' && (
              <Button
                variant="outline"
                size="xs"
                data-revision-link-fix="accept"
                onClick={() => actions.accept(row)}
              >
                Accept <Kbd shortcut="enter" variant="ghost" size="sm" />
              </Button>
            )}
            {row.newer && pair && (
              <Button
                variant="ghost"
                size="xs"
                data-revision-link-fix="new-sheet"
                onClick={() => actions.newSheet(row)}
              >
                New sheet {hint('N')}
              </Button>
            )}
            {row.newer && (
              <Button
                variant="ghost"
                size="xs"
                data-revision-link-picker
                data-revision-link-fix="link"
                onClick={(event) => actions.startLink(row, event.currentTarget)}
              >
                Link to another sheet… {hint('L')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              data-revision-link-fix="rename"
              onClick={() => actions.startRename(row)}
            >
              Rename {hint('R')}
            </Button>
            {pair && row.status !== 'different-area' && row.alignment !== 'confirmed' && (
              <>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  data-revision-link-fix="frame"
                  onClick={() => actions.align(row, 'frame')}
                >
                  By frame {hint('F')}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  data-revision-link-fix="grids"
                  onClick={() => actions.align(row, 'grids')}
                >
                  By grids {hint('G')}
                </Button>
              </>
            )}
            {pair && (row.markupCount ?? 0) > 0 && (
              <Button
                variant="ghost"
                size="xs"
                data-revision-link-fix="markups"
                onClick={() => actions.toggleMarkups(row)}
              >
                {`${row.markupCount} ${row.markupCount === 1 ? 'markup' : 'markups'} ${
                  markupChoice === 'stay' ? 'stay' : 'follow'
                }`}{' '}
                {hint('M')}
              </Button>
            )}
          </div>
        )}
      </div>
      {!closed && (
        <div className="flex min-h-0 flex-1 p-1.5">
          <RevisionLinkPairPages
            row={row}
            project={project}
            store={store}
            olderName={olderName}
            newerName={newerName}
            overlay={overlay}
            opacity={opacity}
            geometryOfRow={geometryOfRow}
          />
        </div>
      )}
    </div>
  )
})
