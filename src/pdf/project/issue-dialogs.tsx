/**
 * The dialogs of issues and the drawing register:
 *
 * - **Bring in issue** (Project › Bring in issue…, which absorbs Slip sheet on a project): the
 *   issue's name, date and phase and its PDFs (one issue), uploaded or existing PDFs of the project
 *   or the library (October 22); Bring in hands them to project intake, which splits them into
 *   sheet files of the issue.
 * - **Drawing register** (Project › Drawing register…): the sheets with their current revision and
 *   the earlier ones (opened read only as page versions are), the number and title corrected by
 *   hand, the issues with What changed, and the transmittal log as
 *   CSV or PDF.
 * - **What changed in <issue>** (`WhatChangedPanel`): a tab of the PDF workspace's bottom strip
 *   (follower kind `issue-impact`): the impact rows by section (`issue-impact.ts`), each with its
 *   actions, the estimate rows' $ effect, and once resolved what was done and by whom. For a
 *   sheet-file issue a summary to read: Open narrative at the top when the bulletin has one,
 *   Drawings with what changed, the narrative's line and the takeoff hint, and **Reissued without
 *   change (n)** collapsed, each row openable; no action anywhere.
 */
import { type IssueSetupGroup, issueSetupRowText } from './issue-setup'
import {
  type IssuePlace,
  issuePlaceChoice,
  issuePlaceOptions,
  issuePlaceValue,
} from './issue-place'
import { ArrowUpDown, FilePlus, Pencil, Trash2 } from 'lucide-react'
import { RowMenu } from '../../ui/row-menu'
import { toast } from '../../ui/components/sonner'
import {
  DeleteIssueDialog,
  EditIssueDialog,
  type IssueActions,
  MoveIssueDialog,
} from './issue-edit-dialogs'
import type { LibraryFolder } from '../../persistence/library-entry'
import { LibraryDocumentPicker, type LibraryPickerItem } from '../../ui/library-document-picker'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import type { IssueFileChoice, IssueFileChoices } from '../volume-split/issue-choice'
import { issueNameOf } from '../volume-split/reissue'
import { useEffect, useMemo, useState } from 'react'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES, type DrawingPhase } from '../../guides/phase'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  currentRevision,
  type ImpactAction,
  revisionLabel,
} from '../../persistence/project-register'
import { Button } from '../../ui/components/button'
import { Input } from '../../ui/components/input'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import {
  effectText,
  IMPACT_ACTION_LABELS,
  IMPACT_SECTION_LABELS,
  IMPACT_SECTIONS,
  type ImpactRow,
} from './issue-impact'

/** A PDF of the issue: of the project or library, or a file from the computer. */
export type BringInIssueFile =
  | { documentId: string; fileName: string }
  | { fileName: string; bytes: Uint8Array }

/** What Bring in issue hands on: the issue's PDFs (one issue), name, date and phase. */
export interface BringInIssueInput {
  name: string
  date: string
  phase?: DrawingPhase
  /** "Issue after" (issue order, D9): where the issue goes; absent: after the latest. */
  place?: IssuePlace
  /** One at least; several PDFs are one issue. */
  files: BringInIssueFile[]
}

const today = () => new Date().toISOString().slice(0, 10)

/** Where the issue's files come from. */
type IssueSource = 'upload' | 'existing'

const pickerItem = (choice: IssueFileChoice): LibraryPickerItem => ({
  id: choice.documentId,
  name: choice.place === 'issues' ? `${choice.name} (Issues)` : choice.name,
  ...(choice.folderId !== undefined && { folderId: choice.folderId }),
})

/**
 * Project › Bring in issue… (one way in with the issue toast since October 22): the issue's name,
 * date and phase, and its PDFs, one or several (one issue): **Upload file** (Choose PDFs…) or
 * **Existing file**, PDFs of the project (newest first, issue members after) or of the library, the
 * ones recognised as the issue preselected. Bring in hands them to project intake: sheet files of
 * the issue, a sheet it revises given a new revision.
 */
