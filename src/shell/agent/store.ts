/**
 * The Agent panel's state for the tab (in-app agent plan, IA23, IA26, IA20): one panel, open or
 * not, docked or floating, on the conversation list or one conversation, with the chips waiting
 * for the next message. Outside React (an external store), so the rail button, the menu bar
 * button, the chord, View › Agent, right-click › Ask agent about this and the panel itself all
 * read and change the same state.
 *
 * Docking back is two steps: `dockAgentPanel` asks for it (`motion: 'dock'`), the panel tweens the
 * floating card to the rail slot and then calls `finishAgentDock`, which makes it docked. Popping
 * out is one step (`motion: 'pop'` while the morph runs, cleared by `finishAgentMotion`).
 */
import { useSyncExternalStore } from 'react'
import type { FloatingPlacement } from '../../ui/floating-panel-placement'
import { agentAvailability, agentHost } from './host'
import type { AgentCanvasTarget, AgentContextChip, AgentHost, AgentMode } from './types'

/** The document the person is on (the shell publishes it, `setAgentWorkspace`). */
export interface AgentWorkspace {
  /** The project shown; null outside a project (loose conversations, IA20). */
  projectId: string | null
  projectName?: string
  document: { id: string; kind: string; name: string } | null
}

export type AgentPanelView = { kind: 'list'; all: boolean } | { kind: 'conversation'; id: string }

export interface AgentPanelState {
  open: boolean
  placement: 'docked' | 'floating'
  /** The motion running between placements: the pop-out morph, the dock-back tween. */
  motion: 'none' | 'pop' | 'dock'
  view: AgentPanelView
  /** Chips added for the next message (a selection, a picture, files; IA10). */
  chips: readonly AgentContextChip[]
  /** The document whose chip the person removed (it stays off until the document changes). */
  hiddenDocumentChip: string | null
  /** Raised by the menu bar button while floating: the card bobs to show where it is. */
  attention: number
  /** A new conversation is being created. */
  creating: boolean
  workspace: AgentWorkspace
}

const INITIAL: AgentPanelState = {
  open: false,
  placement: 'docked',
  motion: 'none',
  view: { kind: 'list', all: false },
  chips: [],
  hiddenDocumentChip: null,
  attention: 0,
  creating: false,
  workspace: { projectId: null, document: null },
}

let state: AgentPanelState = INITIAL
const listeners = new Set<() => void>()

function set(change: Partial<AgentPanelState>): void {
  state = { ...state, ...change }
  for (const listener of [...listeners]) listener()
}

export function agentPanelState(): AgentPanelState {
  return state
}

