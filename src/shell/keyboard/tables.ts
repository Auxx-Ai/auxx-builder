/**
 * The apps' action tables as the keyboard layer reads them. The shell may not import the apps
 * (`pnpm boundaries`, `shell-only-shared`), so each app hands its table in: at startup with
 * `useAppKeymap` (`./use-keymap.ts`), which also resolves its keymap; and, for the Keyboard page
 * that lists every app's commands while only one app is loaded, through a loader the app layer
 * registers (`src/app/keyboard-tables.ts`), awaited by `loadKeyTables`.
 *
 * Pure; no React.
 */
import type { KeyBinding, KeyedDefinition } from '../actions/keys'
import type { AppKeyScope } from './bindings'

/** What the keyboard layer reads of an action definition (`ActionDefinition`). */
export interface KeyRowDefinition extends KeyedDefinition {
  readonly bindings?: readonly KeyBinding[]
  readonly command?: string
  readonly keyContext?: string
  readonly label?: unknown
  readonly menu?: string
  readonly toolbar?: { readonly tab?: string; readonly group?: string; readonly label?: unknown }
  readonly ribbon?: { readonly tab: string; readonly group: string; readonly section?: string }
  readonly home?: string
  /** `false`: no row on the Keyboard page (`ActionDefinition.keyRow`). */
  readonly keyRow?: false
}

/** One app's table. */
export interface KeyTable {
  readonly scope: AppKeyScope
  readonly definitions: readonly KeyRowDefinition[]
}

/** The tables the keyboard layer knows, by scope. */
export type KeyTables = Readonly<Partial<Record<AppKeyScope, readonly KeyRowDefinition[]>>>

const tables = new Map<AppKeyScope, readonly KeyRowDefinition[]>()
const loaders = new Map<AppKeyScope, () => Promise<readonly KeyRowDefinition[]>>()
const listeners = new Set<() => void>()

/** An app's table (the same array again is no change). */
export function registerKeyTable(
  scope: AppKeyScope,
  definitions: readonly KeyRowDefinition[],
): void {
  if (tables.get(scope) === definitions) return
  tables.set(scope, definitions)
  for (const listener of [...listeners]) listener()
}

/** How to load an app's table when it is not loaded yet (the app layer's; the embed has none). */
export function registerKeyTableLoader(
  scope: AppKeyScope,
  load: () => Promise<readonly KeyRowDefinition[]>,
): void {
  loaders.set(scope, load)
}

/** The tables registered so far. */
export function keyTables(): KeyTables {
  return Object.fromEntries(tables)
}

/** Every app's table: the registered ones, the others loaded through their loaders. */
export async function loadKeyTables(): Promise<KeyTables> {
  await Promise.all(
    [...loaders].map(async ([scope, load]) => {
      if (!tables.has(scope)) registerKeyTable(scope, await load())
    }),
  )
  return keyTables()
}

/** Listens to new tables; returns the stop. */
export function subscribeKeyTables(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * A fixed row of keys or a gesture that is no action (Space + drag, middle-button drag, Tab
 * cycling): read-only at the Keyboard page's foot under **Mouse and tool keys**. The keys as the
 * help tables write them (`⌘ / Ctrl K`, `Space + drag / middle-button drag`).
 */
export interface KeyGestureRow {
  readonly keys: string
  readonly text: string
}

const gestures = new Map<AppKeyScope, () => readonly KeyGestureRow[]>()

/** An app's fixed rows, read when the page draws them (they may follow a preference). */
export function registerKeyGestures(
  scope: AppKeyScope,
  rows: () => readonly KeyGestureRow[],
): void {
  gestures.set(scope, rows)
}

/** An app's fixed rows (none before its table is loaded). */
export const keyGestures = (scope: AppKeyScope): readonly KeyGestureRow[] =>
  gestures.get(scope)?.() ?? []

/** Tests only. */
export function resetKeyTablesForTests(): void {
  tables.clear()
  loaders.clear()
  gestures.clear()
}
