/**
 * Field descriptions of the Properties panel (multi-selection inspector, "Contracts"): each kind
 * declares its editable fields once, and the single-item inspector, the combined inspector for
 * several items and the action bars (insertion and selection, line-elements brief) all render
 * them. Pure types: no React rendering here.
 */
import type { ReactNode } from 'react'
import type { InspectorPreview } from '../../inspector-preview'
import type { ComponentType } from 'react'
import type { AnyDesign } from '../../../model/design-slot'
import type { FormulaKind } from '../../../model/formula'
import type { ActionCapability } from '../../actions/action-capability'
import type { SweepPlacementSection } from '../sweep-placement'
import type { ValueFieldContext } from '../value-row-model'

/**
 * The names the building design gives its fields: `kinds.ts` fills them in by declaration merging,
 * as `src/model/design-slot.ts` has the design itself, so this file names no design record. Where
 * nothing fills them (Auxx PDF on its own) they are plain strings and scalars.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by declaration merging in ../kinds.ts
export interface DesignFieldTypes {}

type DesignFieldType<K extends string, Open> =
  DesignFieldTypes extends Record<K, infer Filled> ? Filled : Open

export type InspectorKind = DesignFieldType<'inspectorKind', string>
type TypeCategory = DesignFieldType<'typeCategory', string>
type ProjectPropertyTarget = DesignFieldType<
  'projectPropertyTarget',
  { owner: string; property: string }
>
type ParameterScalar = number | boolean | string

/**
 * The props the inspector hands a field set's components (`SingleSection`, `FieldSetParts.Fields`):
 * `ItemInspectorProps` of `src/ui/inspector-registry.tsx`, merged into this interface there by
 * declaration merging, so that the field descriptions import nothing of the user interface.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by declaration merging in src/ui
export interface ItemInspectorProps {}

/** The props of a selection's components (`SelectionInspectorProps`, merged in `src/ui`). */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by declaration merging in src/ui
export interface SelectionInspectorProps {}

/** Returned by `InspectorField.read` when a record has no such field (e.g. a locked type value). */
export const absent: unique symbol = Symbol('absent')
export type Absent = typeof absent

/** One choice of a select, type, level or material control. */
export interface FieldOption<V> {
  value: V
  label: string
  /** Shown but not choosable (e.g. a level below the base). */
  disabled?: boolean
  /** Secondary text (tooltip or second line). */
  description?: string
  /** Drawn before the label in the list and on the trigger (a symbol's preview). */
  icon?: ReactNode
  /**
   * The option's DOM value (`data-option-value`), stable across renders; default its index. Give
   * it when a test or the old inspector addressed the option by value.
   */
  key?: string
  /** Short names the command line matches as well as the label (CL11: `ext` for Exterior face). */
  aliases?: readonly string[]
  /**
   * The option's tile picture where the control is a gallery (`gallery` on the select control):
   * `galleryPicture(key)` or a node drawn from data.
   */
  picture?: ReactNode
  /**
   * The tile picture by `galleryPicture` key, for field definitions that run headless and cannot
   * import pictures (gallery rollout); the control resolves it when `picture` is absent.
   */
  pictureKey?: string
  /**
   * Picker lists (`picker` on the select control; MEP pickers): the heading the option is listed
   * under, a short muted text at the row's end ("3″", "SAN") and a badge ("Preferred", "Auto"). A
   * `disabled` option's `description` is its reason, shown on the row.
   */
  group?: string
  detail?: string
  badge?: string
}

/**
 * A switch row inside a gallery picker popover: placed between the tile grid and the description
 * block. Plain-TS store callbacks keep selection bars and the Inspector in sync without adding
 * state to React shells.
 */
export interface FieldPopoverToggle {
  label: string
  /** When provided, the switch row is shown only when this returns true (e.g. placed records). */
  visible?: (doc: AnyDesign, records: readonly unknown[]) => boolean
  read: () => boolean
  write: (next: boolean) => void
  subscribe: (listener: () => void) => () => void
}

