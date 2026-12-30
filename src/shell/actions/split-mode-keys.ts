/**
 * Split's Mode, Split | Knife, in the builder's model Split and the PDF app's markup Split.
 */
export type SplitModeKey = 'split' | 'knife'

/**
 * One letter per mode: live only while Split's bar shows, as the switch keys are
 * (`BAR_SWITCH_KEYS`). Both start chords (SP, SA, KN …), so the key waits `chordWaitMs` for a
 * second letter and the chord wins.
 */
export const SPLIT_MODE_KEYS: Readonly<Record<SplitModeKey, string>> = Object.freeze({
  split: 's',
  knife: 'k',
})

/** The registry actions of the mode keys, by id (`barKey` actions in both apps' registries). */
export const SPLIT_MODE_ACTIONS = Object.freeze({
  'split-mode-split': 'split',
  'split-mode-knife': 'knife',
} as const satisfies Record<string, SplitModeKey>)

export type SplitModeActionId = keyof typeof SPLIT_MODE_ACTIONS

/** The registry group of the mode keys (`barKeyGroup`). */
export const SPLIT_MODE_KEY_GROUP = 'split-mode'

/** The mode an action picks, or null when `id` is not a mode key action. */
export const splitModeOf = (id: string): SplitModeKey | null =>
  Object.hasOwn(SPLIT_MODE_ACTIONS, id) ? SPLIT_MODE_ACTIONS[id as SplitModeActionId] : null

/** The key shown on a mode's button, uppercased ("K"). */
export const splitModeKeyLabel = (mode: SplitModeKey): string => SPLIT_MODE_KEYS[mode].toUpperCase()

/** The actions' names. */
export const SPLIT_MODE_LABELS: Readonly<Record<SplitModeKey, string>> = {
  split: 'Split mode',
  knife: 'Knife mode',
}
