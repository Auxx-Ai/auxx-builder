import { describe, expect, it, vi } from 'vitest'
import {
  AGENT_CHANGES_DISMISSED_KEPT,
  AGENT_CHANGES_DISMISSED_STORAGE_KEY,
  agentChangesSummary,
  cloudAgentChangesView,
  isDismissed,
  type LocalAgentChangesLike,
  localAgentChangesSource,
  localAgentChangesView,
  rememberDismissed,
} from './agent-changes'
import { onAboutRequest, requestAbout } from './about'

const step = (n: number, status = 'saved', total = 1) => ({
  step: n,
  at: `2026-10-19T10:0${n}:00.000Z`,
  tool: n % 2 ? 'create_wall' : 'set_properties',
  label: `Step ${n}`,
  input: `{"n":${n}}`,
  changes: { total },
  status,
})

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  }
}

const LOCAL: LocalAgentChangesLike = {
  documentId: 'est-1',
  before: { revisionId: 'r0', body: { lines: [] } },
  steps: [
    {
      index: 2,
      at: '2026-10-19T10:02:00.000Z',
      tool: 'add_lines',
      label: 'Add',
      input: '',
      changes: { total: 3 },
    },
    {
      index: 1,
      at: '2026-10-19T10:01:00.000Z',
      tool: 'add_lines',
      label: 'First',
      input: '',
      changes: {},
    },
    {
      index: 3,
      at: '2026-10-19T11:00:00.000Z',
      tool: 'set_lines',
      label: 'Set',
      input: '',
      changes: { total: 1 },
    },
  ],
  bursts: [
    { author: 'Claude', firstStep: 1, lastStep: 2 },
    { author: 'Codex', firstStep: 3, lastStep: 3 },
  ],
}

describe('agent changes while closed (HL-8)', () => {
  it('shows the saved steps of a cloud document’s bursts, oldest first', () => {
    const view = cloudAgentChangesView('doc-1', {
      revision: 5,
      bursts: [
        { id: 'b2', client: 'Claude', revision: 5, steps: [step(3), step(4, 'conflict')] },
        { id: 'b1', client: 'Claude', revision: 3, steps: [step(1, 'saved', 2), step(2)] },
      ],
    })
    expect(view).toMatchObject({
      documentKey: 'cloud:doc-1',
      changeKey: 'revision:5',
      clients: ['Claude'],
      revisionText: 'revision 5',
    })
    expect(view?.steps.map((each) => [each.key, each.label, each.changes, each.client])).toEqual([
      ['1', 'Step 1', 2, 'Claude'],
      ['2', 'Step 2', 1, 'Claude'],
      ['3', 'Step 3', 1, 'Claude'],
    ])
    expect(agentChangesSummary(view!)).toBe('Claude · 3 edits · revision 5')
  })

  it('shows nothing when no step was saved', () => {
    expect(
      cloudAgentChangesView('doc-1', {
        revision: 2,
        bursts: [{ id: 'b', client: 'Claude', revision: 2, steps: [step(1, 'reverted')] }],
      }),
    ).toBeNull()
  })

  it('reads a local record with each step’s author', () => {
    const view = localAgentChangesView(LOCAL)!
    expect(view.documentKey).toBe('local:est-1')
    expect(view.changeKey).toBe('step:3')
    expect(view.revisionText).toBeNull()
    expect(view.steps.map((each) => [each.label, each.client, each.changes])).toEqual([
      ['First', 'Claude', null],
      ['Add', 'Claude', 3],
      ['Set', 'Codex', 1],
    ])
    expect(agentChangesSummary(view)).toBe('Claude, Codex · 3 edits')
    expect(localAgentChangesView({ ...LOCAL, steps: [] })).toBeNull()
  })

  it('restores a local document from the copy before the burst, then forgets the record', async () => {
    let record: LocalAgentChangesLike | null = LOCAL
    const restoreBody = vi.fn(async () => {})
    const source = localAgentChangesSource({
      documentId: 'est-1',
      read: async () => record,
      restoreBody,
      clear: async () => {
        record = null
      },
    })
    expect(source.id).toBe('local:est-1')
    expect((await source.read())?.steps).toHaveLength(3)
    await source.restore!()
    expect(restoreBody).toHaveBeenCalledWith(LOCAL.before)
    expect(await source.read()).toBeNull()
    await expect(source.restore!()).rejects.toThrow('nothing to restore')
  })

  it('forgets a local record when dismissed', async () => {
    const clear = vi.fn(async () => {})
    const source = localAgentChangesSource({
      documentId: 'est-1',
      read: async () => LOCAL,
      restoreBody: async () => {},
      clear,
    })
    await source.dismissed!()
    expect(clear).toHaveBeenCalledOnce()
  })

  it('remembers a dismissal per document and change', () => {
    const storage = memoryStorage()
    const seen = { documentKey: 'cloud:doc-1', changeKey: 'revision:3' }
    expect(isDismissed(seen, storage)).toBe(false)
    rememberDismissed(seen, storage)
    expect(isDismissed(seen, storage)).toBe(true)
    // Newer changes of the same document show again; other documents are apart.
    expect(isDismissed({ ...seen, changeKey: 'revision:5' }, storage)).toBe(false)
    expect(isDismissed({ documentKey: 'cloud:doc-2', changeKey: 'revision:3' }, storage)).toBe(
      false,
    )
    rememberDismissed({ ...seen, changeKey: 'revision:5' }, storage)
    expect(isDismissed(seen, storage)).toBe(false)
    expect(isDismissed({ ...seen, changeKey: 'revision:5' }, storage)).toBe(true)
  })

  it('keeps the newest dismissals and reads a damaged memory as empty', () => {
    const storage = memoryStorage()
    for (let n = 0; n <= AGENT_CHANGES_DISMISSED_KEPT; n++)
      rememberDismissed({ documentKey: `cloud:${n}`, changeKey: 'revision:1' }, storage)
    const kept = JSON.parse(storage.values.get(AGENT_CHANGES_DISMISSED_STORAGE_KEY)!)
    expect(Object.keys(kept)).toHaveLength(AGENT_CHANGES_DISMISSED_KEPT)
    expect(isDismissed({ documentKey: 'cloud:0', changeKey: 'revision:1' }, storage)).toBe(false)
    storage.values.set(AGENT_CHANGES_DISMISSED_STORAGE_KEY, '[not json')
    expect(isDismissed({ documentKey: 'cloud:1', changeKey: 'revision:1' }, storage)).toBe(false)
    expect(isDismissed({ documentKey: 'x', changeKey: 'y' }, null)).toBe(false)
  })
})

describe('about', () => {
  describe('About dialog requests', () => {
    it('reaches a listener, and a request made before any listens is kept for the first one', () => {
      requestAbout()
      let opened = 0
      const stop = onAboutRequest(() => opened++)
      expect(opened).toBe(1)
      requestAbout()
      expect(opened).toBe(2)
      stop()
      requestAbout()
      expect(opened).toBe(2)
      // The request made with no listener waits for the next one.
      const stopAgain = onAboutRequest(() => opened++)
      expect(opened).toBe(3)
      stopAgain()
    })
  })
})