/** How a select's gallery shows, in the inspector and the action bar. */
export interface FieldGallery {
  /** Tiles per row; default the picker's (3). */
  columns?: number
  /** A tile's width in rem; default the picker's. */
  tileWidthRem?: number
  /** The highlighted option's `description` under the tiles, with its label as title (GP3, WLG5). */
  details?: boolean
  /** With `details`: the description area one height, room for this many lines of text (WLG9). */
  fixedDetailsLines?: number
  /** The chosen option's `icon` before its name on the closed field (WLG6). */
  triggerIcons?: boolean
  /** A wider trigger in the action bar (about 200 px: a glyph and a long name, WLG6). */
  wide?: boolean
  /** Optional switch row between the tile grid and the description block. */
  popoverToggle?: FieldPopoverToggle
}

/**
 * How a field is edited. Value types by kind: `length` millimeters, `angle` radians, `number` a
 * plain number, `select` any value with choices from `InspectorField.options`, `type` a type id,
 * `level` a level id, `boolean` a boolean, `material` a material id, `color` a CSS color string.
 * Select, type, level and material controls take their choices from `options` when the field has
 * it; `type` and `level` fall back to the category's design types and the design's levels.
 * `value` is a family `Value` or `Toggle` as saved (a literal, a formula, or a reference with an
 * offset; lengths in millimeters, angles in degrees as formulas have them): the field reads a
 * `StoredValue` and its `write` takes a `ValueRowWrite` (`value-row-model.ts`).
 */
export type FieldControl<V = unknown> =
  | {
      kind: 'length'
      /** Checked on input before `write` (inline message); `write` still validates. */
      validate?: (mm: number) => string | null
    }
  | {
      kind: 'angle'
      validate?: (rad: number) => string | null
      /** A ghost button at the row's end turning the value by 90° (its accessible name). */
      quarterTurn?: string
    }
  | {
      kind: 'number'
      integer?: boolean
      min?: number
      max?: number
      step?: number
      /** Unit text after the value ("pt", "%"). */
      suffix?: string
      /**
       * `'paper-mm'`: the value is a paper length in mm, edited in the design's paper units by the
       * length field in paper mode; `min` and `max` stay paper mm.
       */
      precision?: 'paper-mm'
      validate?: (value: number) => string | null
    }
  | {
      kind: 'select'
      /** Label of a value missing from the options; default `String(value)`. */
      format?: (value: V) => string
      /**
       * In the action bar, radio tabs of the options' icons (each label in its tooltip and as its
       * accessible name) instead of a list or gallery: beam, railing, stair and text alignments. The
       * inspector keeps its list or gallery.
       */
      display?: 'tabs'
      /**
       * A gallery of picture tiles instead of a list, in the inspector and the action bar; the
       * options give `picture`. Only for short, fixed lists (GP2, GP8).
       */
      gallery?: FieldGallery
      /**
       * A Member end profile, as `endProfileValue` has it: drawn as the End profile picker, whose
       * closed row lists no options. `options` stays for agents and typed entry.
       */
      endProfile?: true
      /**
       * A searchable picker instead of a plain list (MEP pickers), in the inspector and the action
       * bar: the options' `icon`, `group` headings, `detail`, `badge`, disabled options with their
       * reason; `search` the search box's placeholder, `context` a line above the list, `chip` a
       * state badge in the trigger ("Auto", "Chosen by you").
       */
      picker?: {
        search?: string
        context?: (doc: AnyDesign, records: readonly unknown[]) => string | undefined
        chip?: (doc: AnyDesign, records: readonly unknown[]) => string | undefined
        /** A wide trigger in the action bar (long names: a fitting's, about 300 px). */
        wide?: boolean
        /** A narrow trigger in the action bar (short values: a pipe size, "3″", about 72 px). */
        narrow?: boolean
      }
    }
  | {
      kind: 'type'
      category: TypeCategory
      /** Edit type below the list (default on), as `TypeSelect`'s `edit`. */
      edit?: boolean
      /**
       * Shown when the value is empty, and the list's first choice, which empties it again
       * (`TypeSelect`'s `noneLabel`), e.g. "None", "Same as host".
       */
      noneLabel?: string
      /**
       * The field's label stands beside the picker, for an item with several types (a dormer's
       * roof, walls and window). Absent: the picker spans the row, as an item's one type does.
       */
      labelShown?: true
    }
  | {
      kind: 'level'
      /** Adds a "None" choice whose value is null. */
      allowNone?: boolean
    }
  | {
      kind: 'boolean'
      /** Shown as a switch (`role="switch"`, the old inspectors' toggles) instead of a checkbox. */
      switch?: true
    }
  | {
      /**
       * A number as a slider beside its typed value (`NumberSlider`): a placed family's handle in
       * Properties. One edit on release; `unit` follows the number.
       */
      kind: 'slider'
      min: number
      max: number
      step: number
      unit?: string
      integer?: boolean
    }
  | {
      kind: 'material'
      /** What the By Category choice is called where it does not mean the category's material. */
      byCategoryLabel?: string
    }
  | { kind: 'color' }
  | {
      /** Free text, committed on Enter or blur; Escape restores. Value: a string. */
      kind: 'text'
      numericKind?: 'length' | 'angle' | 'number' | 'integer' | 'slope' | 'scale'
      placeholder?: string
      inputMode?: 'decimal'
      maxLength?: number
      validate?: (text: string) => string | null
    }
  | {
      /**
       * A value that can be a literal, a parameter name or a formula (`ValueRow`): the override
       * dot names what drives it and resets it to a plain value, and a bind menu lists the
       * parameters of `valueKind`. What the row needs beside the stored value comes from the
       * field's `valueContext`. Records whose stored values differ show Mixed; the dot then
       * follows how many are driven, and resets them through the field's `reset`. Without a
       * `reset` the dot of one value writes the value now as a literal.
       */
      kind: 'value'
      /** What the value is: literals are typed as it, and the bind menu lists parameters of it. */
      valueKind: FormulaKind
      /** Checks a typed literal before `write`. */
      validate?: (value: number | boolean) => string | null
    }

