/**
 * Search and Reveal on the ribbon (replacing the menu reveal of the Help search): where a found
 * command lives, as the text Search shows ("View › Graphics", or File, Settings, Help), and a
 * request that shows it there. A reveal opens the tab (expanding a collapsed ribbon), opens the
 * group's list when the entry is list-only, and outlines the button or row for `RIBBON_REVEAL_MS`.
 *
 * The Ribbon component honours a request through `useRibbonReveal(app)`:
 * - on a new request (`serial` changes) with a `ribbon` target it shows `target.tab` (a contextual
 *   tab too) and, when `target.listOnly`, opens the list of `target.group`; it neither saves a
 *   contextual tab nor undoes the expansion afterwards;
 * - it marks what can be outlined: `data-ribbon-tab="<tab id>"` on each tab,
 *   `data-ribbon-group="<group id>"` on each group (its frame, buttons and name),
 *   `data-ribbon-action="<action id>"` on each button (each variant of a split button's menu as
 *   well) and on each row of a group's list; the workspace tile, which holds File, and the settings
 *   tile carry `data-ribbon-home="file"` and `data-ribbon-home="settings"` (Help is in the settings
 *   tile, M5).
 *
 * The outline itself is this module's (`outlineRibbonTarget`, run by `requestRibbonReveal`): it
 * waits a few frames for the element to be drawn, then sets `data-ribbon-revealed` and
 * `RIBBON_REVEAL_CLASSES` on the first visible match, the action's element, else its group's, else
 * its tab, and takes them off after `RIBBON_REVEAL_MS`.
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { RibbonHome } from '../../actions/registry'
import {
  type RibbonTabModel,
  ribbonLocation,
  ribbonLocationPath,
  ribbonModel,
} from '../../actions/ribbon-places'
import {
  type RibbonAppKind,
  type RibbonPreferenceStore,
  ribbonPreferenceStore,
} from '../../../ui/ribbon-preference'
import { type DeviceLayout, useDeviceLayout } from '../../../ui/lib/device-layout'
import type { LentRibbon } from './contracts'
import { actionsOnDevice } from './device-actions'
import { useKeptShape } from '../stable-shape'

/** How long the revealed button or row stays outlined (M9: 2 s). */
export const RIBBON_REVEAL_MS = 2000
/** How many frames the outline waits for its element (the tab switch and the list opening). */
const REVEAL_FRAMES = 30

/** The outline of a revealed element: the selection blue of the old menu reveal, as a ring. */
export const RIBBON_REVEAL_CLASSES = ['ring-2', 'ring-info', 'ring-offset-1', 'animate-pulse']

/** What Search names an entry living outside the tabs (M5, WTF1: File is the workspace tile). */
export const RIBBON_HOME_LABELS: Readonly<Record<RibbonHome, string>> = {
  file: 'File',
  settings: 'Settings',
  help: 'Help',
}

/** Where a reveal points: a ribbon place, or File (the workspace tile) or the settings tile. */
export type RibbonRevealTarget =
  | {
      kind: 'ribbon'
      tab: string
      group: string
      /** A row of the group's list only: the list opens (M9). */
      listOnly: boolean
      /** The list section's heading of a list-only row under one. */
      section?: string
      /** The tab is a contextual tab (R10): shown, never saved as the open tab. */
      contextual: boolean
    }
  | { kind: 'home'; home: RibbonHome }

/** A found command's place, as Search shows it and Reveal uses it. */
export interface SearchPlace {
  /** `View › Graphics`, `File`, `Settings` or `Help`. */
  path: string
  target: RibbonRevealTarget
}

/**
 * The place of action `id` (M9): its ribbon place in `model` as `Tab › Group`, else its `home`;
 * undefined when it has neither (an action not yet placed, or on a contextual tab not shown).
 */
export function searchPlace(
  model: readonly RibbonTabModel<unknown>[],
  id: string,
  home?: RibbonHome,
): SearchPlace | undefined {
  const location = ribbonLocation(model, id)
  if (location) {
    const contextual = model.find((tab) => tab.id === location.tab)?.contextual ?? false
    return {
      path: ribbonLocationPath(location),
      target: {
        kind: 'ribbon',
        tab: location.tab,
        group: location.group,
        listOnly: location.listOnly,
        ...(location.section !== undefined ? { section: location.section } : {}),
        contextual,
      },
    }
  }
  if (home) return { path: RIBBON_HOME_LABELS[home], target: { kind: 'home', home } }
  return undefined
}

