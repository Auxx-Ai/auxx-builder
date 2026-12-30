import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  DocumentWindowHost,
  DocumentWindowPlacement,
  DocumentWindowSummary,
  DocumentWindowTarget,
} from '../app-windows/document-window-host'
import { publishWindowDocuments } from '../app-windows/window-documents'
import {
  OPEN_IN_ANOTHER_TAB_TEXT,
  closeTabThenWindow,
  closeWindowOffered,
  installDocumentWindows,
  newWindow,
  newWindowOffered,
  openDocumentWindows,
  openInNewWindow,
  projectRoutePlacement,
  resetDocumentWindowsForTests,
  routeProjectInWindow,
  setWindowTitle,
  windowTargetOf,
  windowTitleText,
} from './document-windows'
import { setShownProject } from './shown-project'

function fakeHost(placement: (target: DocumentWindowTarget) => DocumentWindowPlacement) {
  let targetListener: ((target: DocumentWindowTarget) => void) | null = null
  let windowsListener: ((windows: readonly DocumentWindowSummary[]) => void) | null = null
  const host = {
    windowId: 'w1',
    start: null,
    report: vi.fn(),
    setTitle: vi.fn(),
    openInNewWindow: vi.fn(async (target: DocumentWindowTarget) => {
      const answer = placement(target)
      // The registry sends the target to the window it placed it in, before it answers.
      if (answer.windowId === 'w1') targetListener?.(target)
      return answer
    }),
    newWindow: vi.fn(),
    closeWindow: vi.fn(),
    focusWindow: vi.fn(),
    onWindowsChanged: vi.fn((listener) => {
      windowsListener = listener
      return () => {}
    }),
    claimFile: vi.fn(),
    releaseFile: vi.fn(),
    onOpenTarget: vi.fn((listener) => {
      targetListener = listener
      return () => {}
    }),
  } satisfies DocumentWindowHost
  return {
    host,
    send: (target: DocumentWindowTarget) => targetListener?.(target),
    windows: (list: DocumentWindowSummary[]) => windowsListener?.(list),
  }
}

const shell = () => ({ navigate: vi.fn(), home: vi.fn(), notice: vi.fn(), create: vi.fn() })

const releases: (() => void)[] = []
afterEach(() => {
  resetDocumentWindowsForTests()
  setShownProject(null)
  while (releases.length) releases.pop()!()
})

describe('projectRoutePlacement', () => {
  it('stays here for the shown project, the first route and targets sent here', () => {
    const base = { projectId: 'p1', shownProject: null, firstRoute: false, allowed: false }
    expect(projectRoutePlacement({ ...base, shownProject: 'p1' })).toBe('here')
    expect(projectRoutePlacement({ ...base, firstRoute: true })).toBe('here')
    expect(projectRoutePlacement({ ...base, allowed: true })).toBe('here')
  })
  it('asks the registry for another project or from a loose window', () => {
    const base = { projectId: 'p1', firstRoute: false, allowed: false }
    expect(projectRoutePlacement({ ...base, shownProject: 'p2' })).toBe('ask')
    expect(projectRoutePlacement({ ...base, shownProject: null })).toBe('ask')
  })
})

describe('routeProjectInWindow', () => {
  it('is always here on the web and without windows', async () => {
    expect(await routeProjectInWindow('p1', null, false)).toBe('here')
    installDocumentWindows(
      { kind: 'web', opener: { openTab: vi.fn(), openElsewhere: vi.fn() } },
      shell(),
    )
    expect(await routeProjectInWindow('p1', null, false)).toBe('here')
  })
  it('sends another project from a project window to its window', async () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    installDocumentWindows({ kind: 'desktop', host: fake.host }, shell())
    setShownProject('p2')
    expect(await routeProjectInWindow('p1', { kind: 'pdf', id: 'd1' }, false)).toBe('elsewhere')
    expect(fake.host.openInNewWindow).toHaveBeenCalledWith({
      kind: 'project',
      projectId: 'p1',
      documentId: 'd1',
      documentKind: 'pdf',
    })
  })
  it('opens here when the registry reuses this empty window, without showing it twice', async () => {
    const fake = fakeHost(() => ({ kind: 'reuse', windowId: 'w1' }))
    const s = shell()
    installDocumentWindows({ kind: 'desktop', host: fake.host }, s)
    expect(await routeProjectInWindow('p1', null, false)).toBe('here')
    expect(s.navigate).not.toHaveBeenCalled()
  })
  it('stays on the shown project without asking', async () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    installDocumentWindows({ kind: 'desktop', host: fake.host }, shell())
    setShownProject('p1')
    expect(await routeProjectInWindow('p1', null, false)).toBe('here')
    expect(fake.host.openInNewWindow).not.toHaveBeenCalled()
  })
})

