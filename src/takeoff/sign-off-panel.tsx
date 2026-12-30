/**
 * The Summary's sign-off: each sheet's Takeoff by, Reviewed by and Plans dated on the shared grid,
 * Issue, and what changed since the last issue. Roles are the port's: a cell a person may not set
 * takes no edit here, and the port refuses again. An edit is one step in the workbook's undo list.
 * No formula is typed here.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  lastTakeoffIssue,
  plansDateOf,
  type TakeoffSheetPatch,
} from '../project-records/takeoff-sign-off'
import { Button } from '../ui/components/button'
import { Input } from '../ui/components/input'
import { Notice } from '../ui/components/notice'
import { DataGrid, GRID_ROW_HEIGHT } from '../ui/grid/data-grid'
import { choiceField, type GridColumn, textField } from '../ui/grid/fields'
import type { GridAdapter, GridEdit, GridRow } from '../ui/grid/types'
import { takeoffPorts } from './contract/ports'
import type { TakeoffElement } from './contract/reader'
import type { TakeoffUndoTarget } from './contract/write-port'
import { changesSheet } from './export-model'
import type { TakeoffSignOffOutcome, TakeoffSignOffRead } from './sign-off'
import type { TakeoffChanges } from './sign-off-changes'
import { isWorkbookPorts, type TakeoffWorkbookPorts } from './workbook-ports'

const READ_ONLY: GridAdapter = {
  readOnly: true,
  isEditable: () => false,
  applyEdit: () => ({ ok: false, reason: 'Read only.' }),
  undo: () => {},
  redo: () => {},
}

const readColumn = (id: string, header: string, width: number): GridColumn => ({
  id,
  header,
  width,
  field: textField(),
  editable: false,
})

const dateOf = (iso: string) => iso.slice(0, 10)

/** A patch of one edit, or what is wrong with it. */
function patchOf(
  element: Pick<TakeoffElement, 'id' | 'label'>,
  columnId: string,
  value: unknown,
): TakeoffSheetPatch | string | null {
  const typed = typeof value === 'string' ? value.trim() : ''
  const base = { elementId: element.id, label: element.label }
  if (columnId === 'plansDated') {
    if (!typed) return { ...base, plansDated: null }
    const plansDated = plansDateOf(typed)
    return plansDated ? { ...base, plansDated } : 'Type a date such as 2026-10-30.'
  }
  if (columnId === 'takeoffBy' || columnId === 'reviewedBy')
    return { ...base, [columnId]: typed || null }
  return null
}

function ChangesTable({ changes }: { changes: TakeoffChanges }) {
  const sheet = changesSheet(changes)
  const widths = [180, 110, 320, 100, 100]
  const columns = sheet.headers.map((header, at) => readColumn(`c${at}`, header, widths[at]))
  const rows: GridRow[] = sheet.rows.map((row, at) => ({
    id: `change-${at}`,
    kind: 'line',
    depth: 0,
    values: Object.fromEntries(row.cells.map((cell, c) => [`c${c}`, cell.text])),
  }))
  return (
    <div className="flex flex-col gap-1" data-takeoff-changes={changes.sheets.length}>
      <p className="text-xs text-muted-foreground">{sheet.notes[0]}</p>
      {rows.length > 0 && (
        <div style={{ height: Math.min(rows.length + 1, 12) * GRID_ROW_HEIGHT + 2 }}>
          <DataGrid
            label="Changes since the last issue"
            className="h-full"
            columns={columns}
            rows={rows}
            adapter={READ_ONLY}
          />
        </div>
      )}
    </div>
  )
}

