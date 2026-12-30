/**
 * The `StatusField` half of `barCommandEntries`: a hosted tool's bar row (`ToolStatusRow`, or a
 * `StatusRow` alone) as entries of the command line. Every write goes through the bar's own `emit`
 * (and a button through `run`), so a typed value does what a click or a typed value in the bar
 * does. An app's own field kinds go through its translator (R6); a kind without one is skipped.
 */
import { defaultUnitFor, formatDisplayLength } from '../../units/display'
import { parseLength } from '../../units/length'
import type {
  AppStatusField,
  StatusButton,
  StatusField,
  StatusFieldEmit,
  StatusRow,
  ToolBarCommand,
  ToolStatusRow,
} from '../ui/tool-status-bar'
import { aliasesOf, type BarCommandEntry } from './contracts'
import {
  buttonEntry,
  choiceEntry,
  numberEntry,
  refused,
  switchEntry,
  textEntry,
  unquoted,
} from './entry-kinds'

/**
 * An app's translator of its own field kinds (`X`): one entry, several (a compound field), or
 * none (null: the kind is not typeable).
 */
export type StatusFieldTranslator<X extends AppStatusField = never> = (
  field: X,
  emit: StatusFieldEmit<X>,
) => BarCommandEntry | readonly BarCommandEntry[] | null | undefined

export interface StatusBarEntryOptions<X extends AppStatusField = never> {
  /** A button of the bar, or a length field's own Enter command (`value`: the length applied). */
  run?: (command: ToolBarCommand, value?: number) => void
  /** The app's own field kinds. */
  translate?: StatusFieldTranslator<X>
}

const GENERIC_KINDS = new Set([
  'switch',
  'choice',
  'count',
  'slider',
  'length',
  'text',
  'commit',
  'readout',
  'button',
  'group',
  'divider',
])

/** An entry whose every result is refused with `reason` (a disabled switch, length or choice). */
const disabledEntry = (entry: BarCommandEntry, reason: string): BarCommandEntry => ({
  ...entry,
  resolve: (rest) =>
    entry.resolve(rest).map((result) => ({ ...result, invalid: reason, apply: () => {} })),
})

/** `entries` refused with `reason` when it is given. */
const refusedWith = (entries: BarCommandEntry[], reason: string | undefined): BarCommandEntry[] =>
  reason ? entries.map((entry) => disabledEntry(entry, reason)) : entries

/** What a mixed field reads, as the bar shows it. */
const MIXED = 'Mixed'

type Generic = StatusField

function genericEntries<X extends AppStatusField>(
  field: Generic,
  emit: StatusFieldEmit<X>,
  options: StatusBarEntryOptions<X>,
): BarCommandEntry[] {
  // The field goes back to the bar's emit as it came (an app field type includes the generic ones).
  const send = (value: number | string | boolean) => emit(field as StatusField<X>, value)
  switch (field.kind) {
    case 'switch':
      return refusedWith(
        [
          switchEntry({
            id: field.field,
            label: field.label,
            aliases: aliasesOf(field),
            on: field.on,
            set: send,
          }),
        ],
        field.disabledReason,
      )
    case 'choice':
      if (field.disabled) return []
      return refusedWith(
        [
          choiceEntry({
            id: field.field,
            label: field.label,
            aliases: aliasesOf(field),
            ...(field.mixed ? { current: MIXED } : { value: field.value }),
            options: field.options.map((option) => ({
              value: option.value,
              label: option.label,
              aliases: aliasesOf(option),
            })),
            pick: send,
          }),
        ],
        // A gallery is disabled by its reason as buttons are (gallery rollout).
        field.as === 'buttons' || field.as === 'gallery' ? field.disabledReason : undefined,
      )
    case 'count':
      return [
        numberEntry({
          id: field.field,
          label: field.label,
          aliases: aliasesOf(field),
          kind: 'count',
          value: field.value,
          min: field.min,
          max: field.max,
          integer: !field.signed,
          set: send,
        }),
      ]
    case 'slider':
      if (field.disabled) return []
      return [
        numberEntry({
          id: field.field,
          label: field.label,
          aliases: aliasesOf(field),
          kind: 'slider',
          ...(field.mixed ? { current: MIXED } : { value: field.value }),
          min: field.min,
          max: field.max,
          integer: (field.step ?? 1) % 1 === 0,
          ...(field.unit ? { unit: field.unit } : {}),
          set: send,
        }),
      ]
    case 'length': {
      const format = field.preferences ?? { displayUnits: field.units }
      const current = field.blank ? '' : formatDisplayLength(field.valueMm, format)
      const { enter } = field
      return refusedWith(
        [
          {
            id: field.field,
            label: field.label,
            ...(aliasesOf(field).length ? { aliases: aliasesOf(field) } : {}),
            kind: 'length',
            current,
            resolve: (rest) => {
              const typed = rest.trim()
              if (!typed)
                return [refused('current', current, `Type a ${field.label.toLowerCase()}`)]
              const parsed = parseLength(typed, defaultUnitFor(format))
              if (!parsed.ok) return [refused('invalid', typed, parsed.error)]
              if (!field.signed && parsed.millimeters <= 0)
                return [refused('invalid', typed, `${field.label} must be more than 0`)]
              const mm = parsed.millimeters
              return [
                {
                  id: String(mm),
                  detail: formatDisplayLength(mm, format),
                  // As the input's Enter: the value applies, then the field's own command runs.
                  apply: () => {
                    send(mm)
                    if (enter) options.run?.(enter, mm)
                  },
                },
              ]
            },
          },
        ],
        field.disabledReason,
      )
    }
    case 'text':
      return [
        textEntry({
          id: field.field,
          label: field.label,
          aliases: aliasesOf(field),
          value: field.value,
          set: send,
        }),
      ]
    case 'commit': {
      if (field.disabled) return []
      return [
        {
          id: field.field,
          label: field.label,
          ...(aliasesOf(field).length ? { aliases: aliasesOf(field) } : {}),
          kind: field.numericKind === 'length' ? 'length' : 'number',
          current: field.value,
          resolve: (rest) => {
            const typed = unquoted(rest)
            if (!typed)
              return [refused('current', field.value, `Type a ${field.label.toLowerCase()}`)]
            if (field.parse(typed) === null)
              return [refused('invalid', typed, `Type a valid ${field.label.toLowerCase()}`)]
            // The field emits the committed text, as Enter in its input does.
            return [{ id: typed, detail: typed, apply: () => send(typed) }]
          },
        },
      ]
    }
    case 'button': {
      const { command } = field
      const label = field.text && field.text !== field.label ? field.text : field.label
      const aliases = [...aliasesOf(field), ...(label !== field.label ? [field.label] : [])]
      return [
        buttonEntry({
          id: field.field,
          label,
          aliases,
          // As a click: the bar's command, else `true` for the field.
          press: () => (command ? options.run?.(command) : send(true)),
          ...(field.disabledReason ? { disabledReason: field.disabledReason } : {}),
        }),
      ]
    }
    default:
      // `readout` shows a value nothing types; `divider` is a line.
      return []
  }
}

