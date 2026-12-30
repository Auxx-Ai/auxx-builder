/**
 * The Label field: one field for the label of every labelled kind; since
 * dimension-labels-and-leaders.md DLB11 the shared `LabelField` (`src/ui/annotation-label/`, on
 * `BadgeTextField`) over the PDF app's badges and keys. The row's title stands above it (no label
 * column) with the override dot at its end (Reset to type, LB3); the field takes the whole row and
 * grows to several lines; `[`, Ctrl+Space or the + at its lower right open the picker of the badges
 * the kind offers, each with its sample value from the selection; the live result stands under it
 * (`= Wall 12′-6″ TYP`). A badge whose source is gone is drawn destructive and writes nothing.
 *
 * The saved text keeps the bracket syntax (`Wall [value] TYP`): the field maps it to badges and
 * back (`label-field-model.ts`). Enter adds a line; ⌘/Ctrl Enter or leaving the field commits a
 * real edit (an untouched value or an untouched Mixed writes nothing); Escape drops the edit. A
 * refusal shows under the field in `--destructive`.
 *
 * `PdfMarkupLabelRow` is the Inspector's row over selected markups: the state, the badges and the
 * commands of `label-preview.ts` and `commands/label.ts`.
 */
import { PdfLabelPositionRow } from './label-position-row'
import {
  combinedOverride,
  type PdfLabelLook,
  PdfLabelRow,
  pdfLabelBadges,
  pdfLabelKnownKey,
} from './label-row'
import type { PdfLabelFontPatch } from '../model/label-font'
import { useMemo, useRef } from 'react'
import { LabelField } from '../../ui/annotation-label/label-field'
import type { LabelFieldProps } from '../../ui/annotation-label/types'
import { useStableProps } from '../../ui/lib/stable-props'
import { resetMarkupsLabelMutation, setMarkupsLabelMutation } from '../commands/label'
import {
  labelLeaderState,
  labelRotationState,
  setLabelLeaderMutation,
  setLabelRotationMutation,
} from '../commands/label-position'
import {
  labelFieldResult,
  labelFieldState,
  resolveMarkupLabel,
  type PdfLabelFieldBadge,
  type PdfLabelFieldState,
} from '../measure/label-preview'
import { pageGridsVersion } from '../measure/page-grids'
import type { PdfDocument } from '../model/document'
import { labelLines, parseLabelText } from '../model/label-text'
import type { PdfMarkup, PdfMarkupKind } from '../model/markup'
import type { PdfMeasurementType } from '../model/measurement-type'
import { labelBadgeCatalogue } from '../measure/label'
import type { PdfRowOverride } from './fields'
import type { PdfRunCommand } from './run-command'

export { LABEL_FIELD_DESCRIPTION } from '../../ui/annotation-label/label-model'

export interface PdfLabelFieldProps extends Omit<LabelFieldProps, 'badges' | 'isKnownKey'> {
  /** The badges the picker offers, with their samples. */
  badges: readonly PdfLabelFieldBadge[]
  /** The override dot (LB3); absent: none (no source to follow). */
  override?: PdfRowOverride
}

/** The shared label field (`LabelField`) over the PDF app's badges and keys. */
export function PdfLabelField({ badges, ...props }: PdfLabelFieldProps) {
  return <LabelField {...props} badges={pdfLabelBadges(badges)} isKnownKey={pdfLabelKnownKey} />
}

/** The override dot of a label field over `fields` (null: none). */
export function labelOverride(
  fields: PdfLabelFieldState,
  run: PdfRunCommand,
): PdfRowOverride | undefined {
  if (!fields.own) return undefined
  return {
    active: fields.own.state === 'all',
    some: fields.own.state === 'some',
    label: 'Label',
    from: fields.own.from,
    disabled: fields.locked,
    onReset: () => void run(resetMarkupsLabelMutation(fields.ids)),
  }
}

/**
 * The Inspector's Label row over `markups` (every one of a labelled kind; else nothing): the pill
 * and its editor (`PdfLabelRow`), the text written over all of them as one undoable step, with the
 * label's `look` where the kind has one and one mark over the text and `lookOverride`; Reset label
 * position under it (LB20).
 */
