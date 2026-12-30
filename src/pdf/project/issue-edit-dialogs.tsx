/**
 * The dialogs of an issue's row menu in the drawing register: **Move <issue>** with the Issue after
 * select (the issue's place selected, the issue itself left out) and IO7's warning line only when
 * current revisions change, and **Edit <issue>** (name, date, phase; a name another issue has
 * refused). Each commits through `IssueActions`, one undo step of the project's sheets. **Delete
 * <issue>**: the counts of a dry run, the sheets only in this issue, and Move / Delete of the
 * markups.
 */
import { useMemo, useState } from 'react'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES, type DrawingPhase } from '../../guides/phase'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectIssue } from '../../persistence/project-register'
import { Input } from '../../ui/components/input'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { type IssueMarkupChoice, issueDeleteCounts, planIssueDelete } from './issue-delete'
import { currentChangedSheets, type IssueEdit, issueEditRefusal, moveIssue } from './issue-edit'
import { type IssuePlace, issuePlaceOf, issuePlaceOptions, issuePlaceValue } from './issue-place'

/** What the register's issue rows do (the wiring commits through the project's store). */
export interface IssueActions {
  /**
   * Makes the project's store ready before a dialog opens (its sheets opened when they are not);
   * a refusal, or null.
   */
  prepare(): Promise<string | null>
  move(issueId: string, place: IssuePlace): Promise<string | null>
  edit(issueId: string, edit: IssueEdit): Promise<string | null>
  /** How many markups the project holds on these pages (the store's index). */
  markupsOn(pageIds: readonly string[]): number
  delete(issueId: string, markups: IssueMarkupChoice): Promise<string | null>
}

/** "14 sheets get a different current revision. Markups follow." (IO7); null: none does. */
export function moveWarning(
  project: Pick<ProjectDocument, 'sheets' | 'issues'>,
  issueId: string,
  place: IssuePlace,
): string | null {
  const moved = moveIssue(project, issueId, place)
  if (typeof moved === 'string') return null
  const n = currentChangedSheets(project, moved).length
  if (!n) return null
  return `${n} ${n === 1 ? 'sheet gets' : 'sheets get'} a different current revision. Markups follow.`
}

/** Move <issue> (D5): the Issue after select and IO7's warning line. */
export function MoveIssueDialog(props: {
  project: ProjectDocument
  issue: ProjectIssue
  onClose(): void
  move(place: IssuePlace): Promise<string | null>
}) {
  const { project, issue } = props
  const own = issuePlaceOf(project.issues ?? [], issue.id) ?? { kind: 'start' as const }
  const [place, setPlace] = useState<IssuePlace>(own)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const options = issuePlaceOptions(project, issue.id)
  const warning = moveWarning(project, issue.id, place)
  const unchanged = issuePlaceValue(place) === issuePlaceValue(own)
  const submit = async () => {
    if (busy || unchanged) return
    setBusy(true)
    setError(null)
    const refusal = await props.move(place)
    setBusy(false)
    if (refusal) setError(refusal)
    else props.onClose()
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && !busy && props.onClose()}
      title={`Move ${issue.name}`}
      description="Put the issue where it belongs in the project's history: each sheet's revisions follow their issues' order."
      size="sm"
    >
      <PdfDialogBody>
        <div className="min-w-0" data-testid="move-issue-place">
          <FieldInputAdapter
            kind="select"
            aria-label="Issue after"
            value={issuePlaceValue(place)}
            disabled={busy}
            onValueChange={(value) => {
              const option = options.find((each) => each.value === value)
              if (option) setPlace(option.place)
            }}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.place.kind === 'start' ? option.label : `After ${option.label}`}
              </option>
            ))}
          </FieldInputAdapter>
        </div>
        {warning && (
          <p className="text-xs text-muted-foreground" data-testid="move-issue-warning">
            {warning}
          </p>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={props.onClose}
        submitLabel="Move"
        onSubmit={() => void submit()}
        submitDisabled={busy || unchanged}
      />
    </PdfDialog>
  )
}

