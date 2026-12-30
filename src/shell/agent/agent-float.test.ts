import { describe, expect, it } from 'vitest'
import { floatingBox } from '../../ui/floating-panel-placement'
import {
  AGENT_FLOAT_EDGE,
  AGENT_OVERHANG,
  agentFloatAtPop,
  agentPanelWidth,
  agentPlacementFromPixels,
  agentResizedPlacement,
  clampAgentSize,
  sameFloatingPlacement,
} from './agent-float'
import type { AgentBoardRow } from './board'
import { agentBoardActive, agentBoardCost, agentBoardGroups, agentBoardHeadline } from './board'
import {
  agentConversationFileName,
  agentConversationJson,
  agentConversationMarkdown,
  agentToolDetailsText,
} from './transcript'
import type { AgentConversationState } from './types'

const room = { width: 1400, height: 900 }
const boxOf = (
  placement: Parameters<typeof floatingBox>[1],
  size: { width: number; height: number },
  within = room,
) => floatingBox(within, placement, clampAgentSize(size, within), AGENT_FLOAT_EDGE, AGENT_OVERHANG)

describe('the Agent’s size', () => {
  it('keeps the width between the bounds and the window', () => {
    expect(agentPanelWidth(100, 1000)).toBe(320)
    expect(agentPanelWidth(1000, 1000)).toBe(800)
    expect(agentPanelWidth(600, 500)).toBe(500)
    expect(agentPanelWidth(600, 200)).toBe(320)
  })

  it('keeps the height between the minimum and the window', () => {
    expect(clampAgentSize({ width: 400, height: 100 }, room).height).toBe(280)
    expect(clampAgentSize({ width: 400, height: 2000 }, room).height).toBe(868)
    expect(clampAgentSize({ width: 400, height: 2000 }, { width: 400, height: 200 }).height).toBe(
      280,
    )
  })
})

describe('a place saved in pixels (FLT27)', () => {
  it('stays where it was', () => {
    const placement = agentPlacementFromPixels(
      { x: 300, y: 120, width: 520, height: 500 },
      room,
      40,
    )
    expect(placement.corner).toBeNull()
    const box = boxOf(placement, { width: 520, height: 500 })
    expect(box.left).toBeCloseTo(300)
    expect(box.top).toBeCloseTo(120)
    expect(box.width).toBe(520)
  })

  it('stays where it was with no saved size, hanging off the window as far as allowed', () => {
    const placement = agentPlacementFromPixels({ x: -200, y: 700 }, room, 40)
    const box = boxOf(placement, agentFloatAtPop(null, room, 40))
    expect(box.left).toBeCloseTo(-200)
    expect(box.top).toBeCloseTo(700)
  })

  it('comes back on screen when it was saved out of reach, as the old clamp did', () => {
    const box = boxOf(agentPlacementFromPixels({ x: 5000, y: -50 }, room, 40), {
      width: 400,
      height: 640,
    })
    expect(box.left).toBeCloseTo(1400 - 120)
    expect(box.top).toBeCloseTo(0)
  })
})

describe('what a pop out opens', () => {
  it('until saved: near the top right, as tall as fits up to 640 px', () => {
    const float = agentFloatAtPop(null, room, 40)
    expect(float.height).toBe(640)
    const box = boxOf(float.placement, float)
    expect(box.left).toBeCloseTo(1400 - 400 - 32)
    expect(box.top).toBeCloseTo(56)
    expect(agentFloatAtPop(null, { width: 1000, height: 300 }, 40).height).toBe(320)
  })

  it('the saved place and only the saved sizes', () => {
    const placement = { corner: 'bl', position: null } as const
    const float = agentFloatAtPop({ placement, width: 520 }, room, 40)
    expect(float).toEqual({ placement, width: 520, height: 640 })
  })
})

it('compares placements', () => {
  const at = (x: number) => ({ corner: null, position: { x, y: 0.5 } })
  expect(sameFloatingPlacement(at(0.5), at(0.5))).toBe(true)
  expect(sameFloatingPlacement(at(0.5), at(0.6))).toBe(false)
  expect(sameFloatingPlacement(at(0.5), { corner: 'tl', position: null })).toBe(false)
})

