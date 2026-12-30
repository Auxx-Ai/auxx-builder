import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  publishWindowDocuments,
  subscribeWindowDocuments,
  windowDocuments,
} from '../../app-windows/window-documents'
import type { AuxxDesktopWindows } from './bridge-types'
import {
  desktopDocumentWindows,
  recentProjectsReport,
  reportRecentProjects,
  reportWindowState,
  windowStateOf,
} from './window-state'

const releases: (() => void)[] = []
afterEach(() => {
  for (const release of releases.splice(0)) release()
})

function fakeWindows(): AuxxDesktopWindows & { reports: unknown[] } {
  const reports: unknown[] = []
  return {
    reports,
    windowId: 'w2',
    report: (state) => void reports.push(state),
    setTitle: vi.fn(),
    open: vi.fn(async () => ({ kind: 'new' as const, windowId: 'w3' })),
    newWindow: vi.fn(),
    close: vi.fn(),
    focus: vi.fn(),
    list: async () => [{ windowId: 'w2', title: 'A', current: true }],
    onChanged: () => () => {},
    claimFile: async () => ({ granted: true as const }),
    releaseFile: vi.fn(),
    onOpenTarget: () => () => {},
  }
}

describe('the window state reported to the registry (DW-1)', () => {
  it('lists every app’s documents once with their files; a project counts; empty only on Home', () => {
    releases.push(
      publishWindowDocuments('pdf', [
        { libraryId: 'p1', kind: 'pdf' },
        { libraryId: 'a', kind: 'pdf' },
      ]),
      publishWindowDocuments('design', [{ libraryId: 'a', kind: 'design' }]),
    )
    expect(windowDocuments().map((document) => document.libraryId)).toEqual(['p1', 'a'])
    const files: Record<string, string> = { a: '/x/A.pdf', p1: '/x/P.auxx' }
    expect(
      windowStateOf({
        projectId: 'p1',
        workspaceId: 'personal',
        documents: windowDocuments(),
        filePathOf: (id) => files[id],
      }),
    ).toEqual({
      projectId: 'p1',
      workspaceId: 'personal',
      empty: false,
      documents: [
        { kind: 'pdf', libraryId: 'p1', filePath: '/x/P.auxx' },
        { kind: 'pdf', libraryId: 'a', filePath: '/x/A.pdf' },
      ],
    })
    expect(
      windowStateOf({ projectId: null, workspaceId: null, documents: [], filePathOf: () => null }),
    ).toEqual({ documents: [], empty: true })
  })

  it('names the focused tab’s document (DW-3)', () => {
    expect(
      windowStateOf({
        projectId: null,
        workspaceId: null,
        documents: [{ libraryId: 'a', kind: 'pdf' }],
        activeDocumentId: 'a',
        filePathOf: () => null,
      }),
    ).toEqual({ documents: [{ kind: 'pdf', libraryId: 'a' }], empty: false, activeDocumentId: 'a' })
  })

  it('reports at once, after changes once per burst, and never the same state twice', async () => {
    const bridge = fakeWindows()
    const host = desktopDocumentWindows(bridge, '?auxxWindow=w2&auxxOpen=%2Fa.pdf')
    expect(host.windowId).toBe('w2')
    expect(host.start).toEqual({ kind: 'file', path: '/a.pdf' })
    let project: string | null = null
    const projectListeners = new Set<() => void>()
    const stop = reportWindowState(host, {
      projectId: {
        get: () => project,
        subscribe: (listener) => {
          projectListeners.add(listener)
          return () => projectListeners.delete(listener)
        },
      },
      workspaceId: { get: () => 'personal', subscribe: () => () => {} },
      documents: { get: windowDocuments, subscribe: subscribeWindowDocuments },
      files: { pathOf: () => null, subscribe: () => () => {} },
    })
    expect(bridge.reports).toEqual([{ documents: [], empty: true, workspaceId: 'personal' }])
    project = 'p9'
    for (const listener of projectListeners) listener()
    releases.push(publishWindowDocuments('pdf', [{ libraryId: 'd', kind: 'pdf' }]))
    await Promise.resolve()
    expect(bridge.reports).toHaveLength(2)
    expect(bridge.reports[1]).toMatchObject({ projectId: 'p9', empty: false })
    // Nothing changed: no report.
    for (const listener of projectListeners) listener()
    await Promise.resolve()
    expect(bridge.reports).toHaveLength(2)
    stop()
  })
})

describe('recent projects for the native menus (DW-5)', () => {
  const entries = [
    { id: 'p1', kind: 'project', name: 'Mission Bay', trashed: false },
    { id: 'p2', kind: 'project', name: 'Gone', trashed: true },
    { id: 'd1', kind: 'design', name: 'A design', trashed: false },
    { id: 'p3', kind: 'project', name: '100 Main St', trashed: false },
  ]

  it('names the recent ids from the library, leaving out gone projects and other kinds', () => {
    expect(recentProjectsReport({ recentIds: ['p3', 'p2', 'd1', 'p9', 'p1'], entries })).toEqual({
      projects: [
        { id: 'p3', name: '100 Main St' },
        { id: 'p1', name: 'Mission Bay' },
      ],
    })
  })

  it('reports at once and once per burst of changes, deduplicated by the host', async () => {
    const bridge = fakeWindows()
    const sent: unknown[] = []
    bridge.reportRecent = (report) => void sent.push(report)
    const host = desktopDocumentWindows(bridge, '')
    let ids = ['p1']
    const listeners = new Set<() => void>()
    const source = <T>(get: () => T) => ({
      get,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    })
    const stop = reportRecentProjects(host, {
      recentIds: source(() => ids),
      entries: source(() => entries),
    })
    releases.push(stop)
    expect(sent).toEqual([{ projects: [{ id: 'p1', name: 'Mission Bay' }] }])
    ids = ['p3', 'p1']
    for (const listener of listeners) listener()
    for (const listener of listeners) listener()
    await Promise.resolve()
    expect(sent).toHaveLength(2)
    // The same list again: not sent.
    for (const listener of listeners) listener()
    await Promise.resolve()
    expect(sent).toHaveLength(2)
  })
})