/** Edit <issue> (D6): name, date and phase; a name another issue has is refused (IO9). */
export function EditIssueDialog(props: {
  project: ProjectDocument
  issue: ProjectIssue
  onClose(): void
  edit(edit: IssueEdit): Promise<string | null>
}) {
  const { project, issue } = props
  const [name, setName] = useState(issue.name)
  const [date, setDate] = useState(issue.date)
  const [phase, setPhase] = useState<DrawingPhase | ''>(issue.phase ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const edit: IssueEdit = { name, date, phase: phase || null }
  const problem = issueEditRefusal(project, issue.id, edit)
  const submit = async () => {
    if (busy || problem) return
    setBusy(true)
    setError(null)
    const refusal = await props.edit(edit)
    setBusy(false)
    if (refusal) setError(refusal)
    else props.onClose()
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && !busy && props.onClose()}
      title={`Edit ${issue.name}`}
      description="The issue's name, date and phase. The date is information only: it never orders the issues."
      size="md"
    >
      <PdfDialogBody>
        <div className="grid grid-cols-[1fr_9rem_9rem] gap-2">
          <Input
            aria-label="Issue name"
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            aria-label="Issue date"
            value={date}
            disabled={busy}
            onChange={(event) => setDate(event.target.value)}
          />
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
        <span className="truncate text-xs text-muted-foreground" data-edit-issue-status>
          {problem ?? ''}
        </span>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={props.onClose}
        submitLabel="Save"
        onSubmit={() => void submit()}
        submitDisabled={busy || !!problem}
      />
    </PdfDialog>
  )
}

const sheetsText = (n: number) => `${n} ${n === 1 ? 'sheet' : 'sheets'}`
const markupsText = (n: number) => `${n} ${n === 1 ? 'markup' : 'markups'}`

/**
 * Delete <issue> (D7): from a dry run of the delete, the sheets that get another current revision,
 * the sheets only in this issue (removed with their markups, IO11) and the markups on its
 * revisions of the other sheets, moved to the revision before or deleted (IO10).
 */
export function DeleteIssueDialog(props: {
  project: ProjectDocument
  issue: ProjectIssue
  onClose(): void
  markupsOn(pageIds: readonly string[]): number
  delete(markups: IssueMarkupChoice): Promise<string | null>
}) {
  const { project, issue } = props
  const [choice, setChoice] = useState<IssueMarkupChoice>('move')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const plan = useMemo(() => planIssueDelete(project, issue.id), [project, issue.id])
  const counts = useMemo(
    () => (typeof plan === 'string' ? null : issueDeleteCounts(plan, props.markupsOn)),
    [plan, props.markupsOn],
  )
  const submit = async () => {
    if (busy || typeof plan === 'string') return
    setBusy(true)
    setError(null)
    const refusal = await props.delete(choice)
    setBusy(false)
    if (refusal) setError(refusal)
    else props.onClose()
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && !busy && props.onClose()}
      title={`Delete ${issue.name}`}
      description="Remove the issue and its revisions from the project. Undo brings them back."
      size="md"
    >
      <PdfDialogBody>
        {typeof plan === 'string' || !counts ? (
          <p className="text-sm">{typeof plan === 'string' ? plan : ''}</p>
        ) : (
          <>
            <p className="text-sm" data-testid="delete-issue-current">
              {counts.currentChanged
                ? `${sheetsText(counts.currentChanged)} ${counts.currentChanged === 1 ? 'gets' : 'get'} a different current revision.`
                : 'No sheet gets a different current revision.'}
            </p>
            {counts.removedSheets > 0 && (
              <div className="flex flex-col gap-1" data-testid="delete-issue-removed">
                <p className="text-sm">
                  {`${sheetsText(counts.removedSheets)} only in this issue will be removed, with their ${markupsText(counts.removedSheetMarkups)}:`}
                </p>
                <ul className="max-h-32 overflow-auto rounded-md border px-2 py-1 text-xs">
                  {plan.removedSheets.map((sheet) => (
                    <li key={sheet.id}>{[sheet.number, sheet.title].filter(Boolean).join(' ')}</li>
                  ))}
                </ul>
              </div>
            )}
            {plan.moves.size > 0 && (
              <div className="flex flex-col gap-2" data-testid="delete-issue-markups">
                <p className="text-sm">
                  {`${markupsText(counts.markups)} ${counts.markups === 1 ? 'is' : 'are'} drawn on this issue’s revisions of the other sheets.`}
                </p>
                <RadioTab
                  value={choice}
                  onValueChange={(value) => setChoice(value as IssueMarkupChoice)}
                  size="sm"
                  aria-label="Markups on the issue’s revisions"
                >
                  <RadioTabItem value="move">Move to the previous revision</RadioTabItem>
                  <RadioTabItem value="delete">Delete them</RadioTabItem>
                </RadioTab>
                {choice === 'move' && counts.unaligned > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {`On ${sheetsText(counts.unaligned)} the revisions are not aligned: their markups move unchanged and are flagged to check.`}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={props.onClose}
        submitLabel="Delete issue"
        submitVariant="destructive"
        onSubmit={() => void submit()}
        submitDisabled={busy || typeof plan === 'string'}
      />
    </PdfDialog>
  )
}
