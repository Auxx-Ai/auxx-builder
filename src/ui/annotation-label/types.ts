/**
 * Props of the label editor shared by Auxx PDF and Auxx Builder (contracts by `DLB-C`, components
 * by `DLB-U`). Design-free: each app supplies its badges, values, look and commands; nothing here
 * knows a design or a PDF document (`shared-annotation-label` in `.dependency-cruiser.cjs`).
 *
 * The pieces, taken from the PDF app's `src/pdf/inspector/label-row.tsx`, `label-field.tsx` and
 * `src/pdf/edit/label-popover.tsx`, which `DLB-U` rebuilds on them with no visible change (DLB14):
 *
 * - the pill (`LabelPillProps`; `PdfLabelPill`): the swatch and the label as it reads;
 * - the card head (`LabelCardHeadProps`; `PdfLabelCardHead`): "Label", Close, the live result;
 * - the text field (`LabelFieldProps`; `PdfLabelField`) on `BadgeTextField`;
 * - the toolbar (`LabelToolbarProps`; `PdfLabelToolbar`): family, size, bold, italic, color, background;
 * - the rotation row (`LabelRotationFieldProps`; `PdfLabelRotationField`), the PDF app's only;
 * - the leader menu (`LabelLeaderMenuProps`; `PdfLabelLeaderMenu`): As type, Line, Arc, Elbow, Never;
 * - the stale note (`LabelStaleNoteProps`): the message with Keep text and Add value (LB4, DLB7);
 * - the popover body (`LabelEditorProps`; `PdfLabelEditor`, `PdfLabelPopoverBody`) and the
 *   Inspector row (`LabelRowProps`; `PdfLabelRow`).
 *
 * Every commit answers the refusal to show (a sentence) or null.
 *
 * The components: `label-pill.tsx` (`LabelPill`, `LabelSwatch`), `label-field.tsx` (`LabelField`),
 * `label-toolbar.tsx` (`LabelToolbar`), `label-leader-menu.tsx` (`LabelLeaderMenu`,
 * `LabelLeaderRow`, `LabelLeaderIcon`), `label-editor.tsx` (`LabelCardHead`, `LabelStaleNote`,
 * `LabelRotationField`, `LabelEditor`, `LabelRow`, `useLabelDraft`, `keepForPicker`,
 * `labelPopoverOpenFocus`, `LABEL_POPOVER_CLASS`), `label-environment.tsx`
 * (`LabelEnvironmentProvider`); their pure parts in `label-model.ts` and `label-field-model.ts`.
 */
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import type {
  LabelFontFamily,
  LabelLeaderOverride,
  LabelLookPatch,
  LabelSizeChoice,
} from '../../model/annotation-label'
import type { FieldPanelRow } from '../field-panel'
import type { FormulaTokenKind } from '../formula-field/formula-field-model'

/** The leader menu's first choice: the type's leader (`LABEL_TYPE_LEADER` in `label-model.ts`). */
export type LabelLeaderTypeChoice = 'type'

/** One choice of the leader menu: As type, or a label's own leader. */
export type LabelLeaderChoice = LabelLeaderOverride | LabelLeaderTypeChoice

/** A field's value over the selection: undefined while `mixed` (`PdfFieldState`). */
export interface LabelFieldState<V> {
  value: V | undefined
  mixed: boolean
}

/** The override mark of a row (`PdfRowOverride`: `FieldPanelRow`'s `override`). */
export type LabelRowOverride = ComponentProps<typeof FieldPanelRow>['override']

/**
 * One badge the text field's picker offers (`PdfLabelFieldBadge`): its key as written in brackets,
 * its name, the picker group it is listed under (badges of one group stand together, in the order
 * given), and its sample value from the selection (may be a lazy getter: an app with many badges
 * resolves samples only when read).
 */
export interface LabelBadge {
  key: string
  label: string
  group: string
  readonly sample: string
  /** The badge's color in the field (the PDF app's field, category or column); absent: field. */
  tokenKind?: FormulaTokenKind
}

/** The label text where it can be written (`PdfLabelText`). */
export interface LabelTextModel {
  state: LabelFieldState<string>
  badges: readonly LabelBadge[]
  /** The live result of a text (its lines on one line). */
  result(text: string): string
  /** `LabelFieldProps.isKnownKey`. */
  isKnownKey?(key: string): boolean
}

