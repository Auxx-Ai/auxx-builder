/**
 * The one Label field of every labelled kind: lines, arrows, polylines, closed shapes,
 * measurements, takeoff objects and zones show the label as a pill (`PdfLabelPill`: a small "A" in
 * the label's color over its background, then the label as it reads); the pill is the button, and
 * the row's empty area beside a short pill opens it too. Its popover (`PdfLabelEditor`): the header
 * with the result, the label text (with its values), then one toolbar of the label's look
 * (`PdfLabelLook`: family, size, bold, italic, color, background; each part only where the kind has
 * it), the rotation and the leader.
 *
 * Since dimension-labels-and-leaders.md DLB11 these are the shared editor's
 * (`src/ui/annotation-label/`) in the PDF app's environment (`PDF_LABEL_ENVIRONMENT`: its color
 * popover with the pipette, its points input, and the `data-pdf-label-*` attributes), with no
 * visible change (DLB14). This file maps the PDF app's names onto the shared ones: badges' `name`
 * and group colors, and its saved leader `away` as the shared `line`.
 *
 * The Inspector's row (`PdfLabelRow`) carries one override mark over the text and the look; the
 * action bars' Label button (`label-bar-field.tsx`) shows the same in a bar field's box; a type's
 * page uses the row too (`PdfTypeLabelField`).
 */
import type { ReactNode } from 'react'
import type { LabelLeaderOverride } from '../../model/annotation-label'
import { LABEL_POPOVER_CLASS, LabelEditor, LabelRow } from '../../ui/annotation-label/label-editor'
import { LabelEnvironmentProvider } from '../../ui/annotation-label/label-environment'
import { LabelPill } from '../../ui/annotation-label/label-pill'
import type {
  LabelBadge,
  LabelEditorProps,
  LabelEnvironment,
  LabelLeaderChoice,
  LabelLeaderModel,
  LabelLookState,
  LabelTextModel,
} from '../../ui/annotation-label/types'
import type { FormulaTokenKind } from '../../ui/formula-field/formula-field-model'
import { LABEL_TYPE_LEADER, OWN_LABEL_LEADER_OPTIONS } from '../measure/label-options'
import type { PdfLabelFieldBadge } from '../measure/label-preview'
import type { PdfLabelFontPatch } from '../model/label-font'
import { type PdfLabelLeader, parseLabelKey } from '../model/label-text'
import { PdfColorPopover, type PdfRowOverride } from './fields'
import type { PdfFieldState } from './markup-fields'
import { PdfPointsInput } from './paper-length-field'

export { combinedOverride } from '../../ui/annotation-label/label-model'
export {
  keepForPicker,
  labelPopoverOpenFocus,
  useLabelDraft,
} from '../../ui/annotation-label/label-editor'

/** The PDF app's label environment: its color popover (pipette) and points input, `data-pdf-label-*`. */
export const PDF_LABEL_ENVIRONMENT: LabelEnvironment = {
  scope: 'pdf-label',
  ColorControl: PdfColorPopover,
  SizeControl: PdfPointsInput,
}

/** The `PopoverContent` class of every Label popover: the anchored card's surface (LB30). */
export const PDF_LABEL_POPOVER_CLASS = LABEL_POPOVER_CLASS

/** The label's look the toolbar edits; a part absent is not offered (a measurement's family). */
export interface PdfLabelLook extends LabelLookState {
  sizePt: PdfFieldState<number>
}

/** The label text where it can be written: its state, the values it offers and its result. */
export interface PdfLabelText {
  state: { value: string | undefined; mixed: boolean }
  badges: readonly PdfLabelFieldBadge[]
  result(text: string): string
}

/** A badge's color in the field: categories (zones, fields, measures), columns, else fields. */
const badgeKind = (badge: PdfLabelFieldBadge): FormulaTokenKind =>
  badge.group === 'Zones' || badge.group === 'Fields' || badge.group === 'Measures'
    ? 'category'
    : badge.key.startsWith('col:')
      ? 'column'
      : 'field'

const sharedBadges = new WeakMap<readonly PdfLabelFieldBadge[], readonly LabelBadge[]>()

/**
 * The PDF app's badges as the shared field's, one list per list given (so the field's memo holds),
 * each sample still read only when the picker reads it.
 */
export function pdfLabelBadges(badges: readonly PdfLabelFieldBadge[]): readonly LabelBadge[] {
  let shared = sharedBadges.get(badges)
  if (!shared) {
    shared = badges.map((badge) => ({
      key: badge.key,
      label: badge.name,
      group: badge.group,
      tokenKind: badgeKind(badge),
      get sample() {
        return badge.sample
      },
    }))
    sharedBadges.set(badges, shared)
  }
  return shared
}

/** Whether a key is one this build knows (LB14: an unknown key draws nothing). */
export const pdfLabelKnownKey = (key: string): boolean => parseLabelKey(key).kind !== 'unknown'

/** `text` as the shared editor's. */
export const pdfLabelText = (text: PdfLabelText): LabelTextModel => ({
  state: text.state,
  badges: pdfLabelBadges(text.badges),
  result: text.result,
  isKnownKey: pdfLabelKnownKey,
})