/** The entries of `fields`, groups flattened, in bar order. */
function fieldEntries<X extends AppStatusField>(
  fields: readonly StatusField<X>[],
  emit: StatusFieldEmit<X>,
  options: StatusBarEntryOptions<X>,
): BarCommandEntry[] {
  const entries: BarCommandEntry[] = []
  for (const field of fields) {
    if (field.kind === 'group') {
      entries.push(
        ...fieldEntries((field as { fields: readonly StatusField<X>[] }).fields, emit, options),
      )
      continue
    }
    if (GENERIC_KINDS.has(field.kind)) {
      entries.push(...genericEntries(field as Generic, emit, options))
      continue
    }
    const own = options.translate?.(field as X, emit)
    if (!own) continue
    entries.push(...(Array.isArray(own) ? own : [own as BarCommandEntry]))
  }
  return entries
}

/** Cancel or Accept of a bar as an entry ("cancel", "finish"); its accessible name is an alias. */
export function statusButtonEntry(
  which: 'cancel' | 'accept',
  button: StatusButton,
  run: (command: ToolBarCommand) => void,
): BarCommandEntry {
  const label = button.text ?? (which === 'cancel' ? 'Cancel' : 'Accept')
  const aliases = [...aliasesOf(button), ...(button.label !== label ? [button.label] : [])]
  return buttonEntry({
    id: which,
    label,
    aliases,
    press: () => run(button.command),
    ...(button.disabledReason ? { disabledReason: button.disabledReason } : {}),
  })
}

const isToolRow = <X extends AppStatusField>(
  row: ToolStatusRow<X> | StatusRow<X>,
): row is ToolStatusRow<X> => 'slot' in row

/**
 * The command line's entries for a bar row: its fields (groups flattened; disabled fields left
 * out), then a tool bar's Cancel and Accept. Values are written through `emit`, buttons through
 * `options.run`.
 */
export function statusBarEntries<X extends AppStatusField = never>(
  row: ToolStatusRow<X> | StatusRow<X>,
  emit: StatusFieldEmit<X>,
  options: StatusBarEntryOptions<X> = {},
): BarCommandEntry[] {
  if (!isToolRow(row)) return fieldEntries(row.fields, emit, options)
  const entries = row.row ? fieldEntries(row.row.fields, emit, options) : []
  const { run } = options
  if (run) {
    if (row.cancel) entries.push(statusButtonEntry('cancel', row.cancel, run))
    if (row.accept) entries.push(statusButtonEntry('accept', row.accept, run))
  }
  return entries
}