/** The look the toolbar edits (`PdfLabelLook`); a part absent is not offered. */
export interface LabelLookState {
  family?: LabelFieldState<LabelFontFamily>
  /** Points; absent where the app keeps its text height elsewhere (the builder, DLB8). */
  sizePt?: LabelFieldState<number>
  /** The size menu's (named sizes and a typed one, `LabelSizeMenuControlProps`); absent: none. */
  size?: LabelSizeModel
  bold: LabelFieldState<boolean>
  italic: LabelFieldState<boolean>
  /** Null in the state: `colorNone`'s choice (follow the line). */
  color: LabelFieldState<string | null>
  /** The name of no color of its own ("Follow line"); absent: a color is always set. */
  colorNone?: string
  /** The color drawn while `color` is null (the line's). */
  noneColor?: string
  /** Null: no background. Absent: not offered. */
  background?: LabelFieldState<string | null>
}

/** One named size of the size menu: `value` in the app's unit, `label` as the menu lists it. */
export interface LabelSizeOption {
  key: string
  label: string
  value: number
}

/**
 * The size menu's state (`LabelLookState.size`): the size in force over the selection (Mixed
 * where it differs), the named size it is (undefined for a typed size or while Mixed), the named
 * sizes in menu order, and the size as the trigger writes it.
 */
export interface LabelSizeModel {
  state: LabelFieldState<number>
  preset: string | undefined
  options: readonly LabelSizeOption[]
  /** The size in force as the trigger reads it; absent while Mixed. */
  text?: string
  /** The range a typed size must fall in, in the app's unit. */
  min?: number
  max?: number
}

/** The pill (`PdfLabelPill`). */
export interface LabelPillProps {
  text?: LabelTextModel
  look?: LabelLookState
  /** Shown where the text is not (a drawing tool's bar). */
  placeholder?: string
  className?: string
  /** In an action bar's field box: no pill outline, and the select's chevron. */
  bar?: boolean
}

/** The popover's head (`PdfLabelCardHead`). */
export interface LabelCardHeadProps {
  /** The live result; null: no result line (no text). */
  resultText: string | null
  onClose(): void
}

/** The text field (`PdfLabelFieldProps`). */
export interface LabelFieldProps {
  state: LabelFieldState<string>
  badges: readonly LabelBadge[]
  result(text: string): string
  /** A real edit. */
  onCommit(text: string): string | null
  /** Escape: the edit is dropped. */
  onCancel?(): void
  /** Every edit, with the text as it now reads (null: none pending). */
  onDraft?(text: string | null): void
  override?: LabelRowOverride
  title?: string
  hideTitle?: boolean
  hideResult?: boolean
  disabled?: boolean
  autoFocus?: boolean
  /** With `autoFocus`: the whole text selected (⇧ L). */
  selectAll?: boolean
  /**
   * Whether a badge's key is one this build knows (else it is drawn destructive as unknown, and a
   * pasted one pastes as text); absent: every key. A known key not offered is "gone".
   */
  isKnownKey?(key: string): boolean
  /** Under the result. */
  children?: ReactNode
  className?: string
}

/** The toolbar (`PdfLabelToolbar`). */
export interface LabelToolbarProps {
  look: LabelLookState
  disabled?: boolean
  onCommit(patch: LabelLookPatch): string | null
}

/** A label's own rotation (`PdfLabelRotation`; the PDF app's only). */
export interface LabelRotationModel {
  /** Degrees; undefined and not Mixed: Auto. */
  state: LabelFieldState<number>
  /** Null is Auto. */
  onCommit(degrees: number | null): string | null
}

/**
 * A label's own leader (`PdfLabelLeaderChoice`, DLB5): undefined and not Mixed follows the type.
 * The PDF app maps its saved `away` to `line`.
 */
export interface LabelLeaderModel {
  state: LabelFieldState<LabelLeaderOverride>
  /** Null follows the type (As type). */
  onCommit(leader: LabelLeaderOverride | null): string | null
  /** The choices after As type, in order; absent: Line, Arc, Elbow, Never. */
  offered?: readonly LabelLeaderOverride[]
  /** The choices' names where the app words them its own way (the PDF app's "Line when moved away"). */
  labels?: Partial<Record<LabelLeaderChoice, string>>
  /**
   * The choices' gallery tiles by `galleryPicture` key where the app draws its own (the Builder's
   * dimension leaders); absent: the PDF label's `label-leader/*` (leader menu).
   */
  pictures?: Partial<Record<LabelLeaderOverride, string>>
}

/** The leader menu (`PdfLabelLeaderMenu`): an icon button opening As type and the shapes. */
export interface LabelLeaderMenuProps {
  leader: LabelLeaderModel
  disabled?: boolean
  onError(error: string | null): void
  className?: string
}

