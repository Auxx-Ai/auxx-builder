/**
 * A fake `AgentHost` for development and tests (before the `AgentChat` loop of `IA-3`):
 * conversations kept in memory, answers streamed word by word on a timer, with the cards the panel
 * draws. What the message says picks the script:
 *
 * - anything: a short answer and one read (`get_context`), then one edit (`create_measurement`)
 *   with Undo while in Edit;
 * - "delete": a "Needs your OK" card (Delete pages 12–14) first; Run deletes, Cancel does not;
 * - "long": the run pauses at its step limit (a pause card) before the edit;
 * - "hand off": a sub-agent (Concrete, IA16) runs nested, reads its guide and reports, then the
 *   answer quotes its report;
 * - "team": an estimate as a team: the board fills with an indexer task, two concrete takeoff steps
 *   that run at once and a checker, each going from planned to running to done;
 * - while `controls.hold` is set the answer keeps streaming until `controls.release()` (the tests
 *   that move the panel during a run), a dot at a time;
 * - while `controls.holdAfterTool` is set the run waits after each tool result, nothing streaming,
 *   until `controls.release()` (the typing bubble under the card).
 *
 * Installed by `installDevAgentHost` (`./dev-host.ts`) for `?agent=fake` in development builds and
 * under automation.
 */
import type {
  AgentAvailability,
  AgentConversation,
  AgentConversationScope,
  AgentConversationState,
  AgentConversationSummary,
  AgentExternal,
  AgentHost,
  AgentMessage,
  AgentPart,
  AgentSettingsPage,
} from './types'
import type { AgentBoardRow } from './chat-wire'

/** Runs `run` later (a timer; tests pass a queue they flush). */
export type FakeSchedule = (run: () => void) => void

export interface FakeAgentControls {
  /** Keeps the current answer streaming until `release`. */
  hold: boolean
  /**
   * Holds the run after each tool result until `release`, nothing streaming (the panel's typing
   * bubble while the agent waits on its model).
   */
  holdAfterTool: boolean
  /** Holds the "team" script's board while its two takeoff steps run, until `release`. */
  holdBoard: boolean
  release(): void
  /** The pages `openSettings` was asked for, in order. */
  readonly settingsOpened: AgentSettingsPage[]
}

export interface FakeAgentHost extends AgentHost {
  controls: FakeAgentControls
  setAvailability(next: AgentAvailability): void
}

export const FAKE_READY: AgentAvailability = {
  state: 'ready',
  organization: 'Acme Builders',
  personId: 'person-1',
  admin: true,
  defaultModelId: 'claude-sonnet-5-5',
  month: { spent: 84, cap: 100 },
  models: [
    {
      source: 'org',
      label: 'Acme Builders',
      models: [
        {
          id: 'claude-opus-5-5',
          label: 'Claude Opus 5.5',
          provider: 'Anthropic',
          quality: 'recommended',
        },
        {
          id: 'claude-sonnet-5-5',
          label: 'Claude Sonnet 5.5',
          provider: 'Anthropic',
          quality: 'recommended',
        },
        {
          id: 'claude-haiku-5-5',
          label: 'Claude Haiku 5.5',
          provider: 'Anthropic',
          quality: 'works',
        },
      ],
    },
    {
      source: 'user',
      label: 'Your keys',
      models: [{ id: 'openai-gpt', label: 'GPT (OpenAI)', provider: 'OpenAI', quality: 'works' }],
    },
  ],
}

function external<T>(initial: T): AgentExternal<T> & { set(next: T): void } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

const words = (text: string) => text.split(/(?<= )/)

