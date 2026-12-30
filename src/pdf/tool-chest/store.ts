/**
 * Where the Tool Chest is kept: `localStorage` `auxx-pdf-tool-chest` v1 (per browser, owner answer
 * 3; it moves to the account once accounts exist), with this tab's memory as the fallback when
 * storage is missing or full. Other tabs' writes arrive through the `storage` event. A stored value
 * this build cannot read is treated as an empty chest and is not overwritten until the next edit.
 * Condition templates a value saved before `TPL-1` still holds are written back unchanged until
 * the move to the library (`src/pdf/template/move.ts`) takes them out.
 */
import { useSyncExternalStore } from 'react'
import { emptyToolChest, PDF_TOOL_CHEST_KEY, parseToolChest, type PdfToolChest } from './model'

/** Storage the chest is written to (tests pass a map). */
export interface ToolChestStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const browserStorage = (): ToolChestStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Reads the chest from storage; empty when absent or unreadable. */
export function readToolChest(storage: ToolChestStorage | null = browserStorage()): PdfToolChest {
  try {
    const text = storage?.getItem(PDF_TOOL_CHEST_KEY)
    if (text) return parseToolChest(JSON.parse(text)) ?? emptyToolChest()
  } catch {
    // Unreadable: empty.
  }
  return emptyToolChest()
}

/** The condition templates a stored value still holds (before the move), or none. */
function unmovedConditionTemplates(storage: ToolChestStorage): unknown[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(PDF_TOOL_CHEST_KEY) ?? 'null')
    const templates = (value as { conditionTemplates?: unknown } | null)?.conditionTemplates
    return Array.isArray(templates) ? templates : []
  } catch {
    return []
  }
}

/** Writes the chest; false when storage refused it (quota, private window). */
export function writeToolChest(
  chest: PdfToolChest,
  storage: ToolChestStorage | null = browserStorage(),
): boolean {
  try {
    if (!storage) return false
    const unmoved = unmovedConditionTemplates(storage)
    const value = { version: chest.version, sets: chest.sets }
    storage.setItem(
      PDF_TOOL_CHEST_KEY,
      JSON.stringify(unmoved.length ? { ...value, conditionTemplates: unmoved } : value),
    )
    return true
  } catch {
    return false
  }
}

/** The chest of this tab, saved on every change and shared with React. */
export interface ToolChestStore {
  get(): PdfToolChest
  /** Replaces the chest and saves it; returns false when it is kept for this tab only. */
  set(chest: PdfToolChest): boolean
  /** Applies an edit (`chest.ts`) to the current chest. */
  update(edit: (chest: PdfToolChest) => PdfToolChest): boolean
  /** Reads the chest from storage again (another tab wrote it). */
  reload(): void
  subscribe(listener: () => void): () => void
}

export function createToolChestStore(
  storage: ToolChestStorage | null = browserStorage(),
): ToolChestStore {
  let current: PdfToolChest | null = null
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const get = () => {
    current ??= readToolChest(storage)
    return current
  }
  const set = (chest: PdfToolChest) => {
    current = chest
    const saved = writeToolChest(chest, storage)
    notify()
    return saved
  }
  return {
    get,
    set,
    update: (edit) => set(edit(get())),
    reload() {
      current = readToolChest(storage)
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let appStore: ToolChestStore | null = null

/** The app's chest (browser storage), with other tabs' writes followed. */
export function pdfToolChestStore(): ToolChestStore {
  if (appStore) return appStore
  const store = createToolChestStore()
  appStore = store
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (event) => {
      if (event.key === PDF_TOOL_CHEST_KEY) store.reload()
    })
  return store
}

/** The chest for React (re-renders on every change). */
export function useToolChest(store: ToolChestStore = pdfToolChestStore()): PdfToolChest {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
