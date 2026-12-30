/**
 * The Inspector's header over selected markups: the subject, typed in place for one markup, and the
 * padlock that locks or unlocks the selection. Both left the Review section. For one selected group
 * the header holds its name, typed in place, with Edit group and Ungroup before the padlock; they
 * left the Group section.
 *
 * - **Subject:** Enter or blur commits a changed subject, Escape restores. An empty subject gives
 *   the markup its kind's default (a placed signature: Signature or Initials); a measurement's is an own value over its type
 *   (`splitMeasurementWrite`), and while it differs from the type's a button beside it resets it.
 *   Several markups keep the title "*n* markups".
 * - **Padlock:** pressed while a selected markup is locked; a click unlocks every selected markup
 *   then, else locks them all. One undoable command.
 */
import { Lock, LockOpen, RotateCcw, SquarePen, Ungroup } from 'lucide-react'
import type React from 'react'
import type { HistoryMutation } from '../../shell/history/document-history'
import { IconButton } from '../../ui/components/icon-button'
import { useCommittedText } from '../../ui/use-committed-text'
import { selectedGroupId } from '../commands/group-rules'
import { renameGroupMutation, ungroupMarkupsMutation } from '../commands/groups'
import { updateMarkupsMutation } from '../commands/markups'
import { resetMeasurementsToTypeMutation } from '../commands/measurement-types'
import type { PdfDocument } from '../model/document'
import { DEFAULT_MARKUP_GROUP_NAME } from '../model/group'
import { markupDefaultSubject, type PdfMarkup } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import { selectedMarkups } from './markup-fields'
import { splitMeasurementWrite } from './measurement-write'
import { measurementFieldStates } from './measurement-fields'
import type { PdfRunCommand } from './run-command'

/** The one group the selection is, or null (`selectedGroupId`). */
const selectedGroup = (document: PdfDocument, markupIds: readonly string[]) => {
  const groupId = selectedGroupId(document.records, markupIds)
  return groupId ? (document.records.groups.find((group) => group.id === groupId) ?? null) : null
}

/** The header's title over the selected markups (the dock panel's accessible name). */
export function pdfMarkupHeaderTitle(document: PdfDocument, markupIds: readonly string[]): string {
  const group = selectedGroup(document, markupIds)
  if (group) return group.name || DEFAULT_MARKUP_GROUP_NAME
  const markups = selectedMarkups(document, markupIds)
  return markups.length === 1 ? markups[0].subject || 'Markup' : `${markups.length} markups`
}

/** Whether the header holds a name typed in place (one group, or one markup's subject). */
export const pdfMarkupHeaderEditable = (document: PdfDocument, markupIds: readonly string[]) =>
  !!selectedGroup(document, markupIds) || selectedMarkups(document, markupIds).length === 1

/**
 * The default subject of a markup: its kind's, a text markup's variant's, a placed signature's
 * mark's (`markupDefaultSubject`).
 */
const defaultSubject = markupDefaultSubject

/**
 * The command of a subject typed for `markup`, or null when it is unchanged. Empty: the kind's
 * default subject, or for a measurement its type's.
 */
export function subjectMutation(
  markup: PdfMarkup,
  text: string,
): HistoryMutation<PdfDocument> | null {
  const next = text.trim()
  if (next === markup.subject) return null
  if (isMeasurementKind(markup.kind))
    return next
      ? splitMeasurementWrite([markup.id], [markup.id], { subject: next })
      : resetMeasurementsToTypeMutation([markup.id], ['subject'])
  return updateMarkupsMutation([markup.id], { subject: next || defaultSubject(markup) })
}

/** The padlock's command: unlock every selected markup while one is locked, else lock them. */
export function lockToggleMutation(markups: readonly PdfMarkup[]): HistoryMutation<PdfDocument> {
  const locked = markups.some((markup) => markup.locked)
  return updateMarkupsMutation(
    markups.map((markup) => markup.id),
    { locked: !locked },
  )
}

export interface PdfMarkupHeaderProps {
  document: PdfDocument
  markupIds: readonly string[]
  run: PdfRunCommand
}

/**
 * The name typed in the header: one group's name, or one markup's subject; null otherwise (the
 * title shows instead).
 */
