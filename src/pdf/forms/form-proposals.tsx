/**
 * The proposal strip and overlay of Detect and Table fill (`FA-i`), for the Edit form session
 * (`FA-d`) to mount.
 *
 * - **Overlay** (`PdfFormProposalOverlay`): DOM over the canvas in the pane's positioned box, like
 *   the field layer; each proposal drawn dashed in the selection blue with its proposed name. A
 *   click selects (Shift or ⌘/Ctrl adds), and a selected proposal shows **Accept** and **Drop**.
 *   Only the proposals take the pointer; the rest of the pane stays the session's (pan, marquee:
 *   the session turns a marquee into ids with `formProposalsInMarquee`).
 * - **Strip** (`PdfFormProposalStrip`): Detect on (This page, Selected pages, All pages) and
 *   Detect again, the reading progress with Cancel, the count, Table fill's column kinds, and
 *   **Drop** and **Accept** for the selection and **Accept all**. Accepting calls `onAccept`, which
 *   the session runs as one command (`acceptFormProposalsMutation`): one undo step; its refusal
 *   shows in the strip.
 * - **State** (`useFormProposals`): the proposals, the selection and the reading of pages
 *   (`detectFormFieldsOnPages`), so the session holds one value.
 */
import { Check, X } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Button } from '../../ui/components/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import type { PdfFormBox } from '../model/owned-form'
import { type PageSlot, type PageStack, pageToStack, type ViewportSize } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import type { FormFieldProposal, FormTableColumn } from './detect'
import {
  type DetectOnPagesOptions,
  detectFormFieldsOnPages,
  type FormDetectPageRead,
} from './detect-run'
import { stackToScreen } from './placement'
import {
  dropFormProposals,
  formProposalsStatus,
  pickFormProposals,
  setTableColumnKind,
} from './proposals'

// ── Placing ────────────────────────────────────────────────────────────────────────────────

/** A page box on screen: the CSS box around its corners (the view may turn the page). */
export function formProposalScreenBox(
  slot: PageSlot,
  camera: PdfCamera,
  size: ViewportSize,
  box: PdfFormBox,
): { left: number; top: number; width: number; height: number } {
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ].map((corner) => stackToScreen(camera, size, pageToStack(slot, corner)))
  const xs = corners.map((c) => c.x)
  const ys = corners.map((c) => c.y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
}

const SELECTION = 'var(--info, rgb(59 130 246))'
const SELECTED_FILL = 'color-mix(in srgb, var(--info, rgb(59 130 246)) 16%, transparent)'

// ── Overlay ────────────────────────────────────────────────────────────────────────────────

export interface PdfFormProposalOverlayProps {
  stack: PageStack
  camera: PdfCamera
  size: ViewportSize
  proposals: readonly FormFieldProposal[]
  selectedIds: ReadonlySet<string>
  /** A click on a proposal; `additive` with Shift or ⌘/Ctrl. */
  onSelect(id: string, additive: boolean): void
  onAccept(id: string): void
  onDrop(id: string): void
}

