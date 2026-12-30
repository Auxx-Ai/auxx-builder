/**
 * The keys of the action registries: one binding description per action (`KeyBinding`), the one
 * matcher the builder, the PDF app and the Estimator read their keys with (combinations, two-letter
 * chords, single letters, the chord wait, live and refused keys), the one printer of every shortcut
 * shown (`formatBinding`), the reserved keys (KB6) and the point the user's keymap plugs into
 * (`effectiveBindings`).
 *
 * Pure and React-free; kept free of `window` (but for `currentPlatform`) so it is unit-tested.
 */
import { INTERACTION_DEFAULTS } from '../../config/editor-policy'
import { createChordHighlight } from '../ui/ribbon/chord-highlight'
import { runCommand } from './interaction-telemetry'

/** Two lowercase letters or digits typed on the canvas in quick succession: `mv`, `3d`. */
export interface KeyChord {
  readonly chord: string
}

/**
 * One key pressed, with or without modifiers. `key` is `KeyboardEvent.key` (compared without
 * case: `z`, `Enter`, `ArrowLeft`, `=`); `code` is `KeyboardEvent.code`, matched instead of `key`
 * where the key is not reliable (the bracket keys, whose `key` Shift changes; Alt and a letter,
 * which macOS turns into another character). `mod` is ⌘ on a Mac and Ctrl elsewhere.
 *
 * Without a modifier and with one lowercase letter as `key`, it is a canvas letter (`v` for
 * Select): read by the letter engine with the chords, waiting for a chord it starts. Every other
 * press (`Delete`, `=`, `⌘Z`, `⇧T`, `⌥←`) is matched as it is pressed.
 */
export interface KeyPress {
  readonly mod?: boolean
  readonly shift?: boolean
  readonly alt?: boolean
  readonly key: string
  readonly code?: string
  /**
   * A mode binding: matched only while its mode is on in the app (search mode only: `'search'`). It
   * may share its key with an ordinary binding of the same scope; while the mode lasts it wins,
   * otherwise the ordinary one runs.
   */
  readonly while?: KeyMode
}

/** The modes a binding can be limited to: search mode, while a query is held. */
export type KeyMode = 'search'

export const KEY_MODES: readonly KeyMode[] = ['search']

/** How the Keyboard page notes a mode binding: `⌘G in search mode`. */
export const KEY_MODE_NOTES: Readonly<Record<KeyMode, string>> = { search: 'in search mode' }

export const isKeyMode = (value: unknown): value is KeyMode => KEY_MODES.includes(value as KeyMode)

/** No mode on (the matchers' default). */
export const NO_MODES: ReadonlySet<KeyMode> = new Set()

/** One way to run an action from the keyboard (KB3: an action has any number, the first shown). */
export type KeyBinding = KeyChord | KeyPress

/**
 * A key shown for an action that its app's matcher does not read (KB1): a key a running tool, a
 * session, the desktop file layer, a grid or the agent host handles (`Space`, `⌘S`, `⌘J`), or a
 * gesture in words (`double-click`). Printed after the bindings; never matched or rebound.
 */
export type ShownKey = KeyBinding | string

/** The scopes a binding is unique within. */
export type KeyScope = 'builder' | 'pdf' | 'estimator' | 'global'

export type KeyPlatform = 'mac' | 'other'

/** What the keys read of an action definition. */
export interface KeyedDefinition {
  readonly id: string
  /** The action's keys, the first shown (`ActionDefinition.bindings`). */
  readonly bindings?: readonly KeyBinding[]
  /** A letter that counts as a key while the action's button is on its bar (`barKey`). */
  readonly barKey?: string
  /**
   * The action that goes first on a key they share (`ActionDefinition.keyFallbackOf`). This action
   * runs on it only when that one cannot.
   */
  readonly keyFallbackOf?: string
}

/** What a key event offers the matcher. */
export interface KeyEventLike {
  key: string
  code?: string
  metaKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
}

/**
 * Which keys count as `mod`: `either` ⌘ or Ctrl on every platform (the builder and the PDF app);
 * `platform` ⌘ on a Mac and Ctrl elsewhere (the Estimator).
 */
export type ModKey = 'either' | 'platform'

export const isChord = (binding: KeyBinding): binding is KeyChord => 'chord' in binding

/** A canvas letter: one lowercase letter with no modifier. */
export const isLetterKey = (binding: KeyBinding): binding is KeyPress =>
  !isChord(binding) &&
  !binding.mod &&
  !binding.shift &&
  !binding.alt &&
  !binding.code &&
  /^[a-z]$/.test(binding.key)

