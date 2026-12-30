import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox, PdfPoint } from '../../../integrations/pdf'
import type { InspectEvidence, InspectItem, InspectResult } from '../../drawing-index/inspect-types'
import type { InspectWindow } from './inspect-tool'

export interface InspectRefinements {
  excludedIds: string[]
  viewId?: string
  realMmPerPaperMm?: number | null
  tagId?: string
  outline?: readonly Point2[]
}
export interface InspectSessionEntry {
  id: string
  window: InspectWindow
  result: InspectResult | null
  loading: boolean
  error: string | null
  pinned: boolean
  refinements: InspectRefinements
  visible: boolean
  /** Where the card was moved by its grip, screen px from its place beside the window. */
  cardOffset?: PdfPoint
}
export interface InspectSessionSnapshot {
  entries: readonly InspectSessionEntry[]
  activeId: string | null
  compare: readonly InspectItem[]
  evidence: InspectEvidence | null
}
export type InspectLoader = (
  window: InspectWindow,
  refinements: InspectRefinements,
) => Promise<InspectResult>

/** Per-presentation transient history. Generations reject results of replaced/refined windows. */
export class InspectSession {
  private snapshot: InspectSessionSnapshot = {
    entries: [],
    activeId: null,
    compare: [],
    evidence: null,
  }
  private listeners = new Set<() => void>()
  private requests = new Map<string, number>()
  private seen = new Set<string>()
  private serial = 0
  private alive = true
  constructor(private loader: InspectLoader) {}
  getSnapshot = (): InspectSessionSnapshot => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  setLoader(loader: InspectLoader) {
    this.loader = loader
  }
  private publish(patch: Partial<InspectSessionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }
  private entry(id: string) {
    return this.snapshot.entries.find((entry) => entry.id === id)
  }
  private patch(id: string, patch: Partial<InspectSessionEntry>) {
    this.publish({
      entries: this.snapshot.entries.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry,
      ),
    })
  }
  private async read(id: string) {
    const entry = this.entry(id)
    if (!entry || !this.alive) return
    const request = ++this.serial
    this.requests.set(id, request)
    this.patch(id, { loading: true, error: null })
    try {
      const result = await this.loader(entry.window, entry.refinements)
      if (!this.alive || this.requests.get(id) !== request || !this.entry(id)) return
      this.patch(id, { result, loading: false, error: null })
    } catch (error) {
      if (!this.alive || this.requests.get(id) !== request || !this.entry(id)) return
      this.patch(id, {
        loading: false,
        error: error instanceof Error ? error.message : 'Inspection could not be read.',
      })
    }
  }
  sync(windows: readonly InspectWindow[]) {
    if (!windows.length) {
      if (this.snapshot.entries.some((entry) => entry.visible && !entry.pinned))
        this.publish({
          entries: this.snapshot.entries.map((entry) => ({ ...entry, visible: entry.pinned })),
          activeId: null,
          evidence: null,
        })
      else if (this.snapshot.evidence) this.publish({ evidence: null })
      return
    }
    for (const window of windows) {
      // A window back in the tool (Outline on a card that outlived its run) is already an entry.
      if (this.seen.has(window.id) || this.entry(window.id)) continue
      this.seen.add(window.id)
      const retained = this.snapshot.entries.map((entry) => ({
        ...entry,
        visible: entry.pinned || (window.additive && entry.visible),
      }))
      const entry: InspectSessionEntry = {
        id: window.id,
        window,
        result: null,
        loading: true,
        error: null,
        pinned: false,
        refinements: { excludedIds: [] },
        visible: true,
      }
      const entries = [...retained, entry]
      // Keep the current and pinned entries; evict oldest ordinary history first.
      while (entries.length > 20) {
        const at = entries.findIndex((candidate) => !candidate.pinned && candidate.id !== entry.id)
        if (at < 0) break
        this.requests.delete(entries[at].id)
        entries.splice(at, 1)
      }
      this.publish({ entries, activeId: entry.id, evidence: null })
      void this.read(entry.id)
    }
    this.seen = new Set(windows.map((window) => window.id))
  }
  close = (id: string) => {
    this.patch(id, { visible: false, pinned: false })
    if (this.snapshot.activeId === id) this.publish({ activeId: null, evidence: null })
  }
  pin = (id: string) => {
    const entry = this.entry(id)
    if (!entry) return
    if (
      !entry.pinned &&
      this.snapshot.entries.filter((candidate) => candidate.pinned).length >= 6
    ) {
      const oldest = this.snapshot.entries.find((candidate) => candidate.pinned)
      if (oldest) this.patch(oldest.id, { pinned: false, visible: false })
    }
    this.patch(id, { pinned: !entry.pinned, visible: true })
  }
  openHistory = (id: string) => {
    if (!this.entry(id)) return
    this.publish({
      entries: this.snapshot.entries.map((entry) => ({
        ...entry,
        visible: entry.pinned || entry.id === id,
      })),
      activeId: id,
      evidence: null,
    })
  }
  moveCard = (id: string, cardOffset: PdfPoint) => this.patch(id, { cardOffset })
  setEvidence = (evidence: InspectEvidence | null) => {
    if (this.snapshot.evidence !== evidence) this.publish({ evidence })
  }
  compareItem = (item: InspectItem) => {
    const current = this.snapshot.compare
    const existing = current.some(
      (candidate) =>
        candidate.id === item.id && candidate.evidence.documentId === item.evidence.documentId,
    )
    this.publish({
      compare: existing
        ? current.filter(
            (candidate) =>
              candidate !==
              current.find(
                (other) =>
                  other.id === item.id && other.evidence.documentId === item.evidence.documentId,
              ),
          )
        : [...current.slice(-1), item],
    })
  }
  refine = (id: string, patch: Partial<InspectRefinements>) => {
    const entry = this.entry(id)
    if (!entry) return
    this.patch(id, { refinements: { ...entry.refinements, ...patch } })
    void this.read(id)
  }
  exclude = (id: string, itemId: string) => {
    const entry = this.entry(id)
    if (entry)
      this.refine(id, { excludedIds: [...new Set([...entry.refinements.excludedIds, itemId])] })
  }
  resize = (id: string, boxMm: PdfBox) => {
    const entry = this.entry(id)
    if (!entry) return
    this.patch(id, {
      window: { ...entry.window, boxMm, point: undefined },
      refinements: { ...entry.refinements, excludedIds: [] },
    })
    void this.read(id)
  }
  cycle = (id: string) => {
    const entry = this.entry(id)
    if (!entry?.result?.items.length) return
    const items = entry.result.items
    this.patch(id, { result: { ...entry.result, items: [...items.slice(1), items[0]] } })
    this.setEvidence(items[1 % items.length].evidence)
  }
  refresh = (id: string) => {
    void this.read(id)
  }
  dispose() {
    this.alive = false
    this.requests.clear()
    this.listeners.clear()
  }
  activate() {
    const restart = !this.alive
    this.alive = true
    if (restart)
      for (const entry of this.snapshot.entries) if (entry.loading) void this.read(entry.id)
  }
}

/**
 * The loader may close over current stores; loader changes alone never reread a window. `windows`
 * null leaves the cards as they are (cards that outlive a held run, `inspect-hold.ts`).
 */
export function useInspectSession(
  documentId: string,
  windows: readonly InspectWindow[] | null,
  loader: InspectLoader,
) {
  const ref = useRef<{ documentId: string; session: InspectSession } | null>(null)
  if (!ref.current || ref.current.documentId !== documentId) {
    ref.current?.session.dispose()
    ref.current = { documentId, session: new InspectSession(loader) }
  }
  const session = ref.current.session
  session.setLoader(loader)
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  useEffect(() => {
    session.activate()
    return () => session.dispose()
  }, [session])
  useEffect(() => {
    if (windows) session.sync(windows)
  }, [session, windows])
  return { ...snapshot, session }
}