/** The rotation row (`PdfLabelRotationField`), ending in the leader menu where there is one. */
export interface LabelRotationFieldProps {
  rotation: LabelRotationModel
  leader?: LabelLeaderModel
  disabled?: boolean
}

/**
 * The stale guard's note (LB4, DLB7): `message` (the app's sentence, with the value written at)
 * and Keep text / Add value. `band`: the popover's warning band (`Notice`); `section`: the
 * Inspector's note with the two buttons under it.
 */
export interface LabelStaleNoteProps {
  message: string
  variant: 'band' | 'section'
  disabled?: boolean
  onKeepText(): void
  onAddValue(): void
}

/** The popover's body (`PdfLabelEditorProps`): head, stale note, text, toolbar, rotation or leader, footer. */
export interface LabelEditorProps {
  /** Absent where the text can't be written here. */
  text?: LabelTextModel
  /** Absent where the kind has no look (PDF zones). */
  look?: LabelLookState
  /** The PDF app's; the leader menu then ends its row. */
  rotation?: LabelRotationModel
  /** Without `rotation`, the leader menu stands in its own row (the builder). */
  leader?: LabelLeaderModel
  /** The stale guard's band, shown over the text. */
  stale?: Omit<LabelStaleNoteProps, 'variant'>
  disabled?: boolean
  /** Opens with the text selected (⇧ L). */
  selectAll?: boolean
  onCommitText(text: string): string | null
  onCommitLook(patch: LabelLookPatch): string | null
  onDraft?(text: string | null): void
  /** Escape in the text: the draft is dropped and the popover closes. */
  onCancel?(): void
  /** The head's Close: commits what is pending and closes. */
  onClose(): void
  /** Under everything: Value only, Reset to type. */
  footer?: ReactNode
  /** A refusal shown under the text (the host's own commits: Keep text, Value only, a write). */
  error?: string | null
  /**
   * ⌘/Ctrl Enter anywhere in the editor: the host commits what is pending and closes (the canvas
   * popover). Absent: ⌘/Ctrl Enter commits the text only (the field's own commit).
   */
  onSubmit?(): void
}

/** The color control of the toolbar (the PDF app's `PdfColorPopover` takes these props as they are). */
export interface LabelColorControlProps {
  label: string
  state: LabelFieldState<string | null>
  disabled?: boolean
  allowNone?: boolean
  noneLabel?: string
  noneFirst?: boolean
  triggerClassName: string
  /** The trigger's content, given the shown color (undefined while Mixed). */
  children: (value: string | null | undefined) => ReactNode
  onCommit(color: string | null): string | null
  onError(message: string | null): void
}

/** The size control of the toolbar, in points (the PDF app's `PdfPointsInput`). */
export interface LabelSizeControlProps {
  label: string
  state: LabelFieldState<number>
  min?: number
  max?: number
  disabled?: boolean
  className?: string
  onCommit(pt: number): string | null
}

/**
 * The size menu of the toolbar (`LabelLookState.size`; the builder's text height): the named
 * sizes and a typed one in the app's units. Each pick commits a `LabelSizeChoice`.
 */
export interface LabelSizeMenuControlProps {
  label: string
  size: LabelSizeModel
  disabled?: boolean
  className?: string
  onCommit(choice: LabelSizeChoice): string | null
  onError(message: string | null): void
}

/**
 * What an app supplies once around its label editors (`LabelEnvironmentProvider`): the prefix of
 * the parts' `data-*` attributes (`data-<scope>-pill`; the PDF app's `pdf-label`, the default
 * `label`), and its own color and size controls (a pipette, theme colors, its paper units).
 */
export interface LabelEnvironment {
  scope: string
  /** Absent: the shared `ColorPopover` without a pipette. */
  ColorControl?: ComponentType<LabelColorControlProps>
  /** Absent: no Size in the toolbar even where `sizePt` is given. */
  SizeControl?: ComponentType<LabelSizeControlProps>
  /** Absent: no size menu in the toolbar even where `size` is given. */
  SizeMenuControl?: ComponentType<LabelSizeMenuControlProps>
}

/** The Inspector's row (`PdfLabelRowProps`): the pill opens the editor in a popover. */
export interface LabelRowProps extends Omit<LabelEditorProps, 'onClose'> {
  title?: string
  description?: string
  /** One mark over the text and the look (`combinedOverride`). */
  override?: LabelRowOverride
  /** Under the row (Reset label position). */
  children?: ReactNode
}