/** A key matched as it is pressed (a combination, a named key, Shift or Alt with a key). */
export const isPress = (binding: KeyBinding): binding is KeyPress =>
  !isChord(binding) && !isLetterKey(binding)

const bindingsOf = (definition: KeyedDefinition): readonly KeyBinding[] => definition.bindings ?? []

/** Every chord that runs the action. */
export const chordsOf = (definition: KeyedDefinition): readonly string[] =>
  bindingsOf(definition).flatMap((binding) => (isChord(binding) ? [binding.chord] : []))

/** Every canvas letter that runs the action. */
export const letterKeysOf = (definition: KeyedDefinition): readonly string[] =>
  bindingsOf(definition).flatMap((binding) => (isLetterKey(binding) ? [binding.key] : []))

/** Every press binding (combinations, named keys) of the action. */
export const pressesOf = (definition: KeyedDefinition): readonly KeyPress[] =>
  bindingsOf(definition).filter(isPress)

/** The mode a binding is limited to, if any. */
export const bindingMode = (binding: KeyBinding): KeyMode | undefined =>
  isChord(binding) ? undefined : binding.while

/** A canonical text for the key of a binding, its mode left out: `chord mv`, `mod+shift+z`. */
export function keyId(binding: KeyBinding): string {
  if (isChord(binding)) return `chord ${binding.chord}`
  const mods = `${binding.mod ? 'mod+' : ''}${binding.alt ? 'alt+' : ''}${binding.shift ? 'shift+' : ''}`
  return `${mods}${binding.code ?? binding.key.toLowerCase()}`
}

/**
 * A canonical text for a binding, equal for equal bindings: `chord mv`, `mod+shift+z`, and
 * `mod+g while search` for a mode binding, a binding apart from the same key without a mode
 * (FN15: the two never clash).
 */
export function bindingId(binding: KeyBinding): string {
  const mode = bindingMode(binding)
  return mode ? `${keyId(binding)} while ${mode}` : keyId(binding)
}

export const sameBinding = (a: KeyBinding, b: KeyBinding) => bindingId(a) === bindingId(b)

/** The same key, whatever the modes (the Keyboard page's search by key). */
export const sameKey = (a: KeyBinding, b: KeyBinding) => keyId(a) === keyId(b)

const isMacPlatform = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/**
 * The platform the shortcuts print for: the `is-mac` class `app-root.tsx` stamps on `<html>`, else
 * the navigator's platform; `other` outside a browser (unit tests print one way on every machine).
 */
export function currentPlatform(): KeyPlatform {
  // Outside a browser (Node's own `navigator` says `MacIntel` there) the print is fixed: `other`.
  if (typeof document === 'undefined') return 'other'
  return document.documentElement?.classList.contains('is-mac') || isMacPlatform() ? 'mac' : 'other'
}

/**
 * Whether a key event is the press: its modifiers exactly (⌘/Ctrl, Shift, Alt), and its `code`
 * where the binding has one, else its `key` without case. A mode binding matches only while its
 * mode is among `activeModes`.
 */
export function pressMatches(
  binding: KeyPress,
  event: KeyEventLike,
  modKey: ModKey = 'either',
  activeModes: ReadonlySet<KeyMode> = NO_MODES,
): boolean {
  if (binding.while && !activeModes.has(binding.while)) return false
  const mod =
    modKey === 'either'
      ? !!(event.metaKey || event.ctrlKey)
      : isMacPlatform()
        ? !!event.metaKey
        : !!event.ctrlKey
  return (
    (binding.code
      ? binding.code === event.code
      : binding.key.toLowerCase() === event.key.toLowerCase()) &&
    !!binding.mod === mod &&
    !!binding.shift === !!event.shiftKey &&
    !!binding.alt === !!event.altKey
  )
}

/** Whether a key event is one of the action's press bindings (its mode bindings while on). */
export const pressedFor = (
  definition: KeyedDefinition | undefined,
  event: KeyEventLike,
  modKey: ModKey = 'either',
  activeModes: ReadonlySet<KeyMode> = NO_MODES,
): boolean =>
  !!definition &&
  pressesOf(definition).some((binding) => pressMatches(binding, event, modKey, activeModes))

/**
 * The action a key event's press runs (a combination, a named key, Shift or Alt with a key). A mode
 * binding that matches (its mode on) wins over an ordinary binding of the same key, whatever the
 * order of the definitions (⌘/Ctrl G is Find next in search mode). An action with `keyFallbackOf`
 * gives way to that action wherever both hold the key: `pressFallback` finds it after that one
 * could not run.
 */