export type FieldControlKind = FieldControl['kind']

/**
 * Names what a field's reset returns to for the edited records. Declared as a method so a field of
 * one kind stays usable where a field of any record is expected, as the other members are.
 */
export type InheritsFrom<R> = {
  name(doc: AnyDesign, records: readonly R[]): string
}['name']

/** A collapsible group of related rows inside one Inspector section. */
export interface FieldGroup {
  id: string
  label: string
  defaultCollapsed?: boolean
}

/** One editable property of a kind, usable for one or many records. */
export interface InspectorField<R, V> {
  /** Stable; equal keys across kinds mean the same property (see Mixed kinds). */
  key: string
  /** Explicit saved-property adapter reference; values use the adapter's semantic units. */
  projectProperty?: {
    key: string
    target?(document: AnyDesign, id: string): ProjectPropertyTarget | undefined
    toPropertyValue?(
      document: AnyDesign,
      value: V,
      ids?: readonly string[],
    ): ParameterScalar | undefined
  }
  label: string
  /** Short names the command line matches as well as the label (CL11: `loc` for Location line). */
  aliases?: readonly string[]
  /**
   * The section the row is drawn in: a slot's title (`SLOT` of `../slots.ts`) or one of the kind's
   * own section titles, which never copies a slot's title.
   */
  section: string
  /**
   * The type picker drawn as the one-line type row under the Inspector's header instead of a row of
   * its section. At most one per field set.
   */
  typeRow?: true
  /** length | angle | number | select | type | level | boolean | material | color | text | value */
  control: FieldControl<V>
  /** Value on one record; `absent` when this record has no such field (e.g. a locked type value). */
  read(doc: AnyDesign, record: R): V | typeof absent
  /** Choices for select/type/level controls, valid for every record in `records`. */
  options?(doc: AnyDesign, records: readonly R[]): readonly FieldOption<V>[]
  /**
   * For a `value` control: the parameters the value can follow, the references it can lie on, the
   * value now, and why it is held, for `records`. Without it the row has no parameters to offer.
   */
  valueContext?(doc: AnyDesign, records: readonly R[]): ValueFieldContext
  /** Writes `value` to every record, in place on the candidate document. Throws to refuse. */
  write(doc: AnyDesign, ids: readonly string[], value: V): void
  /**
   * The write (and reset) needs awaited preparation before it is accepted (a placed family with
   * relationships is solved first, as its grips are): the inspector runs it through its
   * `editAsync` (one undo step), not the synchronous `edit`.
   */
  prepared?: true
  /** Optional reset to the type's or default value ("Use type value"). */
  reset?(doc: AnyDesign, ids: readonly string[]): void
  /** The reset stays available while `disabledReason` disables the field. */
  resetWhileDisabled?: true
  /**
   * What `reset` returns the value to, named in the override dot ("Uses the default", "Reset
   * Units to default"); default "type". A function names it for the edited records (an
   * annotation's type by name: "Standard type"; a format's layer: "design units"); read it
   * through `inheritsFromOf`.
   */
  inheritsFrom?: string | InheritsFrom<R>
  /** The type or default value a reset would give, for the "overridden" marker. */
  inherited?(doc: AnyDesign, record: R): V | undefined
  /**
   * Whether this record carries its own value (an instance override). Default: `inherited` is
   * defined and differs from `read`. Supply it when an override may equal the inherited value.
   * A `value` control's default: the stored value is a formula or a reference (`isDriven`).
   */
  overridden?(doc: AnyDesign, record: R): boolean
  /**
   * Equality of two values for the Mixed test, for object values (e.g. a beam elevation). Default:
   * `===`, and lengths (`control.kind === 'length'`) within `NUMERIC_TOLERANCE_MM`; a `value`
   * control compares stored values (`sameStoredValue`).
   */
  equals?(a: V, b: V): boolean
  /**
   * The label shown in the action bar when it differs (`''`: none, as the wall type's select, or the
   * Base offset after the Base level); the accessible name stays `ariaLabel` or `label`.
   */
  barLabel?: string
  /** Fields that make no sense applied to several items at once (position, endpoints, name). */
  single?: true
  /** Read-only output (beam length, column profile). */
  readOnly?: true
  /**
   * An option a group instance keeps as its own on a member record (it writes the record's
   * `features`): editable on a member outside group edit mode, where every other field follows
   * the group (`memberOwnField`). Type and material controls are own by their control kind.
   */
  own?: true
  /**
   * For a material control whose `key` is not the saved override key: the `materials.<slot>` key
   * the field writes on this record, by which a group instance holds it as an own value
   * (`memberFieldOwn`). Default: `key`.
   */
  ownKey?(doc: AnyDesign, record: R): string | undefined
  /**
   * Why the field cannot be edited for this record set, or undefined: the control is disabled and
   * the reason is its help text (an underlay's Scale while its paper width is unknown). A reason of
   * the caller (a lock, a group member) is shown before it.
   */
  disabledReason?(doc: AnyDesign, records: readonly R[]): string | undefined
  /** Hidden for this record set (e.g. Reference level when no beam uses a level reference). */
  visible?(doc: AnyDesign, records: readonly R[]): boolean
  /**
   * Why `visible` hides the field for this record set, as the refusal agents get when they write
   * it anyway (a Structural usage on an object that is not Structural framing); without it they
   * get the list of editable fields.
   */
  hiddenReason?(doc: AnyDesign, records: readonly R[]): string | undefined
  /** Also shown in the action bar (insertion and selection), in field order. */
  bar?: true
  /**
   * For agents only (`get_properties`, `set_properties`): not drawn as a row of the Properties
   * panel, whose own section shows the value (a junction's layer joins). `control` names the value
   * for agents; `write` takes it as the agent gave it and checks it.
   */
  agentOnly?: { control: string }
  /**
   * Drawn by its section's own component, not as a row of the field panel (the wall's Top joint,
   * Base joint and corner fields, drawn by the wall ends editor through `FieldRow`). Unlike
   * `agentOnly`, agents see it as its ordinary control, values checked against its choices.
   */
  rowless?: true
  /**
   * The control's accessible name when it differs from the visible `label` (e.g. "Dimension
   * units" under the title "Units"); default `label`.
   */
  ariaLabel?: string
  /** Help text of the row (the panel's description tooltip), e.g. what a lift option adds. */
  description?(doc: AnyDesign, records: readonly R[]): string | undefined
  /**
   * The sub-heading of a run of rows inside the section's field panel (the wall's Joins and ends
   * section names Top and base, Start and End): drawn before the first shown row of consecutive
   * fields with the same heading. Inspector only.
   */
  heading?: string
  /**
   * Optional collapsible disclosure group inside the section's field panel (read-only type
   * parameters collapsed at the bottom of Parameters). Ungrouped fields come first; grouped fields
   * follow in first-appearance order of their group id.
   */
  fieldGroup?: FieldGroup
  /**
   * Short muted text drawn under the row (the floors under an attached base, under Base); undefined
   * draws nothing. Inspector only: agents read the values from the fields that hold them.
   */
  note?(doc: AnyDesign, records: readonly R[]): string | undefined
  /** Hover text of a read-only value (e.g. the wall thickness shows its layer sum). */
  title?(doc: AnyDesign, records: readonly R[]): string | undefined
  /**
   * For a generated field about one record (a row of one of its relations, read `absent` on every
   * other record): shown in Common for a selection of several kinds when any kind has it, with
   * this label (it names the record) and section. Without it an extra field is in Common only when
   * every kind has its key.
   */
  common?: { label: string; section: string }
}

