/**
 * A switch of the Align or Trim/Extend action bar that a key toggles: Repeat (both tools), Single
 * (Trim) and Multi (Trim, shown only while Single is on). The model tools' bar and a sketch
 * session's bar show the same three.
 */
export type BarSwitch = 'repeat' | 'single' | 'multi'

/**
 * One letter per switch: live only while the switch is on the visible action bar, as the sketch bar
 * keys are (`SKETCH_BAR_KEYS`). Every one of them starts chords (RO, RE, SP, SI, MV, MT …), so the
 * key waits `chordWaitMs` for a second letter and the chord wins. In a sketch session R is also
 * Rectangle's bar key: while the session's Align or Trim shows Repeat, R is Repeat (the host's
 * liveness rule, `canvasKeyLive`), and Rectangle has its key back when the tool ends.
 */
export const BAR_SWITCH_KEYS: Readonly<Record<BarSwitch, string>> = Object.freeze({
  repeat: 'r',
  single: 's',
  multi: 'm',
})

/** The registry actions of the switch keys, by id (`barKey` actions in the editor registry). */
export const BAR_SWITCH_ACTIONS = Object.freeze({
  'bar-repeat': 'repeat',
  'bar-single': 'single',
  'bar-multi': 'multi',
} as const satisfies Record<string, BarSwitch>)

export type BarSwitchActionId = keyof typeof BAR_SWITCH_ACTIONS

/** The switch an action toggles, or null when `id` is not a switch key action. */
export const barSwitchOf = (id: string): BarSwitch | null =>
  Object.hasOwn(BAR_SWITCH_ACTIONS, id) ? BAR_SWITCH_ACTIONS[id as BarSwitchActionId] : null

/** The key shown on a switch, uppercased ("R"). */
export const barSwitchKeyLabel = (name: BarSwitch): string => BAR_SWITCH_KEYS[name].toUpperCase()
