/**
 * The Slip sheet dialog: Choose PDFs… picks the new revision PDF(s); their pages are matched to the
 * sheets (`planSlipSheet`) and shown in a review table, one row per new page, whose choice replaces
 * a sheet, adds the page as a new sheet or skips it; Carry markups forward (on by default) and
 * Apply, which applies the plan member by member, one undo step each.
 *
 * The sheets come from `members`: the set's member PDFs (P5-l wires the active set) or, without
 * a set, the active PDF alone ("this document").
 *
 * Into split files: the re-issue's file comes preset (`initialFiles`), the members are its volume's
 * split files with their groups, `groupOf` sends unmatched sheets to their group's file or to a row
 * "Add as new file", and the review lists the files "Not in the re-issue".
 *
 * An issue: the issue PDF comes preset, the header shows its kind (full re-issue or partial issue)
 * and its name, editable; pages that are no drawing are skipped as "Kept in the issue"
 * (`isDrawing`). The **Issue** field is in every slip sheet (Set › Slip sheet… too): a name there
 * is recorded on each new page with today's date (`PdfPage.issue`); empty, none is.
 */
import { FilePlus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { Input } from '../../ui/components/input'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import {
  issueDateToday,
  planSlipSheet,
  type SlipSheetAction,
  type SlipSheetFile,
  type SlipSheetMember,
  type SlipSheetMemberPlan,
  type SlipSheetRow,
  slipSheetMemberPlans,
  slipSheetPlanErrors,
  slipSheetUntouchedMembers,
  withRowAction,
} from './slip-sheet-plan'

/** A picked new revision PDF: its pages' labels and its bytes. */
export interface SlipSheetPickedFile {
  file: SlipSheetFile
  bytes: Uint8Array
}

export interface PdfSlipSheetDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The sheets the new pages may replace: a set's members, or the active PDF alone. */
  members: readonly SlipSheetMember[]
  /** What the sheets are, for the description: the set's name or "this PDF". */
  scope: string
  /** Picks new revision PDFs; a refusal when one cannot be read, null when none was picked. */
  pickFiles: () => Promise<SlipSheetPickedFile[] | string | null>
  /** Applies the plan per member; resolves with a refusal, or null once every member is done. */
  onApply: (input: {
    plans: SlipSheetMemberPlan[]
    files: ReadonlyMap<string, Uint8Array>
    carryMarkups: boolean
    /** The reviewed rows and the picked files (rows "Add as new file" are the caller's). */
    rows: SlipSheetRow[]
    picked: SlipSheetPickedFile[]
    /** The issue named in the Issue field (VS18), dated `issueDate` or today; null: none named. */
    issue: { name: string; date: string } | null
    /** Compare with the replaced revisions (shown with `compare`; false without it). */
    compare: boolean
  }) => Promise<string | null>
  /** Files given already (a re-issue of a split volume): planned when the dialog opens. */
  initialFiles?: SlipSheetPickedFile[]
  /** Into split files: a sheet number's group (`SlipSheetPlanOptions.groupOf`). */
  groupOf?: (label: string) => string | null
  /** The name of a new file of `group` ("Vol 2 – Fire alarm"), for the rows' Add as new file. */
  newFileName?: (group: string) => string
  /** The dialog's title; "Slip sheet" by default. */
  title?: string
  /** An issue (VS17): whether a label is a drawing's sheet number (`SlipSheetPlanOptions`). */
  isDrawing?: (label: string) => boolean
  /** With `groupOf`: whether a group no member has may be a new file (default true). */
  newFiles?: boolean
  /** An issue's name (preset in the Issue field, VS16) and its kind as the header reads it. */
  issue?: { name: string; kind: string }
  /** The issue's date (ISO) as Project › Bring in issue gave it; absent: today. */
  issueDate?: string
  /**
   * Offers **Compare with the replaced revisions** (an issue on a project), checked to start with
   * when true.
   */
  compare?: boolean
}