/**
 * A section shown only for one selected item (`ids.length === 1`): wall endpoints, object center,
 * the 3D object Children list, Edit boundary, level actions, … Rendered with the single item's
 * inspector props.
 */
export interface SingleSection {
  /** Hidden before the containing section is created. */
  visible?(doc: AnyDesign, records: readonly unknown[]): boolean
  /** Stable React key. */
  key: string
  /**
   * The field section it joins (rendered after that section's fields; a section with no fields is
   * created for it). Absent: rendered after every field section.
   */
  section?: string
  /**
   * `start`: before the section's fields (or before every section when `section` is absent).
   * `header` (only with a `section`): in that section's header, where its small action goes
   * (`FieldSetAction.short`), for an action that is no document edit and so needs the inspector
   * props (a group's Edit); the component draws the slot's button (ghost, size `xs`).
   */
  placement?: 'start' | 'end' | 'header'
  /**
   * Rendered outside the read-only fieldset (only with no `section`: before every section with
   * placement `start`, else after them), for what stays usable on a locked item (the viewport's
   * View and Open view, a gridline's per-view ends and bubbles); the component disables its own
   * edits.
   */
  alwaysEnabled?: true
  /**
   * Holds only values a group instance keeps as its own on a member record (material overrides,
   * options): stays editable on a member outside group edit mode (`InspectorField.own`).
   */
  own?: true
  /** Start the containing section collapsed for this record set (for example an empty list). */
  initiallyClosed?(doc: AnyDesign, records: readonly unknown[]): boolean
  /**
   * Opens the containing section while true, as `SelectionSection.reveal`: what the user left it as
   * stays saved, and is back when this turns false.
   */
  reveal?(doc: AnyDesign, records: readonly unknown[]): boolean
  /** Render this section's content as a list instead of inside the inspector FieldPanel. */
  withoutFieldPanel?: true
  Component: ComponentType<ItemInspectorProps>
}

