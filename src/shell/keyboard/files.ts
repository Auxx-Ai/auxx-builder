/**
 * Keymap files: export and import of our own `.auxxkeys` file and import of Revit's
 * `KeyboardShortcuts.xml`.
 *
 * - **`.auxxkeys`** is `{ format: 'auxx-keys', version: 1, preset?, rows }`: the preset and only
 *   the changed rows, by row id (`move`, `builder:duplicate-item`), with this device's override
 *   rows over the saved ones (the keymap in effect here). Reading is atomic: a file that is not
 *   JSON, not ours, newer, or holds one entry that is not a binding is refused whole
 *   (`KeymapFileError`) and nothing changes. Row ids no app knows are kept and listed.
 * - **Revit XML**: every `<ShortcutItem CommandName CommandId Shortcuts Paths/>` found through
 *   `preset-commands.ts` (CommandId first, name fallback); its `#`-separated shortcuts go onto the
 *   builder's row of the action. Skipped, each with a reason: shortcuts of three letters or more
 *   (KB5), reserved keys (KB6), keys taken by Typing or a tool, unreadable keys, a key another
 *   command of the file has already (*same as …*), and commands with no Auxx equivalent.
 *
 * Both imports return a preview first (`KeymapImportPreview`: the rows each mode changes and the
 * skipped shortcuts) and write only on `apply(mode)`, one preference write:
 *
 * - **Replace all** (`replace`): the file's keymap becomes the saved one (device overrides stay).
 *   A Revit file starts from the Revit preset, each command it names gets its Revit keys first
 *   and Auxx's after, and a key another builder command has moves to the file's command (the
 *   file wins).
 * - **Add to mine** (`merge`): the file's keys are added after each row's own, the preset stays
 *   mine, and a key one of my commands has stays mine (skipped as *taken*).
 */
import { bindingId, type KeyBinding, RESERVED_KEYS, reservedKey } from '../actions/keys'
import { type PreferenceStore, preferenceStore } from '../preferences/store'
import {
  type AppKeyScope,
  appRowId,
  GLOBAL_COMMANDS,
  type KeyboardBindings,
  type KeyboardPresetId,
  type KeyboardRows,
  validateKeyBinding,
} from './bindings'
import {
  type KeyboardRow,
  type KeyboardState,
  keyboardRows,
  keyboardState,
  normalizeRecordedBinding,
  recordBinding,
  replaceClash,
  rowActions,
  rowIdOf,
  writeKeyboardState,
  writeRow,
} from './editing'
import { desiredBindingsOf, keymapLayers, sameBindings } from './resolve'
import { parseRevitShortcut, revitCommandFor } from './preset-commands'
import { type KeyRowDefinition, type KeyTables, loadKeyTables } from './tables'

export const AUXX_KEYS_FORMAT = 'auxx-keys'
export const AUXX_KEYS_VERSION = 1
export const AUXX_KEYS_FILE_NAME = 'keyboard-shortcuts.auxxkeys'
const AUXX_KEYS_MIME = 'application/json'

/** The `.auxxkeys` file as written. */
export interface AuxxKeysFile {
  readonly format: typeof AUXX_KEYS_FORMAT
  readonly version: typeof AUXX_KEYS_VERSION
  readonly preset: KeyboardPresetId
  readonly rows: KeyboardRows
}

/** Why a file is refused whole. */
export type KeymapFileErrorReason =
  | 'not-json'
  | 'not-auxx-keys'
  | 'newer-version'
  | 'bad-preset'
  | 'bad-rows'
  | 'not-revit'

const ERROR_MESSAGES: Readonly<Record<KeymapFileErrorReason, string>> = {
  'not-json': 'The file is not a keyboard shortcuts file (it is not JSON).',
  'not-auxx-keys': 'The file is not an Auxx keyboard shortcuts file.',
  'newer-version': 'The file was written by a newer version of Auxx.',
  'bad-preset': 'The file names a keymap Auxx does not know.',
  'bad-rows': 'The file holds a shortcut Auxx cannot read.',
  'not-revit': 'The file is not a Revit KeyboardShortcuts.xml.',
}