export function PdfSlipSheetDialog(props: PdfSlipSheetDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title ?? 'Slip sheet'}
      description={`Replace sheets of ${props.scope} by the pages of a new revision. Each replaced sheet is kept as an earlier version.`}
      size="xl"
    >
      {props.open && <SlipSheetContents {...props} />}
    </PdfDialog>
  )
}

const actionValue = (action: SlipSheetAction): string =>
  action.kind === 'skip'
    ? 'skip'
    : action.kind === 'new-file'
      ? `new-file:${action.group}`
      : action.kind === 'add'
        ? `add:${action.documentId}`
        : `replace:${action.documentId}:${action.pageId}`

function parseAction(value: string): SlipSheetAction {
  // A group may hold a colon ('prefix:AV').
  if (value.startsWith('new-file:')) return { kind: 'new-file', group: value.slice(9) }
  const [kind, documentId = '', pageId = ''] = value.split(':')
  if (kind === 'replace') return { kind: 'replace', documentId, pageId }
  if (kind === 'add') return { kind: 'add', documentId, afterPageId: null }
  return { kind: 'skip' }
}

const BY_TEXT = { label: 'By label', order: 'By order' } as const

function SlipSheetContents({
  members,
  pickFiles,
  onApply,
  onOpenChange,
  initialFiles,
  groupOf,
  newFileName,
  isDrawing,
  newFiles,
  issue,
  issueDate,
  compare: offerCompare,
}: PdfSlipSheetDialogProps) {
  const options = {
    ...(groupOf && { groupOf }),
    ...(isDrawing && { isDrawing }),
    ...(newFiles !== undefined && { newFiles }),
  }
  const [picked, setPicked] = useState<SlipSheetPickedFile[]>(initialFiles ?? [])
  const [rows, setRows] = useState<SlipSheetRow[]>(() =>
    initialFiles?.length
      ? planSlipSheet(
          members,
          initialFiles.map((item) => item.file),
          options,
        )
      : [],
  )
  const [issueName, setIssueName] = useState(issue?.name ?? '')
  const [carryMarkups, setCarryMarkups] = useState(true)
  const [compare, setCompare] = useState(offerCompare ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const files = useMemo(() => picked.map((item) => item.file), [picked])
  const fileNames = new Map(files.map((file) => [file.fileId, file.fileName]))
  const problems = rows.length ? slipSheetPlanErrors(rows, members) : []
  const several = members.length > 1
  const untouched = groupOf && rows.length ? slipSheetUntouchedMembers(rows, members) : []
  /** The group a row's page could start a new file of: its own, when no member has it. */
  const newGroupOf = (row: SlipSheetRow): string | null => {
    if (row.action.kind === 'new-file') return row.action.group
    const group = groupOf?.(row.label) ?? null
    return group && newFiles !== false && !members.some((member) => member.group === group)
      ? group
      : null
  }

  const choose = async () => {
    setError(null)
    const chosen = await pickFiles()
    if (typeof chosen === 'string') {
      setError(chosen)
      return
    }
    if (!chosen?.length) return
    setPicked(chosen)
    setRows(
      planSlipSheet(
        members,
        chosen.map((item) => item.file),
        options,
      ),
    )
  }

  const apply = async () => {
    if (busy || problems.length || !rows.length) return
    setBusy(true)
    setError(null)
    const refusal = await onApply({
      plans: slipSheetMemberPlans(rows, members, files),
      files: new Map(picked.map((item) => [item.file.fileId, item.bytes])),
      carryMarkups,
      rows,
      picked,
      issue: issueName.trim()
        ? { name: issueName.trim(), date: issueDate ?? issueDateToday() }
        : null,
      compare: offerCompare !== undefined && compare,
    })
    setBusy(false)
    if (refusal) setError(refusal)
    else onOpenChange(false)
  }

  const memberName = (member: SlipSheetMember) => (several ? `${member.name} › ` : '')

  return (
    <>
      <PdfDialogBody>
        <div className="flex flex-wrap items-center gap-3">
          {issue && (
            <span className="text-sm font-medium" data-slip-sheet-issue-kind>
              {issue.kind}
            </span>
          )}
          <label htmlFor="pdf-slip-sheet-issue" className="text-sm">
            Issue
          </label>
          <Input
            id="pdf-slip-sheet-issue"
            aria-label="Issue name"
            className="h-8 max-w-72 flex-1"
            placeholder="None (Bulletin 3, ASI 12…)"
            disabled={busy}
            value={issueName}
            onChange={(event) => setIssueName(event.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void choose()}>
            <FilePlus /> Choose PDFs…
          </Button>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {files.length
              ? files.map((file) => file.fileName).join(', ')
              : 'Pick the new revision PDF or PDFs.'}
          </span>
        </div>
        {rows.length > 0 && (
          <table className="w-full text-sm" aria-label="Slip sheet review">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-2 font-normal">New page</th>
                <th className="py-1 pr-2 font-normal">Match</th>
                <th className="py-1 font-normal">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.fileId}:${row.pageIndex}`} data-testid={`slip-sheet-row-${index}`}>
                  <td className="py-1 pr-2">
                    <span className="block truncate" title={fileNames.get(row.fileId)}>
                      {files.length > 1 ? `${fileNames.get(row.fileId)} · ` : ''}
                      {row.label}
                    </span>
                  </td>
                  <td className="py-1 pr-2 text-xs text-muted-foreground" data-slip-sheet-by>
                    {row.note ?? (row.by ? BY_TEXT[row.by] : 'None')}
                  </td>
                  <td className="py-1">
                    <FieldInputAdapter
                      kind="select"
                      aria-label={`Action for page ${row.label}`}
                      className="w-full min-w-0"
                      disabled={busy}
                      value={actionValue(row.action)}
                      onValueChange={(value) => {
                        setRows((current) => withRowAction(current, index, parseAction(value)))
                        setError(null)
                      }}
                    >
                      <option value="skip">Skip</option>
                      {newGroupOf(row) !== null && (
                        <option value={`new-file:${newGroupOf(row)}`}>
                          {`Add as new file ${newFileName?.(newGroupOf(row)!) ?? newGroupOf(row)}`}
                        </option>
                      )}
                      {members.map((member) => (
                        <option key={`add:${member.documentId}`} value={`add:${member.documentId}`}>
                          {several ? `Add as new sheet to ${member.name}` : 'Add as new sheet'}
                        </option>
                      ))}
                      {members.flatMap((member) =>
                        member.pages.map((page) => (
                          <option key={page.id} value={`replace:${member.documentId}:${page.id}`}>
                            {`Replace ${memberName(member)}${page.label}`}
                          </option>
                        )),
                      )}
                    </FieldInputAdapter>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {untouched.length > 0 && (
          <p className="text-xs text-muted-foreground" data-slip-sheet-not-in>
            {`Not in the re-issue (kept as they are): ${untouched.map((member) => member.name).join(', ')}`}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id="pdf-slip-sheet-carry"
              aria-label="Carry markups forward"
              disabled={busy}
              checked={carryMarkups}
              onCheckedChange={(on) => setCarryMarkups(on === true)}
            />
            <label htmlFor="pdf-slip-sheet-carry">Carry markups forward</label>
          </div>
          {offerCompare !== undefined && (
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id="pdf-slip-sheet-compare"
                aria-label="Compare with the replaced revisions"
                disabled={busy}
                checked={compare}
                onCheckedChange={(on) => setCompare(on === true)}
              />
              <label htmlFor="pdf-slip-sheet-compare">Compare with the replaced revisions</label>
            </div>
          )}
          <span className="ml-auto truncate text-xs text-muted-foreground" data-slip-sheet-status>
            {problems[0] ?? ''}
          </span>
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel={busy ? 'Applying…' : 'Apply'}
        onSubmit={() => void apply()}
        submitDisabled={busy || !rows.length || problems.length > 0}
      />
    </>
  )
}