/**
 * A section shown for any number of selected items of the kind (the Constrained and EQ rows of
 * the selected dimensions): rendered with the selection's inspector props and the edited ids.
 */
export interface SelectionSection<R> {
  /** Stable React key. */
  key: string
  /** The field section it joins, after that section's fields; absent: after every field section. */
  section?: string
  /**
   * Header actions, or list content below the field panel, or (`start`) inside the panel before the
   * section's rows (the object's Host row, RFH10); default: inside the panel after the rows.
   */
  placement?: 'header' | 'afterPanel' | 'start'
  /**
   * Inside the panel, right after the row of this field key instead of after every field; where
   * that row is not shown, after the fields as without it.
   */
  afterField?: string
  /** Explicitly include this surface in Common, under this section title. */
  commonSection?: string
  /**
   * Opens the containing section while true (Relations while the Attach to gridline fields are
   * shown), as `Section.reveal`; closing it again is left to the user.
   */
  reveal?(props: SelectionInspectorProps): boolean
  /** Hidden for this record set; a section with nothing else in it is then not shown. */
  visible?(doc: AnyDesign, records: readonly R[]): boolean
  /**
   * The section reads `disabled` itself (a list whose rows stay browsable): rendered without the
   * `<fieldset>` that otherwise disables its fields, and so without the app fieldset's frame.
   */
  ownsDisabled?: true
  Component: ComponentType<SelectionSectionProps>
}