export function BringInIssueDialog(props: {
  project: ProjectDocument
  /** The PDFs offered as Existing file; `library` null while read or without library access. */
  choices: IssueFileChoices
  folders: readonly LibraryFolder[]
  /** The PDFs to start with (recognised as the issue); empty: none. */
  preselected: readonly string[]
  onClose(): void
  pickFiles(): Promise<{ fileName: string; bytes: Uint8Array }[] | string | null>
  /** Shows the review; resolves with a refusal, or null once it is shown. */
  onContinue(input: BringInIssueInput): Promise<string | null>
}) {
  const { project, choices } = props
  const [name, setName] = useState('')
  const [named, setNamed] = useState(false)
  const [date, setDate] = useState(today)
  const [phase, setPhase] = useState<DrawingPhase | ''>(project.phase ?? '')
  const [chosenPlace, setChosenPlace] = useState<IssuePlace | null>(null)
  const [source, setSource] = useState<IssueSource | null>(null)
  const [uploaded, setUploaded] = useState<{ fileName: string; bytes: Uint8Array }[]>([])
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Existing file first when there is one to preselect, until the person picks a source or file.
  const shownSource: IssueSource = source ?? (props.preselected.length ? 'existing' : 'upload')
  const picked = chosen ?? new Set(props.preselected)
  // In project order (the oldest first, as they were added), then the library's.
  const existing = [
    ...choices.project.filter((choice) => picked.has(choice.documentId)).reverse(),
    ...(choices.library ?? []).filter((choice) => picked.has(choice.documentId)),
  ]
  const files: BringInIssueFile[] =
    shownSource === 'upload'
      ? uploaded
      : existing.map((choice) => ({ documentId: choice.documentId, fileName: choice.name }))
  const shownName = named ? name : files[0] ? issueNameOf(files[0].fileName) : ''
  // "Issue after" (D9): after the latest by default; an issue the project has, at its place (IO15).
  const placeOptions = issuePlaceOptions(project)
  const shownPlace = issuePlaceChoice(project, shownName, chosenPlace)
  const problems = [
    ...(files.length ? [] : ['Pick the PDF or PDFs of the issue.']),
    ...(shownName.trim() ? [] : ['Name the issue.']),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? [] : ['Give the issue a date (YYYY-MM-DD).']),
  ]

  const choose = async () => {
    setError(null)
    const picked = await props.pickFiles()
    if (typeof picked === 'string') return setError(picked)
    if (picked?.length) setUploaded(picked)
  }
  const proceed = async () => {
    if (busy || problems.length) return
    setBusy(true)
    setError(null)
    const refusal = await props.onContinue({
      name: shownName.trim(),
      date: date.trim(),
      ...(phase && { phase }),
      ...(shownPlace.place && { place: shownPlace.place }),
      files,
    })
    setBusy(false)
    if (refusal) setError(refusal)
    else props.onClose()
  }

  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && !busy && props.onClose()}
      title="Bring in issue"
      description={`Bring an issue into ${project.name || 'the project'}: its PDFs are split into sheets, a sheet it revises given a new revision and the earlier one kept, each naming the issue.`}
      size="lg"
    >
      <PdfDialogBody>
        <div
          className={
            shownPlace.place
              ? 'grid grid-cols-[1fr_9rem_11rem_9rem] gap-2'
              : 'grid grid-cols-[1fr_9rem_9rem] gap-2'
          }
        >
          <Input
            aria-label="Issue name"
            placeholder="Issue name (Addendum 2)"
            value={shownName}
            disabled={busy}
            onChange={(event) => {
              setNamed(true)
              setName(event.target.value)
            }}
          />
          <Input
            aria-label="Issue date"
            value={date}
            disabled={busy}
            onChange={(event) => setDate(event.target.value)}
          />
          {shownPlace.place && (
            <div className="min-w-0" data-testid="bring-in-issue-place">
              <FieldInputAdapter
                kind="select"
                aria-label="Issue after"
                value={issuePlaceValue(shownPlace.place)}
                disabled={busy || shownPlace.locked}
                onValueChange={(value) => {
                  const option = placeOptions.find((each) => each.value === value)
                  if (option) setChosenPlace(option.place)
                }}
              >
                {/* No labels on this row: "At the start", "After Bulletin 4 (latest)". */}
                {placeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.place.kind === 'start' ? option.label : `After ${option.label}`}
                  </option>
                ))}
              </FieldInputAdapter>
            </div>
          )}
          <FieldInputAdapter
            kind="select"
            aria-label="Issue phase"
            value={phase}
            disabled={busy}
            onValueChange={(value) => setPhase(value as DrawingPhase | '')}
          >
            <option value="">No phase</option>
            {DRAWING_PHASES.map((entry) => (
              <option key={entry} value={entry}>
                {DRAWING_PHASE_LABELS[entry]}
              </option>
            ))}
          </FieldInputAdapter>
        </div>
        <RadioTab
          value={shownSource}
          onValueChange={(value) => {
            setSource(value as IssueSource)
            if (chosen === null) setChosen(new Set(props.preselected))
            setError(null)
          }}
          size="sm"
          aria-label="Issue file"
        >
          <RadioTabItem value="upload">Upload file</RadioTabItem>
          <RadioTabItem value="existing">Existing file</RadioTabItem>
        </RadioTab>
        {shownSource === 'upload' ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void choose()}>
              <FilePlus /> Choose PDFs…
            </Button>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {uploaded.length
                ? uploaded.map((file) => file.fileName).join(', ')
                : 'Pick the PDF or PDFs of the issue on your computer.'}
            </span>
          </div>
        ) : (
          <div className="max-h-72 overflow-auto rounded-md border" data-testid="issue-file-picker">
            <LibraryDocumentPicker
              open={choices.project.map(pickerItem)}
              openTitle="In this project"
              entries={choices.library?.map(pickerItem) ?? null}
              folders={props.folders}
              checked={picked}
              onCheckedChange={(next) => {
                setSource('existing')
                setChosen(next)
                setError(null)
              }}
              disabled={busy}
            />
          </div>
        )}
        <span className="truncate text-xs text-muted-foreground" data-bring-in-status>
          {problems[0] ?? (files.length > 1 ? `${files.length} PDFs, one issue.` : '')}
        </span>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={props.onClose}
        submitLabel={busy ? 'Reading…' : 'Bring in'}
        onSubmit={() => void proceed()}
        submitDisabled={busy || problems.length > 0}
      />
    </PdfDialog>
  )
}