/** One reveal: which app's ribbon, which action, where. `serial` grows with every request. */
export interface RibbonRevealRequest {
  app: RibbonAppKind
  actionId: string
  target: RibbonRevealTarget
  serial: number
}

/** The pending reveal of this browser tab: set by a request, cleared after `RIBBON_REVEAL_MS`. */
export class RibbonRevealStore {
  private value: RibbonRevealRequest | null = null
  private serial = 0
  private readonly listeners = new Set<() => void>()

  readonly current = (): RibbonRevealRequest | null => this.value

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Sets the request; the new one, with its serial. */
  readonly set = (request: Omit<RibbonRevealRequest, 'serial'>): RibbonRevealRequest => {
    this.serial += 1
    this.value = { ...request, serial: this.serial }
    this.emit()
    return this.value
  }

  /** Clears the request `serial` (a later one stays). */
  readonly clear = (serial: number) => {
    if (this.value?.serial !== serial) return
    this.value = null
    this.emit()
  }

  private emit() {
    for (const listener of this.listeners) listener()
  }
}

let shared: RibbonRevealStore | undefined

/** The reveal store of this browser tab; made on first use. */
export function ribbonRevealStore(): RibbonRevealStore {
  shared ??= new RibbonRevealStore()
  return shared
}

/** A value inside a quoted attribute selector. */
const quoted = (value: string) => value.replace(/["\\]/g, '\\$&')

/** The selectors tried for a request's outline, first match wins (action, group, tab, home). */
export function ribbonRevealSelectors(request: Pick<RibbonRevealRequest, 'actionId' | 'target'>) {
  const id = quoted(request.actionId)
  const { target } = request
  // Help's entries live in the settings tile's menu (M5).
  if (target.kind === 'home')
    return [`[data-ribbon-home="${target.home === 'file' ? 'file' : 'settings'}"]`]
  const tab = quoted(target.tab)
  const group = quoted(target.group)
  return [
    `[data-ribbon-action="${id}"]`,
    `[data-ribbon-group="${group}"]`,
    `[data-ribbon-tab="${tab}"]`,
  ]
}

const visible = (element: Element) => element.getClientRects().length > 0

/** The first visible element of the first selector matching one. */
function revealElement(root: ParentNode, selectors: readonly string[]): HTMLElement | undefined {
  for (const selector of selectors) {
    const found = Array.from(root.querySelectorAll<HTMLElement>(selector)).find(visible)
    if (found) return found
  }
  return undefined
}

export interface OutlineScheduler {
  frame: (run: () => void) => number
  cancelFrame: (handle: number) => void
  timeout: (run: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void
}

const browserScheduler: OutlineScheduler = {
  frame: (run) => requestAnimationFrame(run),
  cancelFrame: (handle) => cancelAnimationFrame(handle),
  timeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle),
}

/**
 * Outlines the request's element for `RIBBON_REVEAL_MS` (M9), waiting up to `REVEAL_FRAMES`
 * frames for the ribbon to draw it; returns a cancel that takes the outline off at once.
 */
export function outlineRibbonTarget(
  request: Pick<RibbonRevealRequest, 'actionId' | 'target'>,
  root: ParentNode = document,
  schedule: OutlineScheduler = browserScheduler,
): () => void {
  const selectors = ribbonRevealSelectors(request)
  // A list-only row is drawn once its list (and submenu) opens: its group is only the last resort.
  const late = request.target.kind === 'ribbon' && request.target.listOnly
  let frames = 0
  let frame: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let outlined: HTMLElement | undefined
  const remove = () => {
    if (!outlined) return
    outlined.removeAttribute('data-ribbon-revealed')
    outlined.classList.remove(...RIBBON_REVEAL_CLASSES)
    outlined = undefined
  }
  const attempt = () => {
    frame = undefined
    const waiting = late && frames < REVEAL_FRAMES - 1
    const element = revealElement(root, waiting ? selectors.slice(0, 1) : selectors)
    if (!element) {
      if (++frames < REVEAL_FRAMES) frame = schedule.frame(attempt)
      return
    }
    outlined = element
    element.setAttribute('data-ribbon-revealed', '')
    element.classList.add(...RIBBON_REVEAL_CLASSES)
    element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    timer = schedule.timeout(remove, RIBBON_REVEAL_MS)
  }
  frame = schedule.frame(attempt)
  return () => {
    if (frame !== undefined) schedule.cancelFrame(frame)
    if (timer !== undefined) schedule.clearTimeout(timer)
    remove()
  }
}

export interface RevealOptions {
  store?: RibbonRevealStore
  preferences?: Pick<RibbonPreferenceStore, 'setCollapsed' | 'setTab'>
  /** Runs the outline (default `outlineRibbonTarget` on the document); null: none (tests). */
  outline?: ((request: RibbonRevealRequest) => () => void) | null
  timeout?: (run: () => void, ms: number) => unknown
}

let cancelOutline: (() => void) | undefined

/**
 * Reveals action `actionId` at `target` on `app`'s ribbon (M9): expands a collapsed ribbon and
 * opens the tab through the preference store (an app tab only; a contextual tab is never saved,
 * R10), sets the request the Ribbon follows (`useRibbonReveal`), outlines the element and clears
 * the request after `RIBBON_REVEAL_MS`. A new reveal replaces the one before.
 */
export function requestRibbonReveal(
  app: RibbonAppKind,
  actionId: string,
  target: RibbonRevealTarget,
  options: RevealOptions = {},
): RibbonRevealRequest {
  const store = options.store ?? ribbonRevealStore()
  const preferences = options.preferences ?? ribbonPreferenceStore()
  if (target.kind === 'ribbon') {
    preferences.setCollapsed(false)
    if (!target.contextual) preferences.setTab(app, target.tab)
  }
  const request = store.set({ app, actionId, target })
  const outline =
    options.outline === undefined
      ? (r: RibbonRevealRequest) => outlineRibbonTarget(r)
      : options.outline
  if (outline) {
    cancelOutline?.()
    cancelOutline = outline(request)
  }
  const timeout = options.timeout ?? ((run, ms) => setTimeout(run, ms))
  timeout(() => store.clear(request.serial), RIBBON_REVEAL_MS)
  return request
}

/** The pending reveal on `app`'s ribbon (null: none), following changes: what the Ribbon opens. */
export function useRibbonReveal(
  app: RibbonAppKind | undefined,
  store: RibbonRevealStore = ribbonRevealStore(),
): RibbonRevealRequest | null {
  const request = useSyncExternalStore(store.subscribe, store.current, store.current)
  return request && request.app === app ? request : null
}

/**
 * The search words of a found command's place (M9): its path's parts (`View › Graphics` gives
 * `View` and `Graphics`), for the ⌘K palette's `keywords`, so typing a tab or group finds what it
 * holds. None without a place.
 */
export const searchPlaceKeywords = (place: SearchPlace | undefined): string[] =>
  place
    ? place.path
        .split('›')
        .map((part) => part.trim())
        .filter(Boolean)
    : []

/** What Search reads of a lent ribbon: each found action's place, and its reveal. */
export interface RibbonSearch {
  /** The action's place (`Tab › Group`, File, Settings, Help); undefined: not placed yet. */
  placeOf: (id: string) => SearchPlace | undefined
  /** Reveals the action on the ribbon (M9); false when it has no place. */
  reveal: (id: string) => boolean
}

/** Search over `ribbon` (the app's lent ribbon) as `device` shows it; none without one. */
export function ribbonSearch(
  ribbon: LentRibbon | undefined,
  device: DeviceLayout,
): RibbonSearch | undefined {
  if (!ribbon) return undefined
  const model = ribbonModel(actionsOnDevice(ribbon.actions, device), ribbon)
  const homes = new Map(
    ribbon.actions.menu.flatMap((action) =>
      action.home ? [[action.id, action.home] as const] : [],
    ),
  )
  const places = new Map<string, SearchPlace | undefined>()
  const placeOf = (id: string) => {
    if (!places.has(id)) places.set(id, searchPlace(model, id, homes.get(id)))
    return places.get(id)
  }
  return {
    placeOf,
    reveal: (id) => {
      const place = placeOf(id)
      if (!place) return false
      requestRibbonReveal(ribbon.app, id, place.target)
      return true
    },
  }
}

/**
 * `ribbonSearch` kept while what it reads is the same: the app, and its tabs and actions as long as
 * they read the same (`useKeptShape`; the app lends new ones on every render).
 */
export function useRibbonSearch(ribbon: LentRibbon | undefined): RibbonSearch | undefined {
  const app = ribbon?.app
  const tabs = useKeptShape(ribbon?.tabs)
  const actions = useKeptShape(ribbon?.actions)
  const device = useDeviceLayout()
  return useMemo(
    () => (app && tabs && actions ? ribbonSearch({ app, tabs, actions }, device) : undefined),
    [app, tabs, actions, device],
  )
}