export function PdfMarkupLabelRow({
  document,
  markups,
  run,
  look,
  lookOverride,
  onCommitLook,
}: {
  document: PdfDocument
  markups: readonly PdfMarkup[]
  run: PdfRunCommand
  look?: PdfLabelLook
  /** The mark of the look (a typed markup's own label font, a measurement's own text style). */
  lookOverride?: PdfRowOverride
  onCommitLook?(patch: PdfLabelFontPatch): string | null
}) {
  // The same markups from a new list (the Inspector's, each render) are the same state; a page's
  // grid rounds a dimension's value, and arrives when the page is read.
  const stable = useStableProps({ markups }).markups
  const fields = useMemo(
    () => labelFieldState(document, stable),
    [document, stable, pageGridsVersion()],
  )
  // The editor is the selection's: a new selection starts it again.
  const key = markups.map((markup) => markup.id).join('\n')
  const latest = useRef({ document, markups })
  latest.current = { document, markups }
  if (!fields) return null
  return (
    <PdfLabelRow
      key={key}
      text={{
        state: fields.text,
        badges: fields.badges,
        result: (text) =>
          labelFieldResult(latest.current.document, latest.current.markups, text, ' / '),
      }}
      {...(look ? { look } : {})}
      override={combinedOverride('Label', [labelOverride(fields, run), lookOverride])}
      disabled={fields.locked}
      onCommitText={(text) => run(setMarkupsLabelMutation(fields.ids, text))}
      onCommitLook={(patch) => onCommitLook?.(patch) ?? null}
      rotation={{
        state: labelRotationState(markups),
        onCommit: (degrees) => run(setLabelRotationMutation(fields.ids, degrees)),
      }}
      leader={{
        state: labelLeaderState(markups),
        onCommit: (leader) => run(setLabelLeaderMutation(fields.ids, leader)),
      }}
    >
      {/* Reset label position directly under the row (LB20). */}
      <PdfLabelPositionRow markups={markups} readOnly={fields.locked} run={run} />
    </PdfLabelRow>
  )
}

/**
 * The Label field of a type's page (the Measurement types dialog, the condition dialog and the
 * Markup types dialog; LB2, LB3): the badges of the kind (`labelBadgeCatalogue`), the result read
 * on `follower` (a markup following the type; without one the badges by name) and the override dot
 * over the kind's default when `onReset` is given.
 */
export function PdfTypeLabelField({
  document,
  kind,
  type,
  follower,
  value,
  own,
  disabled,
  look,
  lookOverride,
  onCommit,
  onCommitLook,
  onReset,
}: {
  document: PdfDocument
  kind: PdfMarkupKind
  type?: PdfMeasurementType
  follower?: PdfMarkup
  /** The label the type gives (its own, else the kind's default). */
  value: string
  /** The type sets its own label (the dot is marked). */
  own: boolean
  disabled?: boolean
  /** The followers' label look (the type's label font, a measurement type's text style). */
  look?: PdfLabelLook
  lookOverride?: PdfRowOverride
  onCommit(text: string): string | null
  onCommitLook?(patch: PdfLabelFontPatch): string | null
  /** Back to the kind's default (absent: no dot). */
  onReset?(): void
}) {
  const badges = labelBadgeCatalogue(document, kind, type ? { type } : {}).map((badge) => ({
    ...badge,
    sample: follower
      ? resolveMarkupLabel(document, follower, `[${badge.key}]`).lines.join(' ')
      : '',
  }))
  const names = new Map(badges.map((badge) => [badge.key, badge.name]))
  const result = (text: string) =>
    follower
      ? resolveMarkupLabel(document, follower, text).lines.join(' / ')
      : labelTextPlain(text, (key) => names.get(key))
  const textOverride: PdfRowOverride | undefined = onReset
    ? { active: own, label: 'Label', from: 'default', onReset }
    : undefined
  return (
    <PdfLabelRow
      key={value}
      text={{ state: { value, mixed: false }, badges, result }}
      {...(look ? { look } : {})}
      override={combinedOverride('Label', [textOverride, lookOverride])}
      disabled={disabled}
      onCommitText={onCommit}
      onCommitLook={(patch) => onCommitLook?.(patch) ?? null}
    />
  )
}

/** A label's text with each reference as its name in angle quotes (`Wall ‹Value› TYP`), line by line. */
export function labelTextPlain(text: string, nameOf: (key: string) => string | undefined): string {
  return labelLines(parseLabelText(text))
    .map((line) =>
      line
        .map((part) => (part.kind === 'text' ? part.text : `‹${nameOf(part.key) ?? part.key}›`))
        .join('')
        .trim(),
    )
    .filter(Boolean)
    .join(' / ')
}