/** A refused file: nothing was changed. `message` is for the person. */
export class KeymapFileError extends Error {
  readonly reason: KeymapFileErrorReason
  constructor(reason: KeymapFileErrorReason, detail?: string) {
    super(detail ? `${ERROR_MESSAGES[reason]} (${detail})` : ERROR_MESSAGES[reason])
    this.name = 'KeymapFileError'
    this.reason = reason
  }
}

// ---- Export --------------------------------------------------------------------------------

/** The file for a state: the preset and the saved rows with this device's override rows over them. */
export function auxxKeysFileOf(state: KeyboardState): AuxxKeysFile {
  return {
    format: AUXX_KEYS_FORMAT,
    version: AUXX_KEYS_VERSION,
    preset: state.value.preset ?? 'auxx',
    rows: { ...state.value.rows, ...state.override },
  }
}

/** The file's text. */
export const auxxKeysText = (state: KeyboardState) =>
  `${JSON.stringify(auxxKeysFileOf(state), null, 2)}\n`

/** Export… on the Keyboard page: downloads `keyboard-shortcuts.auxxkeys`. */
export function exportAuxxKeys(store: PreferenceStore = preferenceStore()): void {
  const url = URL.createObjectURL(
    new Blob([auxxKeysText(keyboardState(store))], { type: AUXX_KEYS_MIME }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = AUXX_KEYS_FILE_NAME
  link.click()
  // Revoked after the click has started the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

// ---- Reading .auxxkeys ---------------------------------------------------------------------

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** A `.auxxkeys` text as saved bindings, or a `KeymapFileError` (atomic: one bad entry refuses all). */
export function parseAuxxKeys(text: string): KeyboardBindings {
  let data: unknown
  try {
    data = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    throw new KeymapFileError('not-json')
  }
  if (!isPlainObject(data) || data.format !== AUXX_KEYS_FORMAT)
    throw new KeymapFileError('not-auxx-keys')
  if (typeof data.version !== 'number' || !Number.isInteger(data.version) || data.version < 1)
    throw new KeymapFileError('not-auxx-keys')
  if (data.version > AUXX_KEYS_VERSION) throw new KeymapFileError('newer-version')
  const preset = data.preset ?? 'auxx'
  if (preset !== 'auxx' && preset !== 'revit' && preset !== 'bluebeam')
    throw new KeymapFileError('bad-preset', String(preset))
  if (!isPlainObject(data.rows)) throw new KeymapFileError('bad-rows')
  const rows: Record<string, readonly KeyBinding[]> = {}
  for (const [id, list] of Object.entries(data.rows)) {
    if (id.length === 0 || id.length > 200 || !Array.isArray(list))
      throw new KeymapFileError('bad-rows', id)
    const bindings: KeyBinding[] = []
    for (const entry of list) {
      const binding = validateKeyBinding(entry)
      if (!binding) throw new KeymapFileError('bad-rows', id)
      bindings.push(binding)
    }
    rows[id] = bindings
  }
  return preset === 'auxx' ? { rows } : { preset, rows }
}

// ---- Reading Revit's XML -------------------------------------------------------------------

/** One `ShortcutItem` of Revit's file. */
export interface RevitShortcutItem {
  readonly commandId: string
  readonly commandName: string
  /** The shortcuts as written (`MV`, `Ctrl+Shift+S`); none when the command has no shortcut. */
  readonly shortcuts: readonly string[]
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

const decodeXml = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === '#')
      return String.fromCodePoint(
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10),
      )
    return XML_ENTITIES[entity.toLowerCase()] ?? whole
  })

