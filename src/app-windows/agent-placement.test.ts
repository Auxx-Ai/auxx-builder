import { describe, expect, it } from 'vitest'
import { agentOpenTarget, agentPlacer } from './agent-placement'
import type {
  DocumentWindowHost,
  DocumentWindowPlacement,
  DocumentWindowSummary,
} from './document-window-host'

function fakeHost(placement: DocumentWindowPlacement, registered = true) {
  const opened: unknown[] = []
  const host = {
    windowId: 'w1',
    openInNewWindow: async (target: unknown) => {
      opened.push(target)
      return placement
    },
    onWindowsChanged(listener: (windows: readonly DocumentWindowSummary[]) => void) {
      listener(registered ? [{ windowId: 'w1', title: 'A', current: true }] : [])
      return () => {}
    },
  } as unknown as DocumentWindowHost
  return { host, opened }
}

describe('agent opens in document windows (DW-4)', () => {
  it('says where the open went for this window', async () => {
    const target = agentOpenTarget('pdf', 'lib-1')
    expect(target).toEqual({ kind: 'document', libraryId: 'lib-1', documentKind: 'pdf' })
    expect(agentOpenTarget('project', 'p1')).toEqual({ kind: 'project', projectId: 'p1' })
    expect(await agentPlacer(fakeHost({ kind: 'new', windowId: 'w2' }).host).place(target)).toBe(
      'elsewhere',
    )
    expect(
      await agentPlacer(fakeHost({ kind: 'existing', windowId: 'w2' }).host).place(target),
    ).toBe('existing')
    expect(await agentPlacer(fakeHost({ kind: 'reuse', windowId: 'w1' }).host).place(target)).toBe(
      'here',
    )
  })

  it('places nothing without a registry or in the hidden window', async () => {
    const target = agentOpenTarget('design', 'lib-1')
    expect(await agentPlacer(null).place(target)).toBeNull()
    const hidden = fakeHost({ kind: 'new', windowId: 'w2' }, false)
    expect(await agentPlacer(hidden.host).place(target)).toBeNull()
    expect(hidden.opened).toEqual([])
  })
})