export function PdfFormProposalOverlay(props: PdfFormProposalOverlayProps) {
  const { stack, camera, size } = props
  return (
    <div
      data-pdf-form-proposals=""
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      {props.proposals.map((proposal) => {
        const slot = stack.byId.get(proposal.pageId)
        if (!slot) return null
        const placed = formProposalScreenBox(slot, camera, size, proposal.box)
        if (
          placed.left > size.width ||
          placed.top > size.height ||
          placed.left + placed.width < 0 ||
          placed.top + placed.height < 0
        )
          return null
        const selected = props.selectedIds.has(proposal.id)
        const style: CSSProperties = {
          position: 'absolute',
          left: placed.left,
          top: placed.top,
          width: placed.width,
          height: placed.height,
          border: `1px dashed ${SELECTION}`,
          background: selected ? SELECTED_FILL : 'transparent',
          pointerEvents: 'auto',
          cursor: 'pointer',
        }
        return (
          <div
            key={proposal.id}
            role="button"
            tabIndex={-1}
            aria-label={`Proposed ${proposal.kind} field ${proposal.name}`}
            aria-pressed={selected}
            data-pdf-form-proposal={proposal.id}
            style={style}
            onPointerDown={(event) => {
              event.stopPropagation()
              props.onSelect(proposal.id, event.shiftKey || event.metaKey || event.ctrlKey)
            }}
          >
            <span
              className="pointer-events-none absolute bottom-full left-0 whitespace-nowrap rounded-sm px-1 text-[10px] leading-4 text-white"
              style={{ background: SELECTION }}
            >
              {proposal.kind === 'radio' && proposal.onValue
                ? `${proposal.name} · ${proposal.onValue}`
                : proposal.name}
            </span>
            {selected && (
              <span className="absolute top-full left-0 mt-0.5 flex gap-0.5">
                <button
                  type="button"
                  aria-label={`Accept ${proposal.name}`}
                  className="flex size-5 items-center justify-center rounded-sm border bg-background shadow-xs hover:bg-accent"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => props.onAccept(proposal.id)}
                >
                  <Check className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Drop ${proposal.name}`}
                  className="flex size-5 items-center justify-center rounded-sm border bg-background shadow-xs hover:bg-accent"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => props.onDrop(proposal.id)}
                >
                  <X className="size-3.5" />
                </button>
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── State ──────────────────────────────────────────────────────────────────────────────────

/** Detect's page choice (FA30); a typed range is not offered here. */
export type FormDetectScope = 'this' | 'selected' | 'all'

export const FORM_DETECT_SCOPES: readonly { value: FormDetectScope; label: string }[] = [
  { value: 'this', label: 'This page' },
  { value: 'selected', label: 'Selected pages' },
  { value: 'all', label: 'All pages' },
]

export type FormProposalPhase =
  | { kind: 'idle' }
  | { kind: 'reading'; done: number; total: number }
  | { kind: 'review' }

export interface FormProposalState {
  phase: FormProposalPhase
  proposals: FormFieldProposal[]
  /** How many the run proposed, before any was accepted or dropped. */
  found: number
  /** Table fill's columns; null for Detect. */
  columns: FormTableColumn[] | null
  selectedIds: ReadonlySet<string>
}

const EMPTY_SELECTION: ReadonlySet<string> = new Set()

/** The proposals of a session: Detect runs, Table fill results, selection, drop and accept. */
export function useFormProposals() {
  const [state, setState] = useState<FormProposalState>({
    phase: { kind: 'idle' },
    proposals: [],
    found: 0,
    columns: null,
    selectedIds: EMPTY_SELECTION,
  })
  const abort = useRef<AbortController | null>(null)

  const detect = useCallback(
    async (
      pageIds: readonly string[],
      read: FormDetectPageRead,
      options: Omit<DetectOnPagesOptions, 'signal' | 'onProgress'> = {},
    ) => {
      abort.current?.abort()
      const controller = new AbortController()
      abort.current = controller
      setState({
        phase: { kind: 'reading', done: 0, total: pageIds.length },
        proposals: [],
        found: 0,
        columns: null,
        selectedIds: EMPTY_SELECTION,
      })
      const result = await detectFormFieldsOnPages(pageIds, read, {
        ...options,
        signal: controller.signal,
        onProgress: (done, total) => {
          if (abort.current === controller)
            setState((current) => ({ ...current, phase: { kind: 'reading', done, total } }))
        },
      })
      // Replaced by another run, Table fill or Clear: that one owns the state.
      if (abort.current !== controller) return result
      abort.current = null
      setState({
        phase: { kind: 'review' },
        proposals: result.proposals,
        found: result.proposals.length,
        columns: null,
        selectedIds: EMPTY_SELECTION,
      })
      return result
    },
    [],
  )

  return {
    state,
    detect,
    /** Stops reading; the pages read so far are reviewed. */
    cancel: () => abort.current?.abort(),
    /** Table fill's result as the proposals to review. */
    showTable: (proposals: FormFieldProposal[], columns: FormTableColumn[]) => {
      abort.current?.abort()
      abort.current = null
      setState({
        phase: { kind: 'review' },
        proposals,
        found: proposals.length,
        columns,
        selectedIds: EMPTY_SELECTION,
      })
    },
    select: (ids: Iterable<string>, additive = false) =>
      setState((current) => {
        const next = new Set(additive ? current.selectedIds : [])
        for (const id of ids) {
          if (additive && next.has(id)) next.delete(id)
          else next.add(id)
        }
        return { ...current, selectedIds: next }
      }),
    drop: (ids: Iterable<string>) =>
      setState((current) => {
        const gone = new Set(ids)
        return {
          ...current,
          proposals: dropFormProposals(current.proposals, gone),
          selectedIds: new Set([...current.selectedIds].filter((id) => !gone.has(id))),
        }
      }),
    setColumnKind: (column: number, kind: 'text' | 'checkbox') =>
      setState((current) => ({
        ...current,
        proposals: setTableColumnKind(current.proposals, column, kind),
        columns:
          current.columns?.map((entry) => (entry.index === column ? { ...entry, kind } : entry)) ??
          null,
      })),
    clear: () => {
      abort.current?.abort()
      abort.current = null
      setState({
        phase: { kind: 'idle' },
        proposals: [],
        found: 0,
        columns: null,
        selectedIds: EMPTY_SELECTION,
      })
    },
  }
}

// ── Strip ──────────────────────────────────────────────────────────────────────────────────

export interface PdfFormProposalStripProps {
  state: FormProposalState
  /** Detect's scope; absent for Table fill (no scope). */
  scope?: FormDetectScope
  onScopeChange?(scope: FormDetectScope): void
  /** Detect again on the scope. */
  onDetect?(): void
  onCancelReading(): void
  onSelect(ids: Iterable<string>, additive?: boolean): void
  onDrop(ids: Iterable<string>): void
  onColumnKind?(column: number, kind: 'text' | 'checkbox'): void
  /** Runs the accept as one command; the refusal text, or null once added. */
  onAccept(proposals: FormFieldProposal[]): string | null
  onClose(): void
}

export function PdfFormProposalStrip(props: PdfFormProposalStripProps) {
  const { state } = props
  const [message, setMessage] = useState<string | null>(null)
  const selected = pickFormProposals(state.proposals, state.selectedIds)
  const reading = state.phase.kind === 'reading' ? state.phase : null
  const accept = (proposals: FormFieldProposal[]) => {
    const refusal = props.onAccept(proposals)
    setMessage(refusal)
    if (!refusal) props.onDrop(proposals.map((proposal) => proposal.id))
  }
  return (
    <div
      role="toolbar"
      aria-label={state.columns ? 'Table fill' : 'Detect fields'}
      data-pdf-form-proposal-strip=""
      // An overlay under the session's action bar (one or two rows), never under it.
      className="absolute inset-x-0 top-[var(--editor-action-bar-height,0px)] z-[var(--z-control-status)] flex flex-wrap items-center gap-2 border-b bg-background px-2 py-1 text-xs"
    >
      <span className="font-medium">{state.columns ? 'Table fill' : 'Detect fields'}</span>
      {props.scope && props.onScopeChange && (
        <Select
          value={props.scope}
          onValueChange={(value) => props.onScopeChange?.(value as FormDetectScope)}
          disabled={!!reading}
        >
          <SelectTrigger size="sm" aria-label="Detect on" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FORM_DETECT_SCOPES.map((scope) => (
              <SelectItem key={scope.value} value={scope.value}>
                {scope.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {props.onDetect && !state.columns && (
        <Button size="sm" disabled={!!reading} onClick={() => props.onDetect?.()}>
          Detect
        </Button>
      )}
      {reading ? (
        <>
          <span role="status" data-pdf-form-detect-progress="">
            Reading page {Math.min(reading.done + 1, Math.max(reading.total, 1))} of {reading.total}
            …
          </span>
          <Button size="sm" onClick={props.onCancelReading}>
            Cancel
          </Button>
        </>
      ) : (
        state.phase.kind === 'review' && (
          <span role="status">
            {formProposalsStatus(state.proposals.length, state.found)}
            {selected.length ? `, ${selected.length} selected` : ''}
          </span>
        )
      )}
      {state.columns?.map((column) => (
        <span key={column.index} className="flex items-center gap-1">
          <span className="max-w-28 truncate" title={column.header || column.name}>
            {column.header || column.name}
          </span>
          <Select
            value={column.kind}
            onValueChange={(value) =>
              props.onColumnKind?.(column.index, value as 'text' | 'checkbox')
            }
          >
            <SelectTrigger size="sm" aria-label={`Kind of ${column.name}`} className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="text">Text</SelectItem>
              <SelectItem value="checkbox">Checkbox</SelectItem>
            </SelectContent>
          </Select>
        </span>
      ))}
      {message && (
        <span role="alert" className="text-destructive">
          {message}
        </span>
      )}
      <span className="ml-auto flex items-center gap-1">
        <Button
          size="sm"
          disabled={!selected.length}
          onClick={() => props.onDrop(selected.map((proposal) => proposal.id))}
        >
          Drop
        </Button>
        <Button size="sm" disabled={!selected.length} onClick={() => accept(selected)}>
          Accept
        </Button>
        <Button
          size="sm"
          variant="default"
          disabled={!state.proposals.length || !!reading}
          onClick={() => accept(state.proposals)}
        >
          Accept all
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
          <X className="size-4" />
        </Button>
      </span>
    </div>
  )
}