export function pressAction<D extends KeyedDefinition>(
  definitions: readonly D[],
  event: KeyEventLike,
  modKey: ModKey = 'either',
  activeModes: ReadonlySet<KeyMode> = NO_MODES,
): D | undefined {
  const moded =
    activeModes.size > 0
      ? definitions.find((definition) =>
          pressesOf(definition).some(
            (binding) => !!binding.while && pressMatches(binding, event, modKey, activeModes),
          ),
        )
      : undefined
  const yields = (definition: D) =>
    definitions.some(
      (other) =>
        other.id === definition.keyFallbackOf && pressedFor(other, event, modKey, activeModes),
    )
  return (
    moded ??
    definitions.find(
      (definition) => pressedFor(definition, event, modKey, activeModes) && !yields(definition),
    )
  )
}

/** The action that takes this press when `action` cannot (`keyFallbackOf`), if any. */
export const pressFallback = <D extends KeyedDefinition>(
  definitions: readonly D[],
  action: KeyedDefinition,
  event: KeyEventLike,
  modKey: ModKey = 'either',
  activeModes: ReadonlySet<KeyMode> = NO_MODES,
): D | undefined =>
  definitions.find(
    (definition) =>
      definition.keyFallbackOf === action.id && pressedFor(definition, event, modKey, activeModes),
  )

/**
 * The action a canvas key starts: a two-letter chord (`combo`, the previous and current letters
 * typed in quick succession) wins over a single letter. On a key shared by priority
 * (`keyFallbackOf`) the action that goes first takes it when it can run (`runnable`), else the
 * runnable action that falls back on it does; with none runnable, the first one refuses.
 */
export function canvasKeyAction<D extends KeyedDefinition>(
  definitions: readonly D[],
  combo: string,
  key: string,
  runnable: (id: string) => boolean = () => true,
): D | undefined {
  const match = (predicate: (definition: D) => boolean): D | undefined => {
    const matches = definitions.filter(predicate)
    const first =
      matches.find(
        (definition) =>
          !definition.keyFallbackOf ||
          !matches.some((other) => other.id === definition.keyFallbackOf),
      ) ?? matches[0]
    const fallbacks = first
      ? matches.filter((definition) => definition.keyFallbackOf === first.id)
      : []
    if (!first || fallbacks.length === 0 || runnable(first.id)) return first
    return fallbacks.find((definition) => runnable(definition.id)) ?? first
  }
  return (
    match((definition) => chordsOf(definition).includes(combo)) ??
    match((definition) => letterKeysOf(definition).includes(key))
  )
}

/** True when `letter` typed after `previous` completes a chord of the definitions. */
export const completesChord = (
  definitions: readonly KeyedDefinition[],
  previous: string,
  letter: string,
): boolean => definitions.some((definition) => chordsOf(definition).includes(previous + letter))

/** True when a chord of the definitions starts with `letter` (its single key then waits for it). */
export const startsChord = (definitions: readonly KeyedDefinition[], letter: string): boolean =>
  definitions.some((definition) => chordsOf(definition).some((chord) => chord.startsWith(letter)))

/**
 * The definition as the keys read it while its bar key is live: the bar key counts as its canvas
 * letter, in place of its own letters.
 */
export const withBarKey = <D extends KeyedDefinition>(definition: D): D =>
  definition.barKey
    ? {
        ...definition,
        bindings: [
          { key: definition.barKey },
          ...bindingsOf(definition).filter((binding) => !isLetterKey(binding)),
        ],
      }
    : definition

/** Which definitions the keys reach now, and where a key of one that is off goes. */
export interface KeyGate {
  /** Read at every press (a session may start or end between two). Absent: everything live. */
  isLive?: (id: string) => boolean
  /** A key or chord of a definition that is not live (and of no live one). */
  onRefused?: (id: string) => void
  /**
   * The document whose ribbon badges a pending chord lights, read at the letter. Absent: the
   * focused app window's (`focusedAppWindow`).
   */
  chordDocument?: () => Document | null | undefined
}

/** The live definitions as the keys read them: a `barKey` counts as the letter, ahead of the rest. */
export function liveKeyDefinitions<D extends KeyedDefinition>(
  definitions: readonly D[],
  isLive: ((id: string) => boolean) | undefined,
): readonly D[] {
  if (!isLive && !definitions.some((definition) => definition.barKey)) return definitions
  const live = definitions.flatMap((definition) =>
    isLive && !isLive(definition.id) ? [] : [withBarKey(definition)],
  )
  // A live bar key wins over a live key of the same letter (the bar shows it).
  return [
    ...live.filter((definition) => definition.barKey),
    ...live.filter((definition) => !definition.barKey),
  ]
}