export function createFakeAgentHost(
  options: {
    availability?: AgentAvailability
    schedule?: FakeSchedule
    /** Milliseconds between two streamed words with the default timer. */
    tickMs?: number
    now?: () => string
  } = {},
): FakeAgentHost {
  const tickMs = options.tickMs ?? 45
  const schedule: FakeSchedule = options.schedule ?? ((run) => void setTimeout(run, tickMs))
  const now = options.now ?? (() => new Date().toISOString())
  const availability = external<AgentAvailability>(options.availability ?? FAKE_READY)
  const running = external(false)
  const summaries = new Map<string, AgentConversationSummary>()
  const lists = new Map<
    string,
    ReturnType<typeof external<readonly AgentConversationSummary[] | null>>
  >()
  const conversations = new Map<string, FakeConversation>()
  const controls: FakeAgentControls = {
    hold: false,
    holdAfterTool: false,
    holdBoard: false,
    release() {
      controls.hold = false
      controls.holdAfterTool = false
      controls.holdBoard = false
    },
    settingsOpened: [],
  }
  const scopeKey = (scope: AgentConversationScope) =>
    scope.kind === 'project' ? `project:${scope.projectId}` : scope.kind
  const inScope = (scope: AgentConversationScope, row: AgentConversationSummary) =>
    scope.kind === 'all' ||
    (scope.kind === 'loose' ? row.projectId === null : row.projectId === scope.projectId)
  const refreshLists = () => {
    const rows = [...summaries.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    for (const [key, list] of lists) {
      const scope: AgentConversationScope = key.startsWith('project:')
        ? { kind: 'project', projectId: key.slice('project:'.length) }
        : { kind: key as 'loose' | 'all' }
      list.set(rows.filter((row) => inScope(scope, row)))
    }
    running.set([...conversations.values()].some((entry) => entry.busy()))
  }
  let ids = 0
  const nextId = (prefix: string) => `${prefix}-${++ids}`

  class FakeConversation implements AgentConversation {
    readonly id: string
    private state: AgentConversationState
    private readonly listeners = new Set<() => void>()
    private stopped = false
    constructor(summary: AgentConversationSummary, mode: AgentConversationState['mode']) {
      this.id = summary.id
      this.state = {
        id: summary.id,
        title: summary.title,
        messages: [],
        status: 'idle',
        mode,
        modelId: null,
        cost: 0,
      }
    }
    busy = () => this.state.status === 'submitted' || this.state.status === 'streaming'
    getSnapshot = () => this.state
    subscribe = (listener: () => void) => {
      this.listeners.add(listener)
      return () => this.listeners.delete(listener)
    }
    private update(change: Partial<AgentConversationState>) {
      this.state = { ...this.state, ...change }
      const summary = summaries.get(this.id)
      if (summary)
        summaries.set(this.id, {
          ...summary,
          title: this.state.title,
          updatedAt: now(),
          state:
            this.state.status === 'waiting'
              ? 'waiting'
              : this.state.status === 'paused'
                ? 'paused'
                : this.busy()
                  ? 'running'
                  : 'done',
        })
      for (const listener of [...this.listeners]) listener()
      refreshLists()
    }
    /** Replaces the last assistant message's parts (the one being streamed). */
    private editAnswer(edit: (parts: readonly AgentPart[]) => readonly AgentPart[]) {
      const messages = [...this.state.messages]
      const last = messages.at(-1)
      if (!last || last.role !== 'assistant') return
      messages[messages.length - 1] = { ...last, parts: edit(last.parts) }
      this.update({ messages })
    }
    private appendText(chunk: string) {
      this.editAnswer((parts) => {
        const last = parts.at(-1)
        return last?.type === 'text'
          ? [...parts.slice(0, -1), { ...last, text: last.text + chunk }]
          : [...parts, { type: 'text', text: chunk }]
      })
    }
    /** Streams `text` word by word, then runs `then`. While held, keeps streaming. */
    private stream(text: string, then: () => void) {
      const queue = words(text)
      const step = () => {
        if (this.stopped) return
        const word = queue.shift()
        if (word !== undefined) {
          this.appendText(word)
          schedule(step)
        } else if (controls.hold) {
          this.appendText('·')
          schedule(step)
        } else then()
      }
      schedule(step)
    }
    private tool(tool: string, summary: string, undo?: 'undo', then?: () => void) {
      const id = nextId('call')
      this.editAnswer((parts) => [...parts, { type: 'tool', id, tool, state: 'running' }])
      schedule(() => {
        if (this.stopped) return
        this.editAnswer((parts) =>
          parts.map((part) =>
            part.type === 'tool' && part.id === id
              ? {
                  ...part,
                  state: 'done',
                  summary,
                  details: {
                    input: JSON.stringify({ documentId: 'document-1' }, null, 2),
                    output: JSON.stringify({ tool, done: true }, null, 2),
                  },
                  ...(undo && { undo, target: { documentId: 'document-1', ids: ['m-1'] } }),
                }
              : part,
          ),
        )
        this.update({ cost: Math.round(((this.state.cost ?? 0) + 0.07) * 100) / 100 })
        const next = () => {
          if (this.stopped) return
          if (controls.holdAfterTool) schedule(next)
          else then?.()
        }
        next()
      })
    }
    /** IA16: a sub-agent's run, nested under its hand-off, streamed a piece at a time. */
    private handOff() {
      const id = nextId('call')
      const sub = (edit: (part: Extract<AgentPart, { type: 'subagent' }>) => AgentPart) =>
        this.editAnswer((parts) =>
          parts.map((part) => (part.type === 'subagent' && part.id === id ? edit(part) : part)),
        )
      this.editAnswer((parts) => [
        ...parts,
        { type: 'subagent', id, label: 'Concrete', state: 'running', parts: [] },
      ])
      const steps: (() => void)[] = [
        () => sub((part) => ({ ...part, parts: [{ type: 'text', text: 'Reading the guide.' }] })),
        () =>
          sub((part) => ({
            ...part,
            parts: [
              ...part.parts,
              {
                type: 'tool',
                id: nextId('call'),
                tool: 'get_takeoff_guide',
                state: 'done',
                summary: 'Read the Concrete guide index',
                guide: {
                  kind: 'index',
                  guides: [{ discipline: 'concrete', name: 'Concrete', version: 1 }],
                },
              },
            ],
          })),
        () =>
          sub((part) => ({
            ...part,
            parts: [...part.parts, { type: 'text', text: 'Slab area: 1,200 sf.' }],
          })),
        () => {
          sub((part) => ({
            ...part,
            state: 'done',
            summary: 'Concrete: Slab area: 1,200 sf.',
            steps: 3,
            cost: 0.04,
          }))
          this.update({ cost: Math.round(((this.state.cost ?? 0) + 0.04) * 100) / 100 })
          this.finish(' The concrete sub-agent reports 1,200 sf of slab.')
        },
      ]
      const next = () => {
        if (this.stopped) return
        const step = steps.shift()
        if (!step) return
        step()
        if (steps.length) schedule(next)
      }
      schedule(next)
    }
    /** The board of a team's estimate, a task at a time (two takeoff steps at once). */
    private team() {
      const row = (
        id: string,
        role: string,
        discipline: string | null,
        title: string,
        scope: string,
      ): AgentBoardRow => ({
        id,
        role,
        discipline,
        title,
        scope,
        status: 'planned',
        steps: 0,
        cost: 0,
      })
      let board: AgentBoardRow[] = [row('T1', 'indexer', null, 'Index the set', 'Structural set')]
      const set = (ids: string[], change: Partial<AgentBoardRow>) => {
        board = board.map((task) => (ids.includes(task.id) ? { ...task, ...change } : task))
        this.update({ board })
      }
      const hold = () => undefined
      const steps: (() => void)[] = [
        () => this.update({ board }),
        () => set(['T1'], { status: 'running' }),
        () => set(['T1'], { status: 'done', steps: 6, cost: 0.01 }),
        () => {
          board = [
            ...board,
            row('T2', 'takeoff', 'concrete', 'SOG on S-201', 'S-201'),
            row('T3', 'takeoff', 'concrete', 'Footings on S-202', 'S-202'),
            row('T4', 'checker', 'concrete', 'Check concrete', 'S-201, S-202'),
          ]
          this.update({ board })
        },
        () => set(['T2', 'T3'], { status: 'running' }),
        // Both takeoff steps running at once: held here while `controls.holdBoard` is set.
        hold,
        () => set(['T2'], { status: 'done', steps: 12, cost: 0.09 }),
        () => set(['T3'], { status: 'done', steps: 9, cost: 0.07 }),
        () => set(['T4'], { status: 'running' }),
        () => {
          set(['T4'], { status: 'done', steps: 5, cost: 0.01 })
          this.update({ cost: Math.round(((this.state.cost ?? 0) + 0.18) * 100) / 100 })
          this.finish(' The concrete takeoff is on the board: 4 tasks done.')
        },
      ]
      const next = () => {
        if (this.stopped) return
        if (controls.holdBoard && steps[0] === hold) {
          schedule(next)
          return
        }
        const step = steps.shift()
        if (!step) return
        step()
        if (steps.length) schedule(next)
      }
      schedule(next)
    }
    private finish(text: string) {
      this.stream(text, () => this.update({ status: 'idle' }))
    }
    private edit() {
      if (this.state.mode === 'ask') {
        this.finish(' Ask mode reads only, so I made no change.')
        return
      }
      this.tool('create_measurement', 'Added 14 slab areas on S-201 p.3', 'undo', () =>
        this.finish(' Done: 14 slabs measured.'),
      )
    }
    send({ text, context }: Parameters<AgentConversation['send']>[0]) {
      if (this.busy()) return
      this.stopped = false
      const user: AgentMessage = {
        id: nextId('message'),
        role: 'user',
        parts: [{ type: 'text', text }],
        ...(context.length && { context }),
      }
      const answer: AgentMessage = { id: nextId('message'), role: 'assistant', parts: [] }
      const title = this.state.messages.length
        ? this.state.title
        : text.slice(0, 48) || 'New conversation'
      this.update({ title, status: 'submitted', messages: [...this.state.messages, user] })
      schedule(() => {
        if (this.stopped) return
        this.update({ status: 'streaming', messages: [...this.state.messages, answer] })
        const lower = text.toLowerCase()
        this.stream('Looking at the sheet now.', () =>
          this.tool('get_context', 'S-201 p.3, 3 markups selected', undefined, () => {
            if (lower.includes('hand off')) {
              this.handOff()
            } else if (lower.includes('team')) {
              this.team()
            } else if (lower.includes('delete')) {
              this.editAnswer((parts) => [
                ...parts,
                {
                  type: 'approval',
                  id: nextId('approval'),
                  title: 'Delete pages 12–14',
                  preview: ['delete_pages S-201 pages 12, 13, 14'],
                  state: 'pending',
                },
              ])
              this.update({ status: 'waiting' })
            } else if (lower.includes('long')) {
              this.editAnswer((parts) => [
                ...parts,
                {
                  type: 'pause',
                  id: nextId('pause'),
                  reason: 'steps',
                  steps: 60,
                  cost: 1.8,
                  state: 'pending',
                },
              ])
              this.update({ status: 'paused' })
            } else this.edit()
          }),
        )
      })
    }
    stop() {
      this.stopped = true
      this.update({ status: 'idle' })
    }
    setMode(mode: AgentConversationState['mode']) {
      this.update({ mode })
    }
    setModel(modelId: string) {
      this.update({ modelId })
    }
    answer(approvalId: string, run: boolean) {
      this.editAnswer((parts) =>
        parts.map((part) =>
          part.type === 'approval' && part.id === approvalId
            ? { ...part, state: run ? 'approved' : 'cancelled' }
            : part,
        ),
      )
      this.stopped = false
      this.update({ status: 'streaming' })
      if (run)
        this.tool('delete_pages', 'Deleted pages 12–14 of S-201', 'undo', () =>
          this.finish(' The pages are gone; Undo brings them back.'),
        )
      else this.finish(' Canceled: nothing was deleted.')
    }
    resume(pauseId: string, go: boolean) {
      this.editAnswer((parts) =>
        parts.map((part) =>
          part.type === 'pause' && part.id === pauseId
            ? { ...part, state: go ? 'continued' : 'stopped' }
            : part,
        ),
      )
      if (!go) {
        this.update({ status: 'idle' })
        return
      }
      this.stopped = false
      this.update({ status: 'streaming' })
      this.edit()
    }
    undo(toolCallId: string) {
      this.editAnswer((parts) =>
        parts.map((part) =>
          part.type === 'tool' && part.id === toolCallId ? { ...part, state: 'undone' } : part,
        ),
      )
    }
  }

  return {
    availability,
    controls,
    setAvailability: (next) => availability.set(next),
    openSettings(page) {
      controls.settingsOpened.push(page)
    },
    transport: {
      running,
      conversations(scope) {
        const key = scopeKey(scope)
        let list = lists.get(key)
        if (!list) {
          list = external<readonly AgentConversationSummary[] | null>(null)
          lists.set(key, list)
          refreshLists()
        }
        return list
      },
      async create({ projectId, documentName, mode, modelId }) {
        const summary: AgentConversationSummary = {
          id: nextId('conversation'),
          title: 'New conversation',
          projectId,
          ...(documentName && { documentName }),
          state: 'done',
          updatedAt: now(),
        }
        summaries.set(summary.id, summary)
        const conversation = new FakeConversation(summary, mode)
        if (modelId) conversation.setModel(modelId)
        conversations.set(summary.id, conversation)
        refreshLists()
        return summary
      },
      open(id) {
        const conversation = conversations.get(id)
        if (!conversation) throw new Error(`No conversation ${id}`)
        return conversation
      },
      async delete(ids) {
        for (const id of ids) {
          summaries.delete(id)
          conversations.delete(id)
        }
        refreshLists()
      },
    },
  }
}