export function PdfMarkupHeaderName({ document, markupIds, run }: PdfMarkupHeaderProps) {
  const group = selectedGroup(document, markupIds)
  if (group) {
    const locked = selectedMarkups(document, markupIds).some((markup) => markup.locked)
    return (
      <HeaderNameInput
        key={group.id}
        label="Group name"
        value={group.name}
        placeholder={DEFAULT_MARKUP_GROUP_NAME}
        disabled={locked}
        apply={(text) =>
          text.trim() === group.name ? null : run(renameGroupMutation(group.id, text))
        }
      />
    )
  }
  const markups = selectedMarkups(document, markupIds)
  if (markups.length !== 1) return null
  const markup = markups[0]
  return <SubjectInput key={markup.id} document={document} markup={markup} run={run} />
}

/** A name typed in the header: Enter or blur commits a change, Escape restores. */
function HeaderNameInput({
  label,
  value,
  placeholder,
  disabled,
  apply,
  children,
}: {
  label: string
  value: string
  placeholder: string
  disabled: boolean
  apply: (text: string) => string | null
  children?: React.ReactNode
}) {
  const field = useCommittedText({
    value,
    apply,
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      <input
        aria-label={label}
        aria-invalid={!!field.error}
        title={field.error ?? label}
        placeholder={placeholder}
        disabled={disabled}
        className="h-7 w-full min-w-0 rounded bg-transparent px-1 text-xs font-semibold tracking-wide outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:hover:bg-transparent aria-invalid:ring-1 aria-invalid:ring-destructive"
        {...field.inputProps}
      />
      {children}
    </div>
  )
}

function SubjectInput({
  document,
  markup,
  run,
}: {
  document: PdfDocument
  markup: PdfMarkup
  run: PdfRunCommand
}) {
  const overridden =
    isMeasurementKind(markup.kind) &&
    measurementFieldStates(document, [markup])?.subject.overridden === 'all'
  return (
    <HeaderNameInput
      label="Subject"
      value={markup.subject}
      placeholder={defaultSubject(markup)}
      disabled={markup.locked}
      apply={(text) => {
        const mutate = subjectMutation(markup, text)
        return mutate ? run(mutate) : null
      }}
    >
      {overridden && (
        <IconButton
          size="icon-xs"
          variant="ghost"
          label="Reset subject to type"
          disabled={markup.locked}
          onClick={() => run(resetMeasurementsToTypeMutation([markup.id], ['subject']))}
        >
          <RotateCcw />
        </IconButton>
      )}
    </HeaderNameInput>
  )
}

/**
 * The header's buttons: for one group Edit group (when offered) and Ungroup, then the padlock.
 */
export function PdfMarkupHeaderActions({
  document,
  markupIds,
  run,
  onEditGroup,
}: PdfMarkupHeaderProps & { onEditGroup?: (groupId: string) => void }) {
  const group = selectedGroup(document, markupIds)
  const locked = selectedMarkups(document, markupIds).some((markup) => markup.locked)
  return (
    <>
      {group && onEditGroup && (
        <IconButton
          size="icon-xs"
          variant="ghost"
          label="Edit group"
          shortcut="EG"
          onClick={() => onEditGroup(group.id)}
        >
          <SquarePen />
        </IconButton>
      )}
      {group && (
        <IconButton
          size="icon-xs"
          variant="ghost"
          label="Ungroup"
          shortcut="UG"
          disabled={locked}
          onClick={() => run(ungroupMarkupsMutation(markupIds))}
        >
          <Ungroup />
        </IconButton>
      )}
      <PdfMarkupLockButton document={document} markupIds={markupIds} run={run} />
    </>
  )
}

/** The padlock of the header. */
export function PdfMarkupLockButton({ document, markupIds, run }: PdfMarkupHeaderProps) {
  const markups = selectedMarkups(document, markupIds)
  const locked = markups.some((markup) => markup.locked)
  return (
    <IconButton
      size="icon-xs"
      variant="ghost"
      label={locked ? 'Unlock' : 'Lock'}
      aria-pressed={locked}
      disabled={!markups.length}
      className="aria-pressed:bg-primary-200"
      onClick={() => run(lockToggleMutation(markups))}
    >
      {locked ? <Lock /> : <LockOpen />}
    </IconButton>
  )
}