/** The `ShortcutItem`s of a `KeyboardShortcuts.xml`, or a `KeymapFileError`. */
export function parseRevitShortcutsXml(text: string): RevitShortcutItem[] {
  const xml = text.replace(/^﻿/, '')
  if (!/<Shortcuts[\s>/]/.test(xml)) throw new KeymapFileError('not-revit')
  const items: RevitShortcutItem[] = []
  for (const match of xml.matchAll(/<ShortcutItem\b([^>]*?)\/?>/g)) {
    const attributes: Record<string, string> = {}
    for (const attribute of (match[1] ?? '').matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g))
      attributes[attribute[1]!] = decodeXml(attribute[3] ?? attribute[4] ?? '')
    const commandId = attributes.CommandId ?? ''
    const commandName = attributes.CommandName ?? ''
    if (!commandId && !commandName) continue
    const shortcuts = (attributes.Shortcuts ?? '')
      .split('#')
      .map((shortcut) => shortcut.trim())
      .filter((shortcut) => shortcut.length > 0)
    items.push({ commandId, commandName, shortcuts })
  }
  return items
}

// ---- The preview ---------------------------------------------------------------------------

export type KeymapImportMode = 'replace' | 'merge'

/** Why a shortcut of the file was not taken. */
export type KeymapSkipReason =
  /** No Auxx command is the file's command (Revit), or the row id is unknown (never skipped: kept). */
  | 'no-command'
  /** Three letters or more (KB5). */
  | 'three-letters'
  /** A reserved key (KB6). */
  | 'reserved'
  /** Shift with a letter alone, Space, Tab, Enter: taken by typing or a running tool (KB1). */
  | 'tool-key'
  /** Not a key Auxx can read. */
  | 'unreadable'
  /** Another command of the file has it already: `sameAs` names it. */
  | 'same-as'
  /** Add to mine: one of my commands has it (`owner`); mine wins. */
  | 'taken'

/** A skipped shortcut of the report. */
export interface KeymapSkipped {
  /** As the file writes it (`EOD`, `Ctrl+S`; `.auxxkeys` printed as a binding id). */
  readonly shortcut: string
  /** The file's command (Revit's CommandName, or the `.auxxkeys` row id). */
  readonly command: string
  readonly reason: KeymapSkipReason
  /** `same-as`: the file's command that has it first. */
  readonly sameAs?: string
  /** `taken`: the label of my command that has it. */
  readonly owner?: string
  /** `reserved`: what the key is kept for. */
  readonly reservedFor?: string
}

/** A row the import changes. */
export interface KeymapImportChange {
  readonly rowId: string
  readonly label: string
  readonly apps: readonly AppKeyScope[]
  /** The row's keys before and after (what its chips show). */
  readonly before: readonly KeyBinding[]
  readonly after: readonly KeyBinding[]
}

/** What one mode would do. */
export interface KeymapImportPlan {
  readonly state: KeyboardState
  readonly changes: readonly KeymapImportChange[]
  /** The file's skipped shortcuts and, for Add to mine, the ones kept mine. */
  readonly skipped: readonly KeymapSkipped[]
}

/** The preview the Import dialog shows; nothing is written before `apply`. */
export interface KeymapImportPreview {
  readonly source: 'auxxkeys' | 'revit'
  /** The file's preset (`.auxxkeys`), or `revit`. */
  readonly preset: KeyboardPresetId
  /** Replace all: the rows changed and the skipped shortcuts. */
  readonly changes: readonly KeymapImportChange[]
  readonly skipped: readonly KeymapSkipped[]
  /** Add to mine. */
  readonly merge: {
    readonly changes: readonly KeymapImportChange[]
    readonly skipped: readonly KeymapSkipped[]
  }
  /** `.auxxkeys` row ids no app knows: kept in the saved rows, listed. */
  readonly unknownRows: readonly string[]
  /** The plan of a mode (against the state the preview was made from). */
  plan(mode: KeymapImportMode): KeymapImportPlan
  /** Writes the mode's result in one preference write (re-planned on the store's current state). */
  apply(mode: KeymapImportMode): void
}