/** Props of a `SelectionSection`. */
export type SelectionSectionProps = SelectionInspectorProps & {
  /** The edited ids (the selection, or MS5's scope). */
  ids: readonly string[]
  /** Read-only: a locked record, read-only mode, exporting or a gesture in progress. */
  disabled: boolean
}

/** Every editable field of one kind. */
export interface FieldSet<R> {
  kind: InspectorKind
  /** "Beam" / "3 Beams"; `records` where the name depends on what is selected. */
  label(count: number, records?: readonly R[]): string
  /** The records of `ids` that still exist, in `ids` order (stale ids are left out). */
  records(doc: AnyDesign, ids: readonly string[]): R[]
  fields: readonly InspectorField<R, unknown>[]
  /** Components rendered only when `ids.length === 1` (single-item extras). */
  singleSections?: readonly SingleSection[]
  /** Components rendered for one or several selected items, in or after the field sections. */
  selectionSections?: readonly SelectionSection<R>[]
  /** Section titles closed when the inspector first shows them (a lift's Placement, Dimensions). */
  closedSections?: readonly string[]
  /**
   * Values read from something built apart from the design (a toposolid's surfaces, built in a
   * worker): the inspector reads its fields again whenever `version` moves, which `subscribe`'s
   * listeners hear of.
   */
  refreshOn?: { subscribe(listener: () => void): () => void; version(): number }
  /**
   * The order of the kind's own sections by title, inside the `own` slot; slots are ordered by the
   * frame (`orderBySlot`, `../slots.ts`) and listing them here has no effect. Own sections not
   * listed follow in first-appearance order.
   */
  sectionOrder?: readonly string[]
  /**
   * @deprecated Superseded by the slots: every kind has the slot layout. Ignored; removed once no
   * field set sets it.
   */
  groupedLayout?: true
  /**
   * `false`: the set has no Identity Data slot, for a set whose Inspector is no element's (a
   * view-like or session set with no identity rows at all). Absent: the layout always holds an
   * Identity Data section, where the frame draws Workset, Design option and the phase rows
   * (`IdentityFrameRows`) after the kind's identity rows.
   */
  identityData?: false
  /**
   * An unsaved record with the defaults of a new one on `levelId` (default type, default base,
   * top or elevation): what the insertion bar's fields read before the user changes anything.
   */
  draft?(doc: AnyDesign, levelId: string): R
  /**
   * Fields that depend on the records (symbol parameters of one shared definition, 3D object
   * family parameters): appended after `fields` by the layout, merged and written like them.
   */
  extraFields?(doc: AnyDesign, records: readonly R[]): readonly InspectorField<R, unknown>[]
  /** Buttons acting on the edited ids (e.g. an annotation's Reset to type), after the fields. */
  actions?: readonly FieldSetAction<R>[]
  /**
   * Writes several field values (field key → the field's own value) in one command where one field
   * after the other would be refused or end elsewhere (a level's elevation and ceiling height: one
   * `updateLevel` patch). Returns the keys it wrote; the caller writes the rest field by field.
   * Agents' `set_properties` uses it; the panel edits one field at a time.
   */
  writeTogether?(
    doc: AnyDesign,
    ids: readonly string[],
    values: ReadonlyMap<string, unknown>,
  ): readonly string[]
  /**
   * A kind that keeps its own panel layout (text notes) renders its fields itself, from the same
   * field descriptions; `CombinedInspector` then hands the whole panel to it.
   */
  Panel?: ComponentType<FieldSetPanelProps>
  /**
   * The parts of one record, listed in its inspector (`PartsSection`): a wall's openings, a roof's
   * edges. A row selects its part through the ordinary selection (`onSelectPart`).
   */
  parts?: FieldSetParts<R>
  /**
   * The record this one is a part of (an opening's wall), or null: named in the breadcrumb over
   * its inspector, which selects it.
   */
  owner?(doc: AnyDesign, record: R): string | null
  /**
   * How the action bar joins some of the `bar` fields into one control: a level + offset field
   * (LO1) or the extent chip of walls and columns (LO2). Fields named here stay ordinary fields
   * everywhere else (the Inspector, the command line, agents); the bar draws a group where its
   * first field would be. Absent: every bar field on its own.
   */
  barGroups?: readonly BarGroup<R>[]
}

