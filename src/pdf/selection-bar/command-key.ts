/**
 * The keys a selection bar button shows, from the keys in effect (the person's keymap), so a
 * rebound key shows at once and a removed one shows nothing: all of the command's own (Enter on
 * Continue count) and, on the text bar, those of the tool row that routes to the command on a
 * selection (`runMarkupToolRow`, T4). A gesture is no chip.
 */
import {
  ariaKeyShortcuts,
  formatBinding,
  type KeyBinding,
  type KeyPlatform,
  sameKey,
  shownKeys,
  type ShownKeysOf,
} from '../../shell/actions/keys'
import type { PdfSelectionBarCommand } from './resolve'

/** The tool rows whose keys act on the text selection, by the bar's command they route to. */
const TEXT_BAR_KEY_ROWS: Partial<Record<PdfSelectionBarCommand, string>> = {
  'text-selection-highlight': 'pdf-text-markup',
  'text-selection-underline': 'pdf-text-markup-underline',
  'text-selection-strikeout': 'pdf-text-markup-strikeout',
  'text-selection-note': 'pdf-note',
  'text-selection-callout': 'pdf-callout',
}

const bindings = (definition: ShownKeysOf | undefined): readonly KeyBinding[] =>
  definition ? shownKeys(definition).filter((key) => typeof key !== 'string') : []

/** Every key of an action as chips (`Q`, `TC`), the first shown first; a gesture is no chip. */
export const actionKeyChips = (definition: ShownKeysOf, platform?: KeyPlatform) =>
  bindings(definition).map((key) => formatBinding(key, platform))

/**
 * The tool action a text markup variant runs: Underline and Strikeout are rows of their own on the
 * one tool. An action id for any other tool as it is.
 */
export const toolActionId = (toolId: string, variant?: string) =>
  toolId === 'pdf-text-markup' && variant && variant !== 'highlight'
    ? `pdf-text-markup-${variant}`
    : toolId

/** The tool action that draws a markup of `kind`, by its id (a kind with no action has no keys). */
export const markupToolActionId = (kind: string, variant?: string) =>
  kind === 'zone' ? 'pdf-draw-zone' : toolActionId(`pdf-${kind}`, variant)

/**
 * Every key of the command, first shown first, then the routing row's, as chips (`Q`, `TC`) and as
 * their names for assistive technology (`Enter` for the chip `↵`); nothing for a command without a
 * key. `definitions`: the keyed table (`applyKeymap`).
 */
export function selectionBarKey(
  /** A bar command, or one of the touch strip's. */
  id: string,
  definitions: readonly ShownKeysOf[],
  platform?: KeyPlatform,
): { barKey: readonly string[]; keyShortcuts: string } | Record<string, never> {
  const of = (wanted: string | undefined) => definitions.find((one) => one.id === wanted)
  const own = of(id)
  if (!own) return {}
  const all = [...bindings(own), ...bindings(of(TEXT_BAR_KEY_ROWS[id as PdfSelectionBarCommand]))]
  const keys = all.filter((key, at) => all.findIndex((other) => sameKey(other, key)) === at)
  return keys.length
    ? {
        barKey: keys.map((key) => formatBinding(key, platform)),
        keyShortcuts: keys.map(ariaKeyShortcuts).join(' '),
      }
    : {}
}