const rowKey = (row: KeyboardRow) => {
  const scope = row.apps[0]
  return scope ? `${scope}:${row.actionIds[scope]}` : row.id
}

/** The rows whose keys differ between two states, matched by action (a split row lists both sides). */
export function keymapChanges(
  tables: KeyTables,
  before: KeyboardState,
  after: KeyboardState,
): KeymapImportChange[] {
  const beforeRows = keyboardRows(tables, before)
  const byAction = new Map<string, KeyboardRow>()
  for (const row of beforeRows)
    for (const scope of row.apps) byAction.set(`${scope}:${row.actionIds[scope]}`, row)
  const changes: KeymapImportChange[] = []
  for (const row of keyboardRows(tables, after)) {
    const previous = byAction.get(rowKey(row))?.desired ?? []
    if (sameBindings(previous, row.desired)) continue
    changes.push({
      rowId: row.id,
      label: row.label,
      apps: row.apps,
      before: previous,
      after: row.desired,
    })
  }
  return changes
}

const shownBinding = (binding: KeyBinding) =>
  'chord' in binding
    ? binding.chord.toUpperCase()
    : [
        binding.mod ? 'Ctrl' : '',
        binding.alt ? 'Alt' : '',
        binding.shift ? 'Shift' : '',
        binding.key.length === 1 ? binding.key.toUpperCase() : binding.key,
      ]
        .filter(Boolean)
        .join('+')

/** Adds keys after a row's own (Add to mine); a key one of my commands has stays mine. */
function addKeys(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  keys: readonly { binding: KeyBinding; shortcut: string; command: string }[],
  skipped: KeymapSkipped[],
): KeyboardState {
  let current = state
  for (const { binding, shortcut, command } of keys) {
    const result = recordBinding(tables, current, rowId, 'append', binding)
    if (result.status === 'ok') current = result.state
    else if (result.status === 'clash') {
      if (result.owner !== rowId)
        skipped.push({ shortcut, command, reason: 'taken', owner: result.ownerLabel })
    } else if (result.status === 'reserved')
      skipped.push({ shortcut, command, reason: 'reserved', reservedFor: result.reservedFor })
    else skipped.push({ shortcut, command, reason: 'tool-key' })
  }
  return current
}

/** The rows an action edits in a state (a linked command's row, or each side once split). */
const targetRowIds = (tables: KeyTables, state: KeyboardState, fileRowId: string): string[] => [
  ...new Set(
    rowActions(tables, fileRowId).map(({ scope, definition }) =>
      rowIdOf(tables, state, scope, definition),
    ),
  ),
]

// ---- .auxxkeys plans -----------------------------------------------------------------------

/** What importing a parsed `.auxxkeys` would do in each mode. */
export function planAuxxKeysImport(
  tables: KeyTables,
  mine: KeyboardState,
  file: KeyboardBindings,
  mode: KeymapImportMode,
): KeymapImportPlan & { unknownRows: string[] } {
  const unknownRows = Object.keys(file.rows).filter((id) => rowActions(tables, id).length === 0)
  if (mode === 'replace') {
    const state: KeyboardState = { value: file, override: mine.override }
    return { state, changes: keymapChanges(tables, mine, state), skipped: [], unknownRows }
  }
  const skipped: KeymapSkipped[] = []
  let state = mine
  for (const [fileRowId, list] of Object.entries(file.rows)) {
    if (unknownRows.includes(fileRowId)) {
      if (!Object.hasOwn(state.value.rows, fileRowId))
        state = {
          ...state,
          value: { ...state.value, rows: { ...state.value.rows, [fileRowId]: list } },
        }
      continue
    }
    const keys = list.map((binding) => ({
      binding,
      shortcut: shownBinding(binding),
      command: fileRowId,
    }))
    for (const rowId of targetRowIds(tables, state, fileRowId))
      state = addKeys(tables, state, rowId, keys, skipped)
  }
  return { state, changes: keymapChanges(tables, mine, state), skipped, unknownRows }
}