export function TakeoffSignOffSection({
  projectId,
  elements,
  tick,
  onStep,
}: {
  projectId: string
  elements: readonly TakeoffElement[]
  /** Moves with each of the Summary's reads, so this reads again with it. */
  tick: number
  onStep?: (undo: TakeoffUndoTarget) => void
}) {
  const [ports, setPorts] = useState<TakeoffWorkbookPorts | null>(null)
  const [read, setRead] = useState<TakeoffSignOffRead | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [issuedBy, setIssuedBy] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<TakeoffChanges | null>(null)

  useEffect(() => {
    let current = true
    void takeoffPorts().then((lent) => {
      if (current && isWorkbookPorts(lent)) setPorts(lent)
    })
    return () => {
      current = false
    }
  }, [])
  const ask = useCallback(() => {
    if (!ports) return
    void ports.signOff.read(projectId).then(setRead, (error: unknown) => {
      setMessage(error instanceof Error ? error.message : 'The sign-off cannot be read.')
    })
  }, [ports, projectId])
  useEffect(ask, [ask, tick])

  const settle = useCallback(
    (outcome: TakeoffSignOffOutcome) => {
      if (!outcome.ok) setMessage(outcome.refusal.message)
      else {
        setMessage(null)
        if (outcome.undo) onStep?.(outcome.undo)
      }
      ask()
      return outcome.ok
    },
    [ask, onStep],
  )

  const shown = useMemo(() => elements.filter((element) => element.rowCount > 0), [elements])
  const team = read?.team
  const refusals = read?.refusals
  const columns = useMemo<GridColumn[]>(() => {
    const person = (id: string, header: string): GridColumn => ({
      id,
      header,
      width: 170,
      field: team?.length
        ? choiceField(
            team.map((name) => ({ value: name, label: name })),
            { blank: '' },
          )
        : textField(),
      editable: true,
    })
    return [
      readColumn('element', 'Sheet', 200),
      person('takeoffBy', 'Takeoff by'),
      readColumn('takeoffAt', 'Signed', 110),
      person('reviewedBy', 'Reviewed by'),
      readColumn('reviewedAt', 'Signed', 110),
      { id: 'plansDated', header: 'Plans dated', width: 110, field: textField(), editable: true },
    ]
  }, [team])
  const rows = useMemo<GridRow[]>(
    () =>
      shown.map((element) => {
        const sheet = read?.signOff?.sheets?.find((entry) => entry.elementId === element.id)
        return {
          id: element.id,
          kind: 'line',
          depth: 0,
          values: {
            element: element.label,
            takeoffBy: sheet?.takeoffBy?.name ?? null,
            takeoffAt: sheet?.takeoffBy ? dateOf(sheet.takeoffBy.at) : null,
            reviewedBy: sheet?.reviewedBy?.name ?? null,
            reviewedAt: sheet?.reviewedBy ? dateOf(sheet.reviewedBy.at) : null,
            plansDated: sheet?.plansDated ?? null,
          },
        }
      }),
    [shown, read],
  )
  const adapter = useMemo<GridAdapter>(
    () => ({
      readOnly: !ports || (!!refusals?.author && !!refusals.review),
      isEditable: (_row, columnId) =>
        columnId === 'reviewedBy'
          ? !refusals?.review
          : columnId === 'takeoffBy' || columnId === 'plansDated'
            ? !refusals?.author
            : false,
      applyEdit(edit: GridEdit) {
        if (!ports) return { ok: false, reason: 'The sign-off cannot be changed here.' }
        const byElement = new Map<string, TakeoffSheetPatch>()
        for (const update of edit.updates) {
          const element = shown.find((entry) => entry.id === update.rowId)
          if (!element) continue
          const patch = patchOf(element, update.columnId, update.value)
          if (typeof patch === 'string') return { ok: false, reason: patch }
          if (patch) byElement.set(element.id, { ...byElement.get(element.id), ...patch })
        }
        if (byElement.size)
          void ports.signOff.setSheets(projectId, [...byElement.values()]).then(settle)
        return { ok: true }
      },
      undo: () => {},
      redo: () => {},
    }),
    [ports, projectId, refusals, shown, settle],
  )

  if (!read) return null
  const last = lastTakeoffIssue(read.signOff)
  const by = issuedBy.trim()
  const issue = async () => {
    if (!ports) return
    setBusy(true)
    const outcome = await ports.signOff.issue(projectId, {
      by,
      ...(note.trim() ? { note: note.trim() } : {}),
    })
    setBusy(false)
    if (settle(outcome)) {
      setNote('')
      setChanges(null)
    }
  }
  const compare = async () => {
    if (!ports) return
    setBusy(true)
    const answer = await ports.signOff.changes(projectId)
    setBusy(false)
    if (answer && 'refusal' in answer) setMessage(answer.refusal)
    else setChanges(answer)
  }
  return (
    <section className="flex flex-col gap-2" data-takeoff-sign-off={projectId}>
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-medium">Sign-off</h2>
        <span className="text-xs text-muted-foreground" data-takeoff-last-issue="">
          {last
            ? `Issue ${last.number}, ${dateOf(last.at)} by ${last.by}${last.note ? `: ${last.note}` : ''}`
            : 'Not issued yet'}
        </span>
      </div>
      {refusals?.author && !refusals.review ? (
        <p className="text-xs text-muted-foreground">
          As a Reviewer you set Reviewed by and issue. Takeoff by and Plans dated are the Editors’.
        </p>
      ) : null}
      {refusals?.review ? (
        <p className="text-xs text-muted-foreground">{refusals.review.message}</p>
      ) : null}
      {rows.length > 0 ? (
        <div style={{ height: (rows.length + 1) * GRID_ROW_HEIGHT + 2 }}>
          <DataGrid
            label="Sign-off"
            className="h-full"
            columns={columns}
            rows={rows}
            frozenColumns={1}
            adapter={adapter}
            onMessage={setMessage}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-7 w-44"
          aria-label="Issued by"
          placeholder="Issued by"
          list={read.team.length ? 'takeoff-issue-team' : undefined}
          value={issuedBy}
          onChange={(event) => setIssuedBy(event.target.value)}
        />
        {read.team.length > 0 && (
          <datalist id="takeoff-issue-team">
            {read.team.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        )}
        <Input
          className="h-7 w-64"
          aria-label="Issue note"
          placeholder="Note, such as 100% CD set"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          size="xs"
          disabled={busy || !by || !!refusals?.review}
          title={
            refusals?.review?.message ??
            'Marks the takeoff as issued: what later changes compare to'
          }
          onClick={() => void issue()}
          data-testid="takeoff-issue"
        >
          Issue takeoff
        </Button>
        {last ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void compare()}
            data-testid="takeoff-show-changes"
          >
            Changes since issue {last.number}
          </Button>
        ) : null}
      </div>
      {changes ? <ChangesTable changes={changes} /> : null}
      {message ? <Notice layout="box">{message}</Notice> : null}
    </section>
  )
}