/**
 * The action a key event finds: among the live definitions `run`, else among the rest `refuse`
 * (their own keys, never a `barKey`). Undefined when no definition has the key.
 */
export function liveOrRefused<D>(
  live: readonly D[],
  all: readonly D[],
  find: (definitions: readonly D[]) => D | undefined,
): { action: D; live: boolean } | undefined {
  const action = find(live)
  if (action) return { action, live: true }
  const off = find(all)
  return off ? { action: off, live: false } : undefined
}

/**
 * Runs a found press through a shared key (`keyFallbackOf`), each in turn until one takes it:
 * `found`, then the live action that falls back on it. When the action that goes first is off,
 * `found` is its live fallback, and that action's refusal comes last: the key says why rather than
 * going to the browser. `take` runs or refuses one action and says whether the key was used.
 */
export function takeSharedPress<D extends KeyedDefinition>(
  found: { action: D; live: boolean },
  live: readonly D[],
  all: readonly D[],
  event: KeyEventLike,
  take: (found: { action: D; live: boolean }) => boolean,
  modKey: ModKey = 'either',
  activeModes: ReadonlySet<KeyMode> = NO_MODES,
): boolean {
  if (take(found)) return true
  const fallback = found.live ? pressFallback(live, found.action, event, modKey, activeModes) : null
  if (fallback) return take({ action: fallback, live: true })
  if (!found.action.keyFallbackOf) return false
  const first = pressAction(all, event, modKey, activeModes)
  return !!first && first.id !== found.action.id && take({ action: first, live: false })
}