// ---- Revit plans ---------------------------------------------------------------------------

/** A builder action with the keys the Revit file gives it, in the file's order. */
interface RevitAssignment {
  readonly definition: KeyRowDefinition
  readonly keys: { binding: KeyBinding; shortcut: string; command: string }[]
}

const RESERVED_OWNERS = new Set(RESERVED_KEYS.flatMap((reserved) => reserved.owner ?? []))

/** The Revit file read against the builder's table: keys per action and the skipped shortcuts. */
export function readRevitItems(
  tables: KeyTables,
  items: readonly RevitShortcutItem[],
): { assignments: RevitAssignment[]; skipped: KeymapSkipped[] } {
  const builder = tables.builder ?? []
  const byId = new Map(builder.map((definition) => [definition.id, definition]))
  const assignments = new Map<string, RevitAssignment>()
  const claimed = new Map<string, { action: string; command: string }>()
  const skipped: KeymapSkipped[] = []
  for (const item of items) {
    const command = item.commandName || item.commandId
    const entry = revitCommandFor(item.commandId, item.commandName)
    const definition = entry ? byId.get(entry.action) : undefined
    if (definition?.command && RESERVED_OWNERS.has(definition.command)) {
      // Undo, the clipboard, Save, Close: their keys are fixed (KB6).
      for (const shortcut of item.shortcuts)
        skipped.push({ shortcut, command, reason: 'reserved', reservedFor: definition.command })
      continue
    }
    if (definition && !assignments.has(definition.id))
      assignments.set(definition.id, { definition, keys: [] })
    for (const shortcut of item.shortcuts) {
      if (!definition) {
        skipped.push({ shortcut, command, reason: 'no-command' })
        continue
      }
      const parsed = parseRevitShortcut(shortcut)
      if ('problem' in parsed) {
        skipped.push({ shortcut, command, reason: parsed.problem })
        continue
      }
      const reserved = reservedKey(parsed.binding)
      if (reserved) {
        skipped.push({ shortcut, command, reason: 'reserved', reservedFor: reserved.why })
        continue
      }
      const normalized = normalizeRecordedBinding(parsed.binding)
      if ('reason' in normalized) {
        skipped.push({
          shortcut,
          command,
          reason: normalized.reason === 'three-letters' ? 'three-letters' : 'tool-key',
        })
        continue
      }
      const binding = normalized.binding
      const id = bindingId(binding)
      const holder = claimed.get(id)
      if (holder && holder.action !== definition.id) {
        skipped.push({ shortcut, command, reason: 'same-as', sameAs: holder.command })
        continue
      }
      if (holder) continue // the same action again (Zoom to Fit and Zoom All to Fit)
      claimed.set(id, { action: definition.id, command })
      assignments.get(definition.id)!.keys.push({ binding, shortcut, command })
    }
  }
  return { assignments: [...assignments.values()], skipped }
}

const revitRowId = (definition: KeyRowDefinition) =>
  definition.command && GLOBAL_COMMANDS.has(definition.command)
    ? definition.command
    : appRowId('builder', definition.id)