/** The dialogs of an issue's row menu. */
type IssueDialogKind = 'edit' | 'move' | 'delete'

export function DrawingRegisterDialog(props: {
  project: ProjectDocument
  nameOf(documentId: string): string
  onClose(): void
  /** Opens a revision of sheet `sheetId` (a sheet file: in the project's sheets tab). */
  openRevision(ref: { documentId: string; pageId: string }, sheetId: string): void
  editSheet(sheetId: string, change: { number?: string; title?: string | null }): void
  whatChanged(issueId: string): void
  exportLog(format: 'csv' | 'pdf'): void
  /** An issue's Check revision links…; absent: not offered. */
  checkRevisionLinks?(issueId: string): void
  /**
   * Edit…, Move… and Delete… of an issue (issue order); absent or null: the row menu is not shown.
   */
  issueActions?: IssueActions | null
  /**
   * Opens on this issue's Delete confirmation (the intake panel's Remove added sheets…); its Cancel
   * goes back to the register.
   */
  deleteFirst?: string | null
}) {
  const { project } = props
  const [editing, setEditing] = useState<{ id: string; number: string; title: string } | null>(null)
  // The issue dialog shown in place of the register, then back to the register.
  const [issueDialog, setIssueDialog] = useState<{ kind: IssueDialogKind; issueId: string } | null>(
    null,
  )
  const [preparing, setPreparing] = useState(false)
  const actions = props.issueActions ?? null
  const openIssueDialog = async (kind: IssueDialogKind, issueId: string) => {
    if (!actions || preparing) return
    setPreparing(true)
    const refusal = await actions.prepare()
    setPreparing(false)
    if (refusal) toast.error(refusal)
    else setIssueDialog({ kind, issueId })
  }
  // Remove added sheets…: straight to the issue's Delete confirmation, once.
  const deleteFirst = props.deleteFirst ?? null
  useEffect(() => {
    if (deleteFirst) void openIssueDialog('delete', deleteFirst)
  }, [deleteFirst])
  const issueNames = useMemo(
    () => new Map((project.issues ?? []).map((issue) => [issue.id, issue.name])),
    [project.issues],
  )
  const sheets = project.sheets ?? []
  const dialogIssue = issueDialog
    ? project.issues?.find((issue) => issue.id === issueDialog.issueId)
    : undefined
  if (actions && issueDialog && dialogIssue) {
    const back = () => setIssueDialog(null)
    if (issueDialog.kind === 'move')
      return (
        <MoveIssueDialog
          project={project}
          issue={dialogIssue}
          onClose={back}
          move={(place) => actions.move(dialogIssue.id, place)}
        />
      )
    if (issueDialog.kind === 'delete')
      return (
        <DeleteIssueDialog
          project={project}
          issue={dialogIssue}
          onClose={back}
          markupsOn={actions.markupsOn}
          delete={(markups) => actions.delete(dialogIssue.id, markups)}
        />
      )
    return (
      <EditIssueDialog
        project={project}
        issue={dialogIssue}
        onClose={back}
        edit={(edit) => actions.edit(dialogIssue.id, edit)}
      />
    )
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && props.onClose()}
      title="Drawing register"
      description="The project's sheets with their current revision across files, and its issues. Earlier revisions open read only."
      size="xl"
    >
      <PdfDialogBody>
        <div className="flex flex-wrap items-center gap-2">
          <span className="ml-auto text-xs text-muted-foreground">Transmittal log</span>
          <Button variant="outline" size="sm" onClick={() => props.exportLog('csv')}>
            CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => props.exportLog('pdf')}>
            PDF
          </Button>
        </div>
        {sheets.length ? (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-sm" aria-label="Sheets">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1 pr-2 font-normal">Sheet</th>
                  <th className="py-1 pr-2 font-normal">Title</th>
                  <th className="py-1 pr-2 font-normal">Current</th>
                  <th className="py-1 font-normal">Earlier</th>
                </tr>
              </thead>
              <tbody>
                {sheets.map((sheet) => {
                  const current = currentRevision(sheet)
                  const last = sheet.revisions.length - 1
                  const editingThis = editing?.id === sheet.id
                  return (
                    <tr key={sheet.id} data-testid={`register-sheet-${sheet.number}`}>
                      <td className="py-1 pr-2">
                        {editingThis ? (
                          <Input
                            size="sm"
                            aria-label="Sheet number"
                            value={editing.number}
                            onChange={(event) =>
                              setEditing({ ...editing, number: event.target.value })
                            }
                          />
                        ) : (
                          <button
                            type="button"
                            className="text-left hover:underline"
                            title="Correct the number and title"
                            onClick={() =>
                              setEditing({
                                id: sheet.id,
                                number: sheet.number,
                                title: sheet.title ?? '',
                              })
                            }
                          >
                            {sheet.number}
                          </button>
                        )}
                      </td>
                      <td className="py-1 pr-2">
                        {editingThis ? (
                          <span className="flex gap-1">
                            <Input
                              size="sm"
                              aria-label="Sheet title"
                              value={editing.title}
                              onChange={(event) =>
                                setEditing({ ...editing, title: event.target.value })
                              }
                            />
                            <Button
                              size="sm"
                              onClick={() => {
                                props.editSheet(sheet.id, {
                                  number: editing.number,
                                  title: editing.title || null,
                                })
                                setEditing(null)
                              }}
                            >
                              Save
                            </Button>
                          </span>
                        ) : (
                          <span className="truncate">{sheet.title ?? ''}</span>
                        )}
                      </td>
                      <td className="py-1 pr-2">
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => props.openRevision(current, sheet.id)}
                          title={props.nameOf(current.documentId)}
                        >
                          {revisionLabel(sheet, last)}
                          {current.issueId ? ` · ${issueNames.get(current.issueId) ?? ''}` : ''}
                        </button>
                      </td>
                      <td className="py-1 text-xs">
                        {sheet.revisions.slice(0, last).map((revision, index) => (
                          <button
                            key={`${revision.documentId}:${revision.pageId}`}
                            type="button"
                            className="mr-2 text-muted-foreground hover:underline"
                            title={props.nameOf(revision.documentId)}
                            onClick={() => props.openRevision(revision, sheet.id)}
                          >
                            {revisionLabel(sheet, index)}
                          </button>
                        ))}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="panel-empty">
            No sheets yet: Update from the drawing index, or bring in an issue.
          </p>
        )}
        {(project.issues ?? []).length > 0 && (
          <table className="w-full text-sm" aria-label="Issues">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-2 font-normal">Issue</th>
                <th className="py-1 pr-2 font-normal">Date</th>
                <th className="py-1 pr-2 font-normal">State</th>
                <th className="py-1 font-normal" />
              </tr>
            </thead>
            <tbody>
              {(project.issues ?? []).map((issue) => (
                <tr key={issue.id} data-testid={`register-issue-${issue.id}`}>
                  <td className="py-1 pr-2">{issue.name}</td>
                  <td className="py-1 pr-2">{issue.date}</td>
                  <td className="py-1 pr-2 text-xs text-muted-foreground">
                    {issue.closed ? 'Closed' : 'Open'}
                  </td>
                  <td className="py-1 text-right">
                    <span className="inline-flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => props.whatChanged(issue.id)}
                      >
                        What changed
                      </Button>
                      {props.checkRevisionLinks && (
                        <Button
                          variant="outline"
                          size="sm"
                          data-testid={`register-check-links-${issue.id}`}
                          onClick={() => props.checkRevisionLinks!(issue.id)}
                        >
                          Check revision links…
                        </Button>
                      )}
                      {actions && (
                        <RowMenu
                          label={`Issue actions ${issue.name}`}
                          disabled={preparing}
                          visible
                          entries={[
                            {
                              label: 'Edit…',
                              icon: <Pencil />,
                              onSelect: () => void openIssueDialog('edit', issue.id),
                            },
                            {
                              label: 'Move…',
                              icon: <ArrowUpDown />,
                              onSelect: () => void openIssueDialog('move', issue.id),
                            },
                            {
                              label: 'Delete…',
                              icon: <Trash2 />,
                              destructive: true,
                              onSelect: () => void openIssueDialog('delete', issue.id),
                            },
                          ]}
                        />
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PdfDialogBody>
      <PdfDialogActions onCancel={props.onClose} cancelLabel="Close" />
    </PdfDialog>
  )
}

/**
 * What changed in <issue> as a tab: the issue chosen (an issue select at the top), its rows by
 * section with their actions, and once resolved what was done and by whom.
 */
export function WhatChangedPanel(props: {
  issues: readonly { id: string; name: string; closed: boolean }[]
  issueId: string | null
  onIssue(issueId: string): void
  rows: readonly ImpactRow[] | null
  resolve(row: ImpactRow, action: ImpactAction): void
  open(row: ImpactRow): void
  /** The Setup section: Auto-setup's rows on the issue's pages, per PDF; null while read. */
  setup?: readonly IssueSetupGroup[] | null
  /** Setup's Apply for one PDF (one Auto-setup undo step there). */
  applySetup?(documentId: string): void
  /** Opens the issue's narrative page; absent or null: the issue has none. */
  openNarrative?: (() => void) | null
}) {
  const { rows } = props
  const issue = props.issues.find((entry) => entry.id === props.issueId)
  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-3" data-testid="what-changed">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">What changed in</span>
        {props.issues.length ? (
          <FieldInputAdapter
            kind="select"
            aria-label="Issue"
            className="w-64"
            value={props.issueId ?? ''}
            onValueChange={props.onIssue}
          >
            {props.issues.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
                {entry.closed ? ' (closed)' : ''}
              </option>
            ))}
          </FieldInputAdapter>
        ) : (
          <span className="text-sm text-muted-foreground">no issue yet</span>
        )}
      </div>
      {!issue ? (
        <p className="panel-empty">
          Bring in an issue (Project › Bring in issue…) to see what it changed.
        </p>
      ) : rows === null ? (
        <p className="panel-empty">Reading the project…</p>
      ) : !rows.length && !props.setup?.length ? (
        <p className="panel-empty">The issue revised no sheet of the register.</p>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-auto">
          {issue.closed && (
            <p className="text-xs text-muted-foreground" data-testid="what-changed-closed">
              Every row is resolved: the issue is closed.
            </p>
          )}
          {!!props.setup?.length && (
            <section aria-label="Setup" data-testid="what-changed-setup">
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">
                Setup ({props.setup.reduce((sum, group) => sum + group.rows.length, 0)})
              </h3>
              <ul className="space-y-2">
                {props.setup.map((group) => (
                  <li key={group.documentId} data-testid={`setup-group-${group.documentId}`}>
                    <div className="flex items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      {props.applySetup && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => props.applySetup?.(group.documentId)}
                        >
                          Apply
                        </Button>
                      )}
                    </div>
                    <ul className="mt-0.5 space-y-0.5">
                      {group.rows.map((row) => (
                        <li
                          key={row.id}
                          className="truncate text-xs text-muted-foreground"
                          data-testid={`setup-row-${row.id}`}
                        >
                          {issueSetupRowText(
                            row,
                            group.setup.steps.find((step) => step.kind === row.step)?.name ??
                              row.step,
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {props.openNarrative && (
            <button
              type="button"
              className="block w-full truncate text-left text-sm hover:underline"
              data-testid="what-changed-narrative"
              onClick={props.openNarrative}
            >
              Open narrative
            </button>
          )}
          {IMPACT_SECTIONS.map((section) => {
            const list = rows.filter((row) => row.section === section)
            if (!list.length) return null
            // Reissued without change (SR12): collapsed, each sheet openable to check.
            if (section === 'reissued')
              return (
                <details
                  key={section}
                  aria-label={IMPACT_SECTION_LABELS[section]}
                  data-testid="what-changed-reissued"
                >
                  <summary className="mb-1 cursor-pointer text-xs font-medium text-muted-foreground">
                    {IMPACT_SECTION_LABELS[section]} ({list.length})
                  </summary>
                  <ul className="space-y-1">
                    {list.map((row) => (
                      <li key={row.id} data-testid={`impact-row-${row.id}`}>
                        <button
                          type="button"
                          className="w-full truncate text-left text-sm hover:underline"
                          title={row.detail}
                          onClick={() => props.open(row)}
                        >
                          {row.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )
            return (
              <section key={section} aria-label={IMPACT_SECTION_LABELS[section]}>
                <h3 className="mb-1 text-xs font-medium text-muted-foreground">
                  {IMPACT_SECTION_LABELS[section]} ({list.length})
                </h3>
                <ul className="space-y-1">
                  {list.map((row) => (
                    <li
                      key={row.id}
                      className="flex items-center gap-2 text-sm"
                      data-testid={`impact-row-${row.id}`}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left hover:underline"
                        onClick={() => props.open(row)}
                      >
                        <span className="block truncate">{row.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.detail}
                        </span>
                        {row.section === 'drawings' &&
                          row.narrative?.map((line) => (
                            <span
                              key={line}
                              className="block truncate text-xs"
                              data-impact-narrative
                            >
                              {line}
                            </span>
                          ))}
                        {row.section === 'drawings' && row.hint && (
                          <span className="block truncate text-xs" data-impact-takeoff-hint>
                            {row.hint.text}
                          </span>
                        )}
                        {row.section === 'drawings' && row.note && (
                          <span
                            className="block truncate text-xs text-muted-foreground"
                            data-impact-note
                          >
                            {row.note}
                          </span>
                        )}
                      </button>
                      {row.section === 'estimate' && row.effect && (
                        <span
                          className="shrink-0 text-xs tabular-nums"
                          data-impact-effect
                          title={`Bid total ${effectText(row.effect.total, row.effect.currency)} with ${row.effect.changes} pending ${row.effect.changes === 1 ? 'change' : 'changes'}`}
                        >
                          {effectText(row.effect.line, row.effect.currency)}
                        </span>
                      )}
                      {row.resolution ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {IMPACT_ACTION_LABELS[row.resolution.action]} · {row.resolution.by}
                          {row.resolution.agent ? ' (agent)' : ''}
                        </span>
                      ) : row.actions.length ? (
                        row.actions.map((action) => (
                          <Button
                            key={action}
                            variant="outline"
                            size="sm"
                            onClick={() => props.resolve(row, action)}
                          >
                            {IMPACT_ACTION_LABELS[action]}
                          </Button>
                        ))
                      ) : (
                        // A summary row (a sheet-file issue): nothing to resolve.
                        <Button variant="outline" size="sm" onClick={() => props.open(row)}>
                          Open
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