/** A label's own turn where it can be written (a markup's; not a type's or a tool's). */
export interface PdfLabelRotation {
  /** Degrees; undefined and not Mixed: Auto. */
  state: { value: number | undefined; mixed: boolean }
  /** Writes a turn; null is Auto. Answers the refusal or null. */
  onCommit(degrees: number | null): string | null
}

/** A label's own leader where it can be written (a markup's; not a type's or a tool's). */
export interface PdfLabelLeaderChoice {
  /** Undefined and not Mixed: the type's. */
  state: { value: PdfLabelLeader | undefined; mixed: boolean }
  /** Writes a leader; null follows the type. Answers the refusal or null. */
  onCommit(leader: PdfLabelLeader | null): string | null
}

/** The saved leader as the shared one: `away` is Line. */
export const pdfLeaderToShared = (leader: PdfLabelLeader): LabelLeaderOverride =>
  leader === 'away' ? 'line' : leader

/** The shared leader as saved: Line is `away`. */
export const sharedLeaderToPdf = (leader: LabelLeaderOverride): PdfLabelLeader =>
  leader === 'line' ? 'away' : leader

/** The menu's choices with the PDF app's names ("Line when moved away"), in its order. */
const PDF_LEADER_OFFERED: readonly LabelLeaderOverride[] = OWN_LABEL_LEADER_OPTIONS.flatMap(
  (option) => (option.value === LABEL_TYPE_LEADER ? [] : [pdfLeaderToShared(option.value)]),
)
const PDF_LEADER_LABELS: Partial<Record<LabelLeaderChoice, string>> = Object.fromEntries(
  OWN_LABEL_LEADER_OPTIONS.map((option) => [
    option.value === LABEL_TYPE_LEADER ? 'type' : pdfLeaderToShared(option.value),
    option.label,
  ]),
)

/** `leader` as the shared menu's. */
export function pdfLabelLeader(leader: PdfLabelLeaderChoice): LabelLeaderModel {
  const { value, mixed } = leader.state
  return {
    state: { value: value === undefined ? undefined : pdfLeaderToShared(value), mixed },
    onCommit: (next) => leader.onCommit(next === null ? null : sharedLeaderToPdf(next)),
    offered: PDF_LEADER_OFFERED,
    labels: PDF_LEADER_LABELS,
  }
}

/**
 * The PDF app's text and leader in props as the shared editor's. The leader only with a rotation:
 * the PDF app shows it at the end of the rotation row, never in a row of its own (DLB14).
 */
function sharedParts<
  P extends { text?: PdfLabelText; leader?: PdfLabelLeaderChoice; rotation?: PdfLabelRotation },
>({ text, leader, ...rest }: P) {
  return {
    ...rest,
    ...(text ? { text: pdfLabelText(text) } : {}),
    ...(leader && rest.rotation ? { leader: pdfLabelLeader(leader) } : {}),
  }
}

/**
 * The label as a pill: the swatch and the label as it reads; "Mixed" over differing labels; a
 * dashed "Add label…" without one; `placeholder` where the text is not shown (a drawing tool's bar).
 * In the action bar (`bar`) the bar field's box is around it: no pill, and the select's chevron.
 */
export function PdfLabelPill(props: {
  text?: PdfLabelText
  look?: PdfLabelLook
  placeholder?: string
  className?: string
  bar?: boolean
}) {
  return (
    <LabelEnvironmentProvider value={PDF_LABEL_ENVIRONMENT}>
      <LabelPill {...sharedParts(props)} />
    </LabelEnvironmentProvider>
  )
}

export interface PdfLabelEditorProps
  extends Omit<LabelEditorProps, 'text' | 'look' | 'rotation' | 'leader' | 'onCommitLook'> {
  /** The label text; absent where it can't be written here. */
  text?: PdfLabelText
  /** The label's look; absent where the kind has none (zones). */
  look?: PdfLabelLook
  /** The label's own turn; absent where there is none (a type's page, a drawing tool's bar). */
  rotation?: PdfLabelRotation
  /** The label's own leader; absent where there is none (a type's page, a drawing tool's bar). */
  leader?: PdfLabelLeaderChoice
  onCommitLook(patch: PdfLabelFontPatch): string | null
}

/** The popover's body: the head, the text, the look's toolbar, the rotation and leader. */
export function PdfLabelEditor(props: PdfLabelEditorProps) {
  return (
    <LabelEnvironmentProvider value={PDF_LABEL_ENVIRONMENT}>
      <LabelEditor {...sharedParts(props)} />
    </LabelEnvironmentProvider>
  )
}

export interface PdfLabelRowProps extends Omit<PdfLabelEditorProps, 'onClose'> {
  title?: string
  description?: string
  /** One mark over the text and the look (`combinedOverride`). */
  override?: PdfRowOverride
  /** Under the row (Reset label position). */
  children?: ReactNode
}

/** The Label row: the pill opens the editor; the row's empty area does too. */
export function PdfLabelRow({
  description = 'The text drawn with the markup, and its look. Click to edit.',
  ...props
}: PdfLabelRowProps) {
  return (
    <LabelEnvironmentProvider value={PDF_LABEL_ENVIRONMENT}>
      <LabelRow description={description} {...sharedParts(props)} />
    </LabelEnvironmentProvider>
  )
}