/** What importing a parsed Revit file would do in each mode. */
export function planRevitImport(
  tables: KeyTables,
  mine: KeyboardState,
  items: readonly RevitShortcutItem[],
  mode: KeymapImportMode,
): KeymapImportPlan {
  const { assignments, skipped } = readRevitItems(tables, items)
  if (mode === 'merge') {
    const own = [...skipped]
    let state = mine
    for (const { definition, keys } of assignments) {
      if (keys.length === 0) continue
      const rowId = rowIdOf(tables, state, 'builder', definition)
      state = addKeys(tables, state, rowId, keys, own)
    }
    return { state, changes: keymapChanges(tables, mine, state), skipped: own }
  }
  // Replace all: the Revit preset, each named command its Revit keys first (taken from any other
  // builder command), Auxx's own after where still free.
  let state: KeyboardState = { value: { preset: 'revit', rows: {} }, override: mine.override }
  for (const { definition } of assignments)
    state = writeRow(tables, state, revitRowId(definition), [])
  for (const { definition, keys } of assignments)
    for (const { binding } of keys) {
      const result = replaceClash(tables, state, revitRowId(definition), 'append', binding)
      if (result.status === 'ok') state = result.state
    }
  for (const { definition } of assignments)
    for (const binding of definition.bindings ?? []) {
      const result = recordBinding(tables, state, revitRowId(definition), 'append', binding)
      if (result.status === 'ok') state = result.state
    }
  // A builder side of a linked command that ends as it would be without its row is dropped, so
  // Move (`MV` in both) stays one Builder & PDF row.
  for (const { definition } of assignments) {
    const rowId = revitRowId(definition)
    if (!definition.command || rowId === definition.command) continue
    const rows = { ...state.value.rows }
    delete rows[rowId]
    const without: KeyboardState = { ...state, value: { ...state.value, rows } }
    const sameAs = (candidate: KeyboardState) =>
      desiredBindingsOf('builder', definition, keymapLayers(candidate.value, tables, {}))
    if (sameBindings(sameAs(state), sameAs(without))) state = without
  }
  return { state, changes: keymapChanges(tables, mine, state), skipped }
}

// ---- Files ---------------------------------------------------------------------------------

/** What the import functions read: a `File`, or anything with its `arrayBuffer` or `text`. */
export type KeymapFileInput = Blob | { text(): Promise<string> }

/** The file's text: UTF-8, or UTF-16 with its byte order mark (Revit on Windows). */
async function readText(file: KeymapFileInput): Promise<string> {
  if (!('arrayBuffer' in file)) return file.text()
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

/** Where the imports read and write; the app's store and tables by default (tests pass their own). */
export interface KeymapImportOptions {
  readonly store?: PreferenceStore
  readonly tables?: KeyTables
}

function previewOf(
  source: 'auxxkeys' | 'revit',
  preset: KeyboardPresetId,
  store: PreferenceStore,
  planFor: (mine: KeyboardState, mode: KeymapImportMode) => KeymapImportPlan,
  unknownRows: readonly string[],
): KeymapImportPreview {
  const mine = keyboardState(store)
  const replace = planFor(mine, 'replace')
  const merge = planFor(mine, 'merge')
  return {
    source,
    preset,
    changes: replace.changes,
    skipped: replace.skipped,
    merge: { changes: merge.changes, skipped: merge.skipped },
    unknownRows,
    plan: (mode) => (mode === 'replace' ? replace : merge),
    apply: (mode) => writeKeyboardState(store, planFor(keyboardState(store), mode).state),
  }
}

/** Import… of a `.auxxkeys`: the preview, or a `KeymapFileError` (nothing changed). */
export async function importAuxxKeysFile(
  file: KeymapFileInput,
  options: KeymapImportOptions = {},
): Promise<KeymapImportPreview> {
  const parsed = parseAuxxKeys(await readText(file))
  const store = options.store ?? preferenceStore()
  const tables = options.tables ?? (await loadKeyTables())
  const unknownRows = Object.keys(parsed.rows).filter((id) => rowActions(tables, id).length === 0)
  return previewOf(
    'auxxkeys',
    parsed.preset ?? 'auxx',
    store,
    (mine, mode) => planAuxxKeysImport(tables, mine, parsed, mode),
    unknownRows,
  )
}

/** Import… of Revit's `KeyboardShortcuts.xml`: the preview, or a `KeymapFileError`. */
export async function importRevitXmlFile(
  file: KeymapFileInput,
  options: KeymapImportOptions = {},
): Promise<KeymapImportPreview> {
  const items = parseRevitShortcutsXml(await readText(file))
  const store = options.store ?? preferenceStore()
  const tables = options.tables ?? (await loadKeyTables())
  return previewOf(
    'revit',
    'revit',
    store,
    (mine, mode) => planRevitImport(tables, mine, items, mode),
    [],
  )
}