describe('a resize in a narrow window', () => {
  const narrow = { width: 600, height: 700 }
  it('stays where it is on the side that did not move, though the width asked for does not fit', () => {
    const asked = { width: 800, height: 400 }
    const placement = agentPlacementFromPixels({ x: 40, y: 60, ...asked }, narrow, 0)
    const at = boxOf(placement, asked, narrow)
    const taller = { ...asked, height: 500 }
    const next = agentResizedPlacement(narrow, placement, at, taller)
    const after = boxOf(next, taller, narrow)
    expect(after.left).toBeCloseTo(at.left)
    expect(after.top).toBeCloseTo(at.top)
  })
})

describe('board', () => {
  const row = (id: string, change: Partial<AgentBoardRow> = {}): AgentBoardRow => ({
    id,
    role: 'takeoff',
    discipline: 'concrete',
    title: `Task ${id}`,
    scope: 'S-201',
    status: 'planned',
    steps: 0,
    cost: 0,
    ...change,
  })

  describe('the board in the panel (TB-5)', () => {
    it('groups tasks by discipline, set-up tasks apart, with done counts and cost', () => {
      const rows = [
        row('T1', { role: 'indexer', discipline: null, status: 'done', cost: 0.01 }),
        row('T2', { status: 'done', cost: 0.12 }),
        row('T3', { status: 'running', cost: 0.05 }),
        row('T4', { discipline: 'rebar' }),
        row('T5', { role: 'checker', status: 'failed', cost: 0.02 }),
      ]
      const groups = agentBoardGroups(rows)
      expect(groups.map((group) => [group.label, group.rows.map((r) => r.id), group.done])).toEqual(
        [
          ['Set up', ['T1'], 1],
          ['Concrete', ['T2', 'T3', 'T5'], 1],
          ['Rebar', ['T4'], 0],
        ],
      )
      expect(groups[1]!.cost).toBeCloseTo(0.19)
      expect(agentBoardHeadline(rows)).toBe('5 tasks · 1 running · 1 failed · 2 done')
      expect(agentBoardCost(rows)).toBeCloseTo(0.2)
      expect(agentBoardActive(rows)).toBe(true)
      expect(agentBoardActive([row('T1', { status: 'done' }), row('T2')])).toBe(false)
      expect(agentBoardHeadline([row('T1')])).toBe('1 task')
    })
  })
})

describe('transcript', () => {
  const conversation: AgentConversationState = {
    id: 'c1',
    title: 'Walls on L2',
    status: 'idle',
    mode: 'edit',
    modelId: null,
    cost: 0.12,
    messages: [
      {
        id: 'm1',
        role: 'user',
        parts: [{ type: 'text', text: 'Add a wall' }],
        context: [{ id: 'd', kind: 'document', label: 'House' }],
      },
      {
        id: 'm2',
        role: 'assistant',
        parts: [
          {
            type: 'tool',
            id: 't1',
            tool: 'create_wall',
            state: 'done',
            summary: 'Made 1 wall',
            details: { input: '{"a":"```"}', output: '{"id":"w1"}' },
          },
          { type: 'text', text: 'Done.' },
        ],
      },
    ],
  }

  describe('agent transcript', () => {
    it('tool details as Input and Result', () => {
      expect(agentToolDetailsText({ input: 'a', output: 'b' })).toBe('Input:\na\n\nResult:\nb')
      expect(agentToolDetailsText({ output: 'b' })).toBe('Result:\nb')
    })

    it('the conversation as Markdown, with fences longer than any backtick run', () => {
      const markdown = agentConversationMarkdown(conversation)
      expect(markdown).toContain('# Walls on L2')
      expect(markdown).toContain('## You\n\nAdd a wall\n\n_Context: House_')
      expect(markdown).toContain('## Agent')
      expect(markdown).toContain('Made 1 wall')
      expect(markdown).toContain('````\nInput:')
      expect(markdown.trimEnd().endsWith('Done.')).toBe(true)
      expect(agentConversationMarkdown({ ...conversation, title: 'a\nb' })).toMatch(/^# a b\n\n/)
    })

    it('the conversation as JSON and a safe file name', () => {
      expect(JSON.parse(agentConversationJson(conversation)).messages).toHaveLength(2)
      expect(agentConversationFileName('L2: walls / doors?', 'md')).toBe('L2 walls doors.md')
      expect(agentConversationFileName('  ', 'json')).toBe('Conversation.json')
    })
  })
})