export function subscribeAgentPanel(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAgentPanel(): AgentPanelState {
  return useSyncExternalStore(subscribeAgentPanel, agentPanelState, agentPanelState)
}

/** Back to the start (tests). */
export function resetAgentPanel(): void {
  state = INITIAL
  lastStarted = null
  for (const listener of [...listeners]) listener()
}

/**
 * Opens the panel where it is: docked (beside the rail in a project, at the workspace's left edge
 * outside one), or, while floating, the floating window draws attention to itself.
 */
export function openAgentPanel(): void {
  if (agentAvailability().state === 'off') return
  if (state.open && state.placement === 'floating') {
    set({ attention: state.attention + 1 })
    return
  }
  set({ open: true })
}

/** × in either placement: closes; the next open is docked. */
export function closeAgentPanel(): void {
  set({ open: false, placement: 'docked', motion: 'none' })
}

/**
 * The rail's ✦, the chord `AI` and View › Agent: docked and open closes; floating docks back;
 * closed opens docked.
 */
export function toggleAgentPanel(): void {
  if (!state.open) openAgentPanel()
  else if (state.placement === 'floating') dockAgentPanel()
  else closeAgentPanel()
}

/** ↗: pops the docked panel out into the floating window (the morph runs, `motion: 'pop'`). */
export function popOutAgentPanel(): void {
  if (!state.open || state.placement === 'floating') return
  set({ placement: 'floating', motion: 'pop' })
}

/** ↙: asks the floating window to dock back; the panel tweens, then `finishAgentDock`. */
export function dockAgentPanel(): void {
  if (!state.open || state.placement !== 'floating' || state.motion === 'dock') return
  set({ motion: 'dock' })
}

/** The dock tween ended (or there is none): the panel is docked. */
export function finishAgentDock(): void {
  if (state.motion !== 'dock') return
  set({ placement: 'docked', motion: 'none' })
}

/** The pop-out morph ended. */
export function finishAgentMotion(): void {
  if (state.motion === 'pop') set({ motion: 'none' })
}

/** The shell's document and project, read for the document chip and new conversations. */
export function setAgentWorkspace(workspace: AgentWorkspace): void {
  const before = state.workspace
  if (
    before.projectId === workspace.projectId &&
    before.projectName === workspace.projectName &&
    before.document?.id === workspace.document?.id &&
    before.document?.name === workspace.document?.name
  )
    return
  // IA20: the list follows the project; an open conversation keeps its own document context.
  const projectChanged = before.projectId !== workspace.projectId
  set({
    workspace,
    ...(before.document?.id !== workspace.document?.id && { hiddenDocumentChip: null }),
    ...(projectChanged && state.view.kind === 'list' && { view: { kind: 'list', all: false } }),
  })
}

export function showAgentList(all = state.view.kind === 'list' && state.view.all): void {
  set({ view: { kind: 'list', all } })
}

export function showAgentConversation(id: string): void {
  set({ view: { kind: 'conversation', id } })
}

/** The document chip: the document the person is on, unless they removed it. */
export function documentChip(current: AgentPanelState = state): AgentContextChip | null {
  const document = current.workspace.document
  if (!document || current.hiddenDocumentChip === document.id) return null
  return {
    id: `document:${document.id}`,
    kind: 'document',
    label: document.name,
    data: { documentId: document.id, kind: document.kind },
  }
}

/** The chips the next message carries: the document's, then the ones added. */
export function composerChips(current: AgentPanelState = state): AgentContextChip[] {
  const chip = documentChip(current)
  return chip ? [chip, ...current.chips] : [...current.chips]
}

export function addAgentChip(chip: AgentContextChip): void {
  set({ chips: [...state.chips.filter((entry) => entry.id !== chip.id), chip] })
}

export function removeAgentChip(id: string): void {
  const document = state.workspace.document
  if (document && id === `document:${document.id}`) set({ hiddenDocumentChip: document.id })
  else set({ chips: state.chips.filter((chip) => chip.id !== id) })
}

/** After a message is sent: the added chips go (the document's stays). */
export function clearAgentChips(): void {
  set({ chips: [] })
}

/** The conversation `startAgentConversation` made last, where; reused while it has no messages. */
let lastStarted: {
  host: AgentHost
  id: string
  projectId: string | null
  documentId: string | null
} | null = null

/** The last conversation started on the same host, project and document, while still empty. */
function emptyStarted(host: AgentHost, workspace: AgentWorkspace): string | null {
  if (
    !lastStarted ||
    lastStarted.host !== host ||
    lastStarted.projectId !== workspace.projectId ||
    lastStarted.documentId !== (workspace.document?.id ?? null)
  )
    return null
  return host.transport.open(lastStarted.id).getSnapshot().messages.length ? null : lastStarted.id
}

/**
 * New conversation: created in the shown project on the document the person is on, with the
 * default model and Edit (IA12), then opened. Does nothing until the agent is ready. While the
 * last one started here has no messages yet, that one opens again instead of another.
 */
export async function startAgentConversation(mode: AgentMode = 'edit'): Promise<string | null> {
  const host = agentHost()
  const availability = agentAvailability()
  if (!host || availability.state !== 'ready' || state.creating) return null
  const empty = emptyStarted(host, state.workspace)
  if (empty) {
    set({ view: { kind: 'conversation', id: empty } })
    return empty
  }
  set({ creating: true })
  try {
    const { workspace } = state
    const summary = await host.transport.create({
      projectId: workspace.projectId,
      documentId: workspace.document?.id ?? null,
      ...(workspace.document && { documentName: workspace.document.name }),
      mode,
      modelId: availability.defaultModelId,
    })
    lastStarted = {
      host,
      id: summary.id,
      projectId: workspace.projectId,
      documentId: workspace.document?.id ?? null,
    }
    set({ creating: false, view: { kind: 'conversation', id: summary.id } })
    return summary.id
  } catch (error) {
    set({ creating: false })
    throw error
  }
}

/**
 * Deletes the person's conversations `ids` (the list's ⋯ › Delete and its bar). An open one goes
 * back to the list.
 */
export async function deleteAgentConversations(ids: readonly string[]): Promise<void> {
  const host = agentHost()
  if (!host || !ids.length) return
  if (lastStarted && ids.includes(lastStarted.id)) lastStarted = null
  if (state.view.kind === 'conversation' && ids.includes(state.view.id))
    set({ view: { kind: 'list', all: false } })
  await host.transport.delete(ids)
}

/**
 * Right-click › Ask agent about this (IA-5 fills the selection's details): opens the panel with the
 * selection as a chip, on the open conversation or a new one.
 */
export function askAgentAbout(chip: AgentContextChip): void {
  if (agentAvailability().state === 'off') return
  addAgentChip(chip)
  openAgentPanel()
  if (state.view.kind === 'list' && agentAvailability().state === 'ready')
    void startAgentConversation().catch(() => {
      /* the list stays; the chip waits for the next conversation */
    })
}

/**
 * The floating window's place (a corner or fractions of the window) and, once resized, its height
 * and width in px, remembered per person (IA26, FLT27).
 */
export interface AgentFloatSaved {
  placement: FloatingPlacement
  height?: number
  width?: number
}

/** What was saved before places became fractions (FLT27), in window px. */
export interface AgentFloatPixels {
  x: number
  y: number
  height?: number
  width?: number
}

const positionKey = (personId: string) => `auxx:agent-float:${personId}`
const dockWidthKey = (personId: string) => `auxx:agent-dock-width:${personId}`

const FLOATING_CORNERS: readonly unknown[] = ['tl', 'tr', 'bl', 'br']

/**
 * The person's saved place. One saved in pixels goes through `fromPixels` (it needs the window and
 * the size) and is written back as fractions, so nobody loses their place (FLT27).
 */
export function savedAgentFloat(
  personId: string,
  fromPixels: (pixels: AgentFloatPixels) => FloatingPlacement,
): AgentFloatSaved | null {
  try {
    const raw = globalThis.localStorage?.getItem(positionKey(personId))
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<AgentFloatPixels> & Partial<FloatingPlacement>
    const size = {
      ...(typeof value.height === 'number' && { height: value.height }),
      ...(typeof value.width === 'number' && { width: value.width }),
    }
    if (typeof value.x === 'number' && typeof value.y === 'number') {
      const saved = { placement: fromPixels({ x: value.x, y: value.y, ...size }), ...size }
      saveAgentFloat(personId, saved)
      return saved
    }
    if (FLOATING_CORNERS.includes(value.corner))
      return { placement: { corner: value.corner ?? null, position: null }, ...size }
    const position = value.position
    if (typeof position?.x === 'number' && typeof position.y === 'number')
      return { placement: { corner: null, position: { x: position.x, y: position.y } }, ...size }
    return null
  } catch {
    return null
  }
}

export function saveAgentFloat(personId: string, saved: AgentFloatSaved): void {
  const { placement, ...size } = saved
  try {
    globalThis.localStorage?.setItem(
      positionKey(personId),
      JSON.stringify({ corner: placement.corner, position: placement.position, ...size }),
    )
  } catch {
    /* not remembered: storage is full or blocked */
  }
}

/** The docked panel's width once resized by its right edge, remembered per person. */
export function savedAgentDockWidth(personId: string): number | null {
  try {
    const value = Number(globalThis.localStorage?.getItem(dockWidthKey(personId)) ?? '')
    return value > 0 && Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

export function saveAgentDockWidth(personId: string, width: number): void {
  try {
    globalThis.localStorage?.setItem(dockWidthKey(personId), String(width))
  } catch {
    /* not remembered: storage is full or blocked */
  }
}

/** The person whose window position is kept ("anyone" before the account is known). */
export function agentPersonId(): string {
  const availability = agentAvailability()
  return availability.state === 'off' ? 'anyone' : (availability.personId ?? 'anyone')
}

/**
 * Show on canvas (a tool card's button; IA-5's "Show me"): the app showing `target.documentId`
 * listens and moves its view to the items. The button shows only while an app listens.
 */
type ShowListener = (target: AgentCanvasTarget) => boolean
const showListeners = new Set<ShowListener>()

export function onAgentShowRequest(listener: ShowListener): () => void {
  showListeners.add(listener)
  return () => showListeners.delete(listener)
}

export function agentCanShow(): boolean {
  return showListeners.size > 0
}

/** Asks the apps to show `target`; true when one did. */
export function requestAgentShow(target: AgentCanvasTarget): boolean {
  for (const listener of [...showListeners]) if (listener(target)) return true
  return false
}