export interface LetterKeyTiming {
  windowMs: number
  waitMs: number
  now: () => number
  setTimer: (run: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
}

const DEFAULT_TIMING: LetterKeyTiming = {
  windowMs: INTERACTION_DEFAULTS.chordWindowMs,
  waitMs: INTERACTION_DEFAULTS.chordWaitMs,
  now: () => performance.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

/** The action Shift with a letter (lower case, no other modifier) runs, if any. */
const shiftLetterAction = <D extends KeyedDefinition>(definitions: readonly D[], letter: string) =>
  definitions.find((definition) =>
    pressesOf(definition).some(
      (binding) =>
        binding.shift && !binding.mod && !binding.alt && binding.key.toLowerCase() === letter,
    ),
  )

/**
 * The canvas letters of the PDF app and the Estimator: two letters within `windowMs` form a chord,
 * a single letter that also starts a chord waits `waitMs` for the second letter. `gate.isLive`,
 * read at every press, says which definitions the letters reach; a letter or chord of definitions
 * that are all off goes to `gate.onRefused`; one of no definition stays silent. `press` returns
 * true when the letter belongs to an action (now, held, or refused).
 */
export function createLetterKeys(
  definitions: readonly KeyedDefinition[],
  /** Runs an action; `chord` is the two letters typed when a chord named it. */
  runAction: (id: string, chord?: string) => void,
  timing: LetterKeyTiming = DEFAULT_TIMING,
  gate: KeyGate = {},
) {
  /**
   * The last letter, and whether it had a live action of its own. A chord of definitions that are
   * not live is refused only after a letter that did not run on its own: in a sketch, C then A
   * quickly is Circle then Arc, not a refused `CA` (Calibrate).
   */
  let previous = { key: '', time: -Infinity, ran: false }
  /** A key waiting for a chord's second letter; `refuse`: its own action is off (K7). */
  let held: { key: string; id: string; refuse: boolean; timer: unknown } | null = null
  const refuse = (id: string) => gate.onRefused?.(id)
  // Each action a letter runs is its `command.<id>` interaction.
  const run = (id: string, chord?: string) => runCommand(id, () => runAction(id, chord))
  const fire = (entry: { id: string; refuse: boolean }) =>
    entry.refuse ? refuse(entry.id) : run(entry.id)
  // The ribbon badges the last letter's live chords can still reach, lit while it is `previous` and
  // the chord window lasts; a side effect only.
  const highlight = createChordHighlight(gate.chordDocument, timing)
  const drop = () => {
    if (held) timing.clearTimer(held.timer)
    held = null
  }
  const cancel = () => {
    drop()
    highlight.clear()
  }
  const forget = () => {
    previous = { key: '', time: -Infinity, ran: false }
    highlight.clear()
  }
  return {
    press(letter: string): boolean {
      const live = liveKeyDefinitions(definitions, gate.isLive)
      const now = timing.now()
      const last = now - previous.time <= timing.windowMs ? previous : null
      const recent = last?.key ?? ''
      const combo = recent ? recent + letter : ''
      const chordOf = (list: readonly KeyedDefinition[]) =>
        list.find((definition) => chordsOf(definition).includes(combo))
      const offChord = combo && !last?.ran && gate.isLive ? chordOf(definitions) : undefined
      if (held && !(recent && completesChord(live, recent, letter))) {
        // Another letter: the held key runs first, then this one is read on its own. A held key
        // that is off says nothing when the two letters make a chord that is off: that one does.
        const entry = held
        drop()
        if (!(entry.refuse && offChord)) fire(entry)
      } else drop()
      const chorded = combo ? chordOf(live) : undefined
      if (chorded) {
        forget()
        run(chorded.id, combo)
        return true
      }
      if (offChord) {
        forget()
        refuse(offChord.id)
        return true
      }
      const action = canvasKeyAction(live, '', letter)
      const own = action && letterKeysOf(action).includes(letter) ? action : undefined
      previous = { key: letter, time: now, ran: !!own }
      // A key of definitions that are all off (and a chord prefix of none that is live).
      const isLive = gate.isLive
      const off =
        own || !isLive
          ? undefined
          : definitions.find(
              (definition) => letterKeysOf(definition).includes(letter) && !isLive(definition.id),
            )
      const waits = startsChord(live, letter)
      if (waits) highlight.show(letter)
      else highlight.clear()
      if (!own && !off) return waits || (!!isLive && startsChord(definitions, letter))
      const entry = own ? { id: own.id, refuse: false } : { id: off?.id ?? '', refuse: true }
      if (!waits) {
        fire(entry)
        return true
      }
      held = {
        key: letter,
        ...entry,
        timer: timing.setTimer(() => {
          const waited = held
          held = null
          if (waited) fire(waited)
        }, timing.waitMs),
      }
      return true
    },
    /**
     * Shift with a letter: true when a definition's Shift binding takes it (or is refused). A held
     * key runs first, as before any other letter, and the letter neither starts nor completes a
     * chord. False leaves the state untouched, and the caller reads the letter as a plain one.
     */
    pressShift(letter: string): boolean {
      const found = liveOrRefused(
        liveKeyDefinitions(definitions, gate.isLive),
        definitions,
        (list) => shiftLetterAction(list, letter),
      )
      if (!found) return false
      const entry = held
      drop()
      forget()
      if (entry) fire(entry)
      if (found.live) run(found.action.id)
      else refuse(found.action.id)
      return true
    },
    /**
     * Another key that is not a letter (Alt, Enter, an arrow, ⌘/Ctrl): it completes no chord, so
     * the held key runs at once, before that key acts, rather than after the wait (`l` then Alt
     * and a click draws a Line). Escape cancels instead.
     */
    flush() {
      if (!held) return
      const entry = held
      drop()
      forget()
      fire(entry)
    },
    /** Drops a held key without running it (Escape, blur, unmount); unlights the badges. */
    cancel,
    /**
     * A key a running tool took before these letters saw it: a held key is dropped without
     * running, and the last letter is forgotten, so no chord spans that key.
     */
    reset() {
      drop()
      forget()
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Printing

const MAC_KEY_NAMES: Readonly<Record<string, string>> = {
  enter: '↵',
  backspace: '⌫',
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  escape: 'Esc',
  pageup: 'Page Up',
  pagedown: 'Page Down',
  ' ': 'Space',
}

const keyName = (key: string, platform: KeyPlatform) => {
  const lower = key.toLowerCase()
  if (key.length === 1) return key === ' ' ? 'Space' : key.toUpperCase()
  return (platform === 'mac' ? MAC_KEY_NAMES[lower] : undefined) ?? KEY_NAMES[lower] ?? key
}

/**
 * A binding as every surface shows it: `MV` for a chord, `V` for a letter, `⇧⌘Z` on a Mac and
 * `Ctrl+Shift+Z` elsewhere.
 */
export function formatBinding(binding: KeyBinding, platform: KeyPlatform = currentPlatform()) {
  if (isChord(binding)) return binding.chord.toUpperCase()
  const key = keyName(binding.key, platform)
  if (platform === 'mac')
    return `${binding.alt ? '⌥' : ''}${binding.shift ? '⇧' : ''}${binding.mod ? '⌘' : ''}${key}`
  return [binding.mod && 'Ctrl', binding.alt && 'Alt', binding.shift && 'Shift', key]
    .filter(Boolean)
    .join('+')
}

/** A shown key: a binding printed, a gesture as written. */
export const formatShownKey = (key: ShownKey, platform: KeyPlatform = currentPlatform()) =>
  typeof key === 'string' ? key : formatBinding(key, platform)

/** `aria-keyshortcuts` of a binding: `MV`, `V`, `Meta+Shift+Z`. */
export function ariaKeyShortcuts(binding: KeyBinding): string {
  if (isChord(binding)) return binding.chord.toUpperCase()
  const key =
    binding.key === ' '
      ? 'Space'
      : binding.key.length === 1
        ? binding.key.toUpperCase()
        : binding.key
  return [binding.mod && 'Meta', binding.alt && 'Alt', binding.shift && 'Shift', key]
    .filter(Boolean)
    .join('+')
}

/** What an action shows of its keys. */
export interface ShownKeysOf extends KeyedDefinition {
  /** Keys handled outside the matcher, shown after the bindings (`ActionDefinition.externalKeys`). */
  readonly externalKeys?: readonly ShownKey[]
}

/** Every key an action shows, in order: its bindings, then its external keys. */
export const shownKeys = (definition: ShownKeysOf): readonly ShownKey[] => [
  ...bindingsOf(definition),
  ...(definition.externalKeys ?? []),
]

/** The first key an action shows, when it is a key and not a gesture (for `aria-keyshortcuts`). */
export function findShown(definition: ShownKeysOf): KeyBinding | undefined {
  const [first] = shownKeys(definition)
  return first === undefined || typeof first === 'string' ? undefined : first
}

/** The shortcut an action shows (KB3: the first of its keys), printed; undefined without one. */
export function shownShortcut(
  definition: ShownKeysOf,
  platform: KeyPlatform = currentPlatform(),
): string | undefined {
  const [first] = shownKeys(definition)
  return first === undefined ? undefined : formatShownKey(first, platform)
}

/** Every key an action shows, printed and joined (`GP or ⌘G`), for the help table. */
export const shownKeysText = (definition: ShownKeysOf, platform: KeyPlatform = currentPlatform()) =>
  shownKeys(definition)
    .map((key) => formatShownKey(key, platform))
    .join(' or ')

// ---------------------------------------------------------------------------------------------
// Reserved keys and scopes

/**
 * Keys no command may take (KB6), shown greyed with a lock on the Keyboard page: ⌘/Ctrl K and `/`
 * (the shell's command search and command line), Escape, and the browser's own keys. A reserved
 * key with an `owner` is that shared command's (`ActionDefinition.command`) and no other's:
 * Undo, Redo, the clipboard, Save, Settings and the desktop's Close.
 */
export const RESERVED_KEYS: readonly {
  readonly binding: KeyPress
  readonly owner?: string
  readonly why: string
}[] = [
  { binding: { mod: true, key: 'k' }, why: 'command search' },
  { binding: { key: '/' }, why: 'the command line' },
  { binding: { key: 'Escape' }, why: 'cancel' },
  { binding: { mod: true, key: 'z' }, owner: 'undo', why: 'Undo' },
  { binding: { mod: true, shift: true, key: 'z' }, owner: 'redo', why: 'Redo' },
  { binding: { mod: true, key: 'c' }, owner: 'clipboard.copy', why: 'Copy' },
  { binding: { mod: true, key: 'x' }, owner: 'clipboard.cut', why: 'Cut' },
  { binding: { mod: true, key: 'v' }, owner: 'clipboard.paste', why: 'Paste' },
  { binding: { mod: true, key: 's' }, owner: 'file.save', why: 'Save' },
  { binding: { mod: true, key: ',' }, owner: 'settings', why: 'Settings' },
  // The browser's (⌘/Ctrl W closes the tab; the desktop app's Close takes it there).
  { binding: { mod: true, key: 'w' }, owner: 'file.close', why: 'the browser (close tab)' },
  { binding: { mod: true, key: 't' }, why: 'the browser (new tab)' },
  { binding: { mod: true, key: 'n' }, why: 'the browser (new window)' },
  { binding: { mod: true, key: 'q' }, why: 'the browser (quit)' },
  { binding: { mod: true, key: 'r' }, why: 'the browser (reload)' },
  { binding: { mod: true, key: 'l' }, why: 'the browser (address bar)' },
]

/** The reserved entry a binding falls on, if any: a mode binding's key too (FN15: KB6 wins). */
export const reservedKey = (binding: KeyBinding) =>
  isChord(binding)
    ? undefined
    : RESERVED_KEYS.find((reserved) => sameKey(reserved.binding, binding))

/**
 * Whether two actions of one scope may hold the same key: of different `keyContext`s (never offered
 * together: the Estimator's estimate and cost book), or one the `keyFallbackOf` of the other (taken
 * in turn: the PDF app's draw order, then the list keys). The one rule of the registry's check, of
 * the keymap in effect and of the Keyboard page's clashes.
 */
export const keysCoexist = (
  a: Pick<KeyedDefinition, 'id' | 'keyFallbackOf'> & { readonly keyContext?: string },
  b: Pick<KeyedDefinition, 'id' | 'keyFallbackOf'> & { readonly keyContext?: string },
): boolean =>
  a.keyFallbackOf === b.id ||
  b.keyFallbackOf === a.id ||
  (!!a.keyContext && !!b.keyContext && a.keyContext !== b.keyContext)

/**
 * Binding consistency of one scope's definitions: chords are two lowercase letters or digits, every
 * binding is unique within the scope but for two actions that may share it (`keysCoexist`), and no
 * binding takes a reserved key other than its owner command's (KB6). Bar keys are not checked here.
 */
export function bindingProblems(
  definitions: readonly (KeyedDefinition & {
    readonly command?: string
    readonly keyContext?: string
  })[],
  scope: KeyScope,
): string[] {
  const problems: string[] = []
  /** Each binding's holders. */
  const owners = new Map<string, (typeof definitions)[number][]>()
  const commands = new Map<string, string>()
  for (const definition of definitions) {
    if (
      definition.keyFallbackOf &&
      !definitions.some((other) => other.id === definition.keyFallbackOf)
    )
      problems.push(`${definition.id}: falls back on ${definition.keyFallbackOf}, no such action`)
    if (definition.command) {
      const other = commands.get(definition.command)
      if (other)
        problems.push(
          `${scope}: command ${definition.command} is ${other}'s and ${definition.id}'s`,
        )
      else commands.set(definition.command, definition.id)
    }
    for (const binding of bindingsOf(definition)) {
      if (isChord(binding) && !/^[a-z0-9]{2}$/.test(binding.chord))
        problems.push(`${definition.id}: chord must be two lowercase letters or digits`)
      if (!isChord(binding) && !binding.key)
        problems.push(`${definition.id}: a key binding needs a key`)
      const id = bindingId(binding)
      const holders = owners.get(id) ?? []
      const clash = holders.find(
        (holder) => holder.id !== definition.id && !keysCoexist(holder, definition),
      )
      if (clash) problems.push(`${scope}: ${id} is used by ${clash.id} and ${definition.id}`)
      else owners.set(id, [...holders, definition])
      const reserved = reservedKey(binding)
      if (reserved && (!reserved.owner || reserved.owner !== definition.command))
        problems.push(`${definition.id}: ${id} is reserved for ${reserved.why}`)
    }
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// The keymap in effect (`KB-1` plugs the user's bindings in here)

/** The user's bindings of one scope, by action id: the full list of each changed action. */
export type Keymap = Readonly<Record<string, readonly KeyBinding[]>>

const keymaps = new Map<KeyScope, Keymap>()
const keymapListeners = new Set<() => void>()
let keymapVersion = 0

/**
 * Sets the bindings in effect for a scope's changed actions (null: the defaults). `KB-1` resolves
 * the preference (default → preset → account rows → device overrides) and calls this once per
 * change; until then every action has its default bindings.
 */
export function setKeymap(scope: KeyScope, keymap: Keymap | null): void {
  if (keymap) keymaps.set(scope, keymap)
  else keymaps.delete(scope)
  keymapVersion += 1
  for (const listener of keymapListeners) listener()
}

/** Listens to keymap changes; returns the stop. */
export function subscribeKeymap(listener: () => void): () => void {
  keymapListeners.add(listener)
  return () => keymapListeners.delete(listener)
}

/** Increases with every `setKeymap`, for caches. */
export const currentKeymapVersion = () => keymapVersion

/**
 * The bindings in effect for an action of a scope: the keymap's list for it, else its defaults
 * (`definition.bindings`). The single point the matchers and printers read user bindings through.
 */
export function effectiveBindings(
  scope: KeyScope,
  definition: KeyedDefinition,
): readonly KeyBinding[] {
  return keymaps.get(scope)?.[definition.id] ?? bindingsOf(definition)
}

const applied = new WeakMap<readonly KeyedDefinition[], { version: number; list: unknown }>()

/**
 * The definitions with their effective bindings (`effectiveBindings`) as the scope's active key
 * modes leave them (`keyModeDefinitions`): the same array while no keymap is set for the scope and
 * no definition has a mode binding; cached per array and keymap version (a mode change counts as a
 * keymap change). The apps hand their lists through this before the matcher and the printers read
 * them, so menus, the ribbon, tooltips and help rows print the key of the command it runs now
 * (*Find next ⌘G* in search mode, *Group ⌘G* outside it).
 */
export function applyKeymap<D extends KeyedDefinition>(
  definitions: readonly D[],
  scope: KeyScope,
): readonly D[] {
  const cached = applied.get(definitions)
  if (cached && cached.version === keymapVersion) return cached.list as readonly D[]
  const keymap = keymaps.get(scope)
  const keyed = keymap
    ? definitions.map((definition) =>
        keymap[definition.id] ? { ...definition, bindings: keymap[definition.id] } : definition,
      )
    : definitions
  const list = keyModeDefinitions(keyed, activeKeyModes(scope))
  applied.set(definitions, { version: keymapVersion, list })
  return list
}

// --------------------------------------------------------------------------------------------- Key
// modes: which modes are on per scope, and the bindings that apply now

const keyModes = new Map<KeyScope, ReadonlySet<KeyMode>>()
const keyModeListeners = new Set<() => void>()

/** The modes on in a scope; the same set while unchanged (`NO_MODES` when none). */
export const activeKeyModes = (scope: KeyScope): ReadonlySet<KeyMode> =>
  keyModes.get(scope) ?? NO_MODES

/**
 * Turns a mode on or off in a scope (the PDF app: search mode while a query is held, FN3). A
 * change counts as a keymap change (`subscribeKeymap`, `currentKeymapVersion`), so the printers
 * reading through `applyKeymap` render again with the keys of the mode.
 */
export function setKeyModeActive(scope: KeyScope, mode: KeyMode, on: boolean): void {
  const now = activeKeyModes(scope)
  if (now.has(mode) === on) return
  const next = new Set(now)
  if (on) next.add(mode)
  else next.delete(mode)
  if (next.size > 0) keyModes.set(scope, next)
  else keyModes.delete(scope)
  keymapVersion += 1
  for (const listener of [...keyModeListeners]) listener()
  for (const listener of [...keymapListeners]) listener()
}

/** Listens to key mode changes in any scope; returns the stop. */
export function subscribeKeyModes(listener: () => void): () => void {
  keyModeListeners.add(listener)
  return () => keyModeListeners.delete(listener)
}

/** Tests only: every mode off. */
export function resetKeyModesForTests(): void {
  for (const [scope, modes] of [...keyModes])
    for (const mode of modes) setKeyModeActive(scope, mode, false)
}

const NO_KEYS: ReadonlySet<string> = new Set()

/**
 * The bindings of an action that apply now: a mode binding only while its mode is on; an ordinary
 * binding unless its key (`keyId`) is in `taken`, the keys active mode bindings of other actions of
 * the scope hold. The same array when nothing is left out.
 */
export function liveBindingsFor(
  bindings: readonly KeyBinding[],
  activeModes: ReadonlySet<KeyMode>,
  taken: ReadonlySet<string> = NO_KEYS,
): readonly KeyBinding[] {
  const live = bindings.filter((binding) => {
    const mode = bindingMode(binding)
    return mode ? activeModes.has(mode) : !taken.has(keyId(binding))
  })
  return live.length === bindings.length ? bindings : live
}

/**
 * One scope's definitions with the bindings that apply now (`liveBindingsFor`): the same array
 * when no definition has a mode binding, else each definition whose bindings change copied. What
 * `applyKeymap` hands the matchers and printers.
 */
export function keyModeDefinitions<D extends KeyedDefinition>(
  definitions: readonly D[],
  activeModes: ReadonlySet<KeyMode>,
): readonly D[] {
  if (!definitions.some((definition) => bindingsOf(definition).some(bindingMode)))
    return definitions
  /** Each key an active mode binding holds, with the actions holding it. */
  const held = new Map<string, Set<string>>()
  for (const definition of definitions)
    for (const binding of bindingsOf(definition)) {
      const mode = bindingMode(binding)
      if (!mode || !activeModes.has(mode)) continue
      const id = keyId(binding)
      held.set(id, (held.get(id) ?? new Set()).add(definition.id))
    }
  return definitions.map((definition) => {
    const own = bindingsOf(definition)
    const taken = new Set(
      [...held].flatMap(([id, holders]) =>
        [...holders].some((holder) => holder !== definition.id) ? [id] : [],
      ),
    )
    const live = liveBindingsFor(own, activeModes, taken)
    return live === own ? definition : { ...definition, bindings: live }
  })
}
