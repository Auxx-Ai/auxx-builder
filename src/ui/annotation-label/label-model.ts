/**
 * The shared label editor's pure parts: what the pill reads, the swatch's look, the leader menu's
 * choices and names, Bold's unavailable state, the text field's badge descriptions and one override
 * mark over several (the font family choices are `font-family-options.ts`'). No React here; the
 * components (`label-*.tsx`) draw these.
 */
import type { CSSProperties } from 'react'
import { LABEL_LEADER_OVERRIDES, type LabelLeaderOverride } from '../../model/annotation-label'
import { RICH_TEXT_LIMITS } from '../../model/rich-text'
import { fontBoldUnavailableReason } from '../../geometry/font-family-options'
import type { FormulaTokenKind } from '../formula-field/formula-field-model'
import type {
  LabelBadge,
  LabelFieldState,
  LabelLeaderChoice,
  LabelLeaderModel,
  LabelLeaderTypeChoice,
  LabelLookState,
  LabelRowOverride,
  LabelTextModel,
} from './types'

/** The leader menu's As type. */
export const LABEL_TYPE_LEADER: LabelLeaderTypeChoice = 'type'

/** The leader choices' names where the app gives none of its own. */
export const LABEL_LEADER_CHOICE_LABELS: Readonly<Record<LabelLeaderChoice, string>> = {
  type: 'As type',
  line: 'Line',
  arc: 'Arc',
  elbow: 'Elbow',
  never: 'Never',
}

/** The toolbar's largest size, as the PDF app's other font sizes. */
export const LABEL_MAX_SIZE_PT = RICH_TEXT_LIMITS.maxSizePt

/**
 * Why the toolbar's Bold is unavailable (FNTQ5): the look's family has no bold face; undefined
 * while it can be bold or the family is Mixed. The look's bold value is kept.
 */
export function labelBoldUnavailableReason(
  look: Pick<LabelLookState, 'family'>,
): string | undefined {
  const family = look.family
  if (!family || family.mixed) return undefined
  return fontBoldUnavailableReason(family.value) ?? undefined
}

/** The text field's explanation beside its title. */
export const LABEL_FIELD_DESCRIPTION =
  'Text and values: type text, and [ or + to insert a value. Enter adds a line.'

/** The result line under the text: `= …`, or "No label" where the text reads empty. */
export const labelResultLine = (result: string): string => (result ? `= ${result}` : 'No label')

/** What the pill shows: the dashed Add label…, or a reading (muted while Mixed). */
export type LabelPillReading = { kind: 'empty' } | { kind: 'text'; shown: string; mixed: boolean }

export function labelPillReading(
  text: LabelTextModel | undefined,
  placeholder: string,
  mixedText: string,
): LabelPillReading {
  if (!text) return { kind: 'text', shown: placeholder, mixed: false }
  if (text.state.mixed) return { kind: 'text', shown: mixedText, mixed: true }
  const shown = text.result(text.state.value ?? '')
  return shown ? { kind: 'text', shown, mixed: false } : { kind: 'empty' }
}

/** The swatch's "A": the label's color (the line's while following it) over its background. */
export function labelSwatchStyle(look: LabelLookState | undefined): CSSProperties {
  const color = look && !look.color.mixed ? (look.color.value ?? look.noneColor) : undefined
  const background =
    look?.background && !look.background.mixed ? (look.background.value ?? undefined) : undefined
  return {
    ...(color ? { color } : {}),
    ...(background ? { background } : {}),
    fontWeight: look?.bold.value ? 600 : 500,
    ...(look?.italic.value ? { fontStyle: 'italic' } : {}),
  }
}

/** The color the toolbar's color button underlines: the own color, else the line's. */
export function labelColorShown(look: LabelLookState): LabelFieldState<string | null> {
  return look.color.mixed
    ? look.color
    : { value: look.color.value ?? look.noneColor ?? null, mixed: false }
}