/**
 * The picker segment of a level + offset field: the levels of the `level` field and, with `kind`,
 * the other choices of a kind select (Ceiling, Floors or roofs, Unconnected…) in one searchable
 * list. Choosing a level writes `levelKind` to the kind field first when it differs, then the
 * level, in one edit.
 */
export interface BarLevelPicker {
  /** The key of the level field whose options are the picker's levels. */
  level?: string
  /** The key of a select field of kinds whose choices join the list. */
  kind?: string
  /** The kind value the levels stand for ("Up to level"); required with both `level` and `kind`. */
  levelKind?: string
  /** The levels' heading; default "Levels". */
  levelHeading?: string
  /** Headings of the kind choices; a choice under none goes under "Other". */
  kindGroups?: readonly { heading: string; values: readonly string[] }[]
}

/** One end of a group: a picker and the length fields shown as its offset segment. */
export interface BarLevelOffsetRow {
  /** Stable; also the key of the bar's actions under the picker (`base`, `top`). */
  key: string
  /** The visible label ("Level", "Base", "Top"). */
  label: string
  picker: BarLevelPicker
  /** Keys of length fields: those that apply are shown after the picker (offset or height). */
  offsets: readonly string[]
}

/** The resolved bottom and top of one record, with the levels around it, for the section. */
export interface BarExtentSection {
  bottomMm: number
  topMm: number
  levels: readonly { id: string; name: string; elevationMm: number }[]
}

export type BarGroup<R> =
  | ({ kind: 'level-offset' } & BarLevelOffsetRow)
  | {
      /** The summary chip with a popover editor (LO2): walls and columns. */
      kind: 'extent'
      key: string
      /** The chip's accessible name ("Wall extent"). */
      label: string
      top: BarLevelOffsetRow
      base: BarLevelOffsetRow
      /** One record's bottom and top and the levels, for the section; null: none shown. */
      section?(doc: AnyDesign, records: readonly R[]): BarExtentSection | null
    }
  | {
      /**
       * Length fields as one bordered control, each segment with its word (a sweep's "Offset: Out |
       * Up"); at the place of the first of them shown.
       */
      kind: 'lengths'
      key: string
      /** The visible label. */
      label: string
      parts: readonly { key: string; word: string }[]
    }
  | {
      /**
       * The sweep placement picker (`SweepPlacementPicker`) over a slab edge's two flip fields, or
       * a wall sweep's or reveal's side and flip fields; the Inspector keeps their rows.
       */
      kind: 'sweep-placement'
      key: string
      /** The picker's accessible name. */
      label: string
      /** Keys of the fields a choice writes; `flipH` or `side`, as the section has. */
      fields: { flipH?: string; side?: string; flipV: string }
      /** The key of the angle field shown under the tiles. */
      angle?: string
      /** What the pictures draw, from the records. */
      picture(
        doc: AnyDesign,
        records: readonly R[],
      ): { section: SweepPlacementSection; typeId: string; vertical?: boolean }
    }
  | {
      /**
       * The joint chip of walls: the joint type at each end and the layers' ends in a popover. Its
       * fields are not bar fields (they are the Inspector's rows); the chip stands after the group
       * `after` (else after the bar's fields).
       */
      kind: 'joints'
      key: string
      /** The chip's accessible name ("Wall joints"). */
      label: string
      /** Keys of the joint type fields of the top and the base. */
      top: string
      base: string
      /** The key of the group the chip follows. */
      after?: string
      /** Whether the chip shows for these records (absent: always). */
      available?(doc: AnyDesign, records: readonly R[]): boolean
    }

/** One row of a record's parts list. */
export interface PartRow {
  /** Optional role-tagged feedback; defaults to outlining this row's selection target. */
  preview?: InspectorPreview
  /** What a click selects: a record id, or `<ownerId>#segment:<partId>` for a part that is no record. */
  selectionId: string
  /** Identifies the row where several select the same item (a sweep's edges of one host). Absent: `selectionId`. */
  key?: string
  name: string
  icon?: ReactNode
  /** Muted values after the name ("6/12 · 300 mm overhang"). */
  secondary?: string
}

/** One quick-select chip in a `PartsSection` header (e.g. All / Eaves / Gables on a roof, RBM7). */
export interface PartQuickSelect {
  label: string
  ids: readonly string[]
}