describe('targets sent to this window', () => {
  it('shows a project on its route, entered without asking again', async () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    const s = shell()
    installDocumentWindows({ kind: 'desktop', host: fake.host }, s)
    setShownProject('p9')
    fake.send({ kind: 'project', projectId: 'p1' })
    expect(s.navigate).toHaveBeenCalledWith('/project/p1')
    expect(await routeProjectInWindow('p1', null, false)).toBe('here')
    expect(fake.host.openInNewWindow).not.toHaveBeenCalled()
  })
  it('shows Home, or starts a new document for a create target', () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    const s = shell()
    installDocumentWindows({ kind: 'desktop', host: fake.host }, s)
    fake.send({ kind: 'home' })
    expect(s.home).toHaveBeenCalled()
    fake.send({ kind: 'home', create: 'pdf' } as DocumentWindowTarget)
    expect(s.create).toHaveBeenCalledWith('pdf')
  })
  it('lists the open windows', () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    installDocumentWindows({ kind: 'desktop', host: fake.host }, shell())
    fake.windows([{ windowId: 'w1', title: 'A', current: true }])
    expect(openDocumentWindows()).toEqual([{ windowId: 'w1', title: 'A', current: true }])
  })
})

describe('commands', () => {
  it('are hidden without an install (the embed)', () => {
    expect(newWindowOffered()).toBe(false)
    expect(closeWindowOffered()).toBe(false)
  })
  it('on desktop go through the host', async () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    const s = { ...shell(), projectOf: async () => 'p1' }
    installDocumentWindows({ kind: 'desktop', host: fake.host }, s)
    expect(closeWindowOffered()).toBe(true)
    newWindow()
    expect(fake.host.newWindow).toHaveBeenCalled()
    await openInNewWindow({ kind: 'document', libraryId: 'd1', documentKind: 'pdf' })
    expect(fake.host.openInNewWindow).toHaveBeenCalledWith({
      kind: 'document',
      libraryId: 'd1',
      documentKind: 'pdf',
      projectId: 'p1',
    })
    setWindowTitle('Job')
    setWindowTitle('Job')
    expect(fake.host.setTitle).toHaveBeenCalledTimes(1)
  })
  it('on the web open a browser tab, or say the document is open in another tab', async () => {
    const opener = { openTab: vi.fn(), openElsewhere: vi.fn(async () => false) }
    const s = shell()
    installDocumentWindows({ kind: 'web', opener }, s)
    expect(closeWindowOffered()).toBe(false)
    newWindow()
    expect(opener.openTab).toHaveBeenCalledWith('/')
    await openInNewWindow({ kind: 'project', projectId: 'p1' })
    expect(opener.openTab).toHaveBeenLastCalledWith('/project/p1')
    opener.openElsewhere.mockResolvedValue(true)
    await openInNewWindow({ kind: 'document', libraryId: 'd1', documentKind: 'design' })
    expect(opener.openTab).toHaveBeenCalledTimes(2)
    expect(s.notice).toHaveBeenCalledWith(OPEN_IN_ANOTHER_TAB_TEXT('document'))
  })
})

describe('closeTabThenWindow (DW13)', () => {
  const settle = () => Promise.resolve()
  it('closes the window when the last tab closed', async () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    installDocumentWindows({ kind: 'desktop', host: fake.host }, shell())
    const release = publishWindowDocuments('pdf', [{ libraryId: 'd1', kind: 'pdf' }])
    await closeTabThenWindow(() => release(), settle)
    expect(fake.host.closeWindow).toHaveBeenCalled()
  })
  it('keeps the window while another tab is open, or when nothing closed', async () => {
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    installDocumentWindows({ kind: 'desktop', host: fake.host }, shell())
    releases.push(publishWindowDocuments('design', [{ libraryId: 'g1', kind: 'design' }]))
    const release = publishWindowDocuments('pdf', [{ libraryId: 'd1', kind: 'pdf' }])
    await closeTabThenWindow(() => release(), settle)
    await closeTabThenWindow(() => {}, settle)
    expect(fake.host.closeWindow).not.toHaveBeenCalled()
  })
  it('closes an empty window at once, and never on the web', async () => {
    const closeTab = vi.fn()
    await closeTabThenWindow(closeTab, settle)
    expect(closeTab).toHaveBeenCalled()
    const fake = fakeHost(() => ({ kind: 'new', windowId: 'w2' }))
    installDocumentWindows({ kind: 'desktop', host: fake.host }, shell())
    await closeTabThenWindow(null, settle)
    expect(fake.host.closeWindow).toHaveBeenCalled()
  })
})

describe('titles and targets', () => {
  it('names the project, the loose document, or the sheet tab in its project', () => {
    expect(windowTitleText({ project: 'Job', document: 'Plan.pdf', projectSheet: false })).toBe(
      'Job',
    )
    expect(windowTitleText({ project: 'Job', document: 'A-101', projectSheet: true })).toBe(
      'A-101 — Job',
    )
    expect(windowTitleText({ project: null, document: 'Plan.pdf', projectSheet: false })).toBe(
      'Plan.pdf',
    )
    expect(windowTitleText({ project: null, document: null, projectSheet: false })).toBe('')
  })
  it('makes window targets of library kinds', () => {
    expect(windowTargetOf('project', 'p1')).toEqual({ kind: 'project', projectId: 'p1' })
    expect(windowTargetOf('cost-book', 'b1')).toEqual({
      kind: 'document',
      libraryId: 'b1',
      documentKind: 'cost-book',
    })
    expect(windowTargetOf('template', 't1')).toBeNull()
  })
})