/** The leader tiles where the app gives none of its own: the PDF label's, a label box and its anchor. */
export const LABEL_LEADER_PICTURE_KEYS: Readonly<Record<LabelLeaderOverride, string>> = {
  line: 'label-leader/away',
  arc: 'label-leader/arc',
  elbow: 'label-leader/elbow',
  never: 'label-leader/never',
}

/**
 * The leader menu: its choices in order with their names and tiles (As type has none: a row under
 * them), the one checked, and what the button reads.
 */
export interface LabelLeaderMenuState {
  choices: readonly { value: LabelLeaderChoice; label: string; pictureKey?: string }[]
  /** The checked choice; null while Mixed. */
  checked: LabelLeaderChoice | null
  /** The shape the button draws: the own leader, a line while As type or Mixed. */
  icon: LabelLeaderOverride
  /** As type or Mixed: the button drawn muted. */
  muted: boolean
  tooltip: string
}

export function labelLeaderMenuState(
  leader: LabelLeaderModel,
  mixedText: string,
): LabelLeaderMenuState {
  const name = (value: LabelLeaderChoice) =>
    leader.labels?.[value] ?? LABEL_LEADER_CHOICE_LABELS[value]
  const picture = (value: LabelLeaderOverride) =>
    leader.pictures?.[value] ?? LABEL_LEADER_PICTURE_KEYS[value]
  const choices = [
    { value: LABEL_TYPE_LEADER, label: name(LABEL_TYPE_LEADER) },
    ...(leader.offered ?? LABEL_LEADER_OVERRIDES).map((value) => ({
      value,
      label: name(value),
      pictureKey: picture(value),
    })),
  ]
  const { value, mixed } = leader.state
  const checked = mixed ? null : (value ?? LABEL_TYPE_LEADER)
  return {
    choices,
    checked,
    icon: mixed ? 'line' : (value ?? 'line'),
    muted: mixed || value === undefined,
    tooltip: `Leader: ${checked === null ? mixedText : name(checked)}`,
  }
}

/**
 * What a pick in the leader menu commits: null for As type, the leader otherwise; undefined when
 * it changes nothing (the checked choice again).
 */
export function labelLeaderPick(
  leader: LabelLeaderModel,
  next: string,
): LabelLeaderOverride | null | undefined {
  const { value, mixed } = leader.state
  if (!mixed && next === (value ?? LABEL_TYPE_LEADER)) return undefined
  if (next === LABEL_TYPE_LEADER) return null
  return (LABEL_LEADER_OVERRIDES as readonly string[]).includes(next)
    ? (next as LabelLeaderOverride)
    : undefined
}

/** A badge in the text field: its name, color and sample, or why it draws nothing. */
export function labelBadgeLook(
  key: string,
  written: string,
  known: LabelBadge | undefined,
  isKnownKey: (key: string) => boolean,
): { name: string; kind?: FormulaTokenKind; title?: string; unknown?: string } {
  if (known)
    return {
      name: known.label,
      kind: known.tokenKind ?? 'field',
      title: known.sample || 'No value',
    }
  const name = written || key
  return {
    name,
    unknown: isKnownKey(key)
      ? `${name} is gone or not offered here: it draws nothing.`
      : `${name} is no value this build knows: it draws nothing.`,
  }
}

/** One mark over several (a label's text and look): own where any is, reset resets them all. */
export function combinedOverride(
  label: string,
  marks: readonly LabelRowOverride[],
): LabelRowOverride {
  const shown = marks.filter((mark): mark is NonNullable<LabelRowOverride> => !!mark)
  const [first] = shown
  if (!first) return undefined
  if (shown.length === 1) return { ...first, label }
  const own = shown.filter((mark) => mark.active || mark.some)
  return {
    ...first,
    label,
    active: shown.every((mark) => mark.active),
    some: own.length > 0,
    disabled: shown.some((mark) => mark.disabled),
    onReset: () => {
      for (const mark of own.length ? own : shown) mark.onReset()
    },
  }
}