/** Props of a multi-part inspector (`FieldSetParts.MultiFields`). */
export type MultiPartInspectorProps = SelectionInspectorProps & {
  ownerId: string
  ids: readonly string[]
}

export interface FieldSetParts<R> {
  /** The section's title: "Edges", "Openings". */
  title: string
  rows(doc: AnyDesign, record: R): PartRow[]
  /** Optional quick-select buttons rendered in the section header (e.g. All / Eaves / Gables). */
  quickSelect?(doc: AnyDesign, record: R): readonly PartQuickSelect[]
  /**
   * For parts that are no records of their own: the part `selectionId` names (its name for the
   * breadcrumb), or null when the id is none of this kind's parts.
   */
  resolve?(doc: AnyDesign, selectionId: string): { ownerId: string; name: string } | null
  /**
   * For multiple selected parts of one owner (RBM7): the breadcrumb label and optional footer
   * note for `selectionIds` when all belong to the same owner, or null.
   */
  resolveGroup?(
    doc: AnyDesign,
    selectionIds: readonly string[],
  ): { ownerId: string; name: string; footer?: string } | null
  /** The fields of such a part, shown under the breadcrumb (`id` is its selection id). */
  Fields?: ComponentType<ItemInspectorProps>
  /** The fields of several selected parts of one owner, shown under the breadcrumb. */
  MultiFields?: ComponentType<MultiPartInspectorProps>
}

/** A button of a field set (`FieldSet.actions`), run as one edit over the edited ids. */
/**
 * The picture of a field set action's row (`FieldSetAction.icon`): a name, since the field
 * descriptions run headless too; the user interface draws it (`combined-inspector.tsx`).
 */
export type FieldSetActionIcon = 'flip-hand' | 'flip-facing' | 'swap' | 'confirm' | 'add' | 'reset'

export interface FieldSetAction<R> {
  key: string
  label: string
  /** The small icon of its action row (in-panel actions); absent: none. */
  icon?: FieldSetActionIcon
  /**
   * The text of the small button in the section's header ("Reset"), `label` staying its accessible
   * name: an action of a `section` is drawn there, as the resets of a view's sections. Absent: an
   * action row (`FieldPanelActionRow`) after the section's rows.
   */
  short?: string
  /** The field section it is shown in; absent: after every section. */
  section?: string
  /**
   * `outline`: drawn as the outlined buttons of a kind's own sections (a schedule block's Split
   * beside its Continue on sheet); absent: the plain text button.
   */
  variant?: 'outline'
  /**
   * The kind's Reset to type (the annotations'): the Inspector header's Reset to type runs it
   * (`headerResetToType`), also for Common over several kinds, so the panel draws no button for it.
   */
  typeRow?: true
  /** Disabled when false (e.g. no dimension carries an override). */
  enabled?(doc: AnyDesign, records: readonly R[]): boolean
  /** Not shown when false (e.g. Reset text position while no text is moved); absent: shown. */
  visible?(doc: AnyDesign, records: readonly R[]): boolean
  run(doc: AnyDesign, ids: readonly string[]): void
}

/** Props of a field set's own panel (`FieldSet.Panel`). */
export type FieldSetPanelProps = SelectionInspectorProps & {
  /** The edited ids (the selection, or MS5's scope). */
  ids: readonly string[]
  /** Read-only: a locked record, read-only mode, exporting or a gesture in progress. */
  disabled: boolean
  /** The selection's Delete capability. */
  deletion: ActionCapability
}

/** Merged display state of one field across the selected records (`mergeField`). */
export interface FieldState<V> {
  /** The common value; undefined when Mixed. */
  value: V | undefined
  mixed: boolean
  overridden: 'none' | 'some' | 'all'
  /** The common reset value, if all records share one. */
  inherited: V | undefined
}

/**
 * Widens a typed field for a `FieldSet.fields` list while checking it against its own value type
 * (`fields: [defineField<Beam, string>({ … })]`).
 */
export const defineField = <R, V>(field: InspectorField<R, V>): InspectorField<R, unknown> =>
  field as InspectorField<R, unknown>

/** `field`, also shown in the action bar (the selection bar, a creating tool's insertion bar). */
export const onBar = <F extends { bar?: true }>(field: F): F => ({
  ...field,
  bar: true,
})
