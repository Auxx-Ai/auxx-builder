/**
 * Which takeoff guides the agent uses, as the Agent panel shows it:
 *
 * - **`guideReadOf`**: what one tool call read of the guides, from its answer: a guide's index
 *   (`get_takeoff_guide`: name, version, project changes per guide), full entries
 *   (`get_guide_entries`), the `guide` block of another tool's result (`src/guides/block.ts`), or a
 *   checklist item resolved (`resolve_checklist_item`, each of its `items[]` too). Stored on the tool part when it is mapped.
 * - **`agentGuidesUsed`**: the Using guides strip, one guide per discipline the conversation read.
 * - **`agentGuidesFollowed`**: the Guides followed summary at the end of each run, entries read and
 *   checklist items resolved, a sub-agent's under its hand-off (IA16).
 *
 * Derived from the conversation's own tool calls and results, so it works in every app, local and
 * cloud; the PDF page's activity log (`src/agent/core/activity.ts`) stays the Agent activity tile's.
 * Pure: answers are read loosely and never trusted to have a field.
 */
import { CHECKLIST_STATUS_WORDS, count, disciplineWords, toolAnswerValue } from './tool-summary'
import type {
  AgentChecklistRef,
  AgentGuideEntryRef,
  AgentGuideRead,
  AgentGuideRef,
  AgentMessage,
  AgentPart,
  AgentRunStatus,
} from './types'

type Loose = Record<string, unknown>

const isObject = (value: unknown): value is Loose =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
const list = (value: unknown): Loose[] => (Array.isArray(value) ? value.filter(isObject) : [])

/** The discipline of a checklist item id (`concrete:CON-6` → `concrete`). */
const itemDiscipline = (itemId: string): string => {
  const at = itemId.indexOf(':')
  return at < 0 ? '' : itemId.slice(0, at)
}

function entryRefs(value: unknown): AgentGuideEntryRef[] {
  return list(value).flatMap((entry) => {
    const id = str(entry.id)
    if (!id) return []
    return [{ id, title: str(entry.title) ?? id, discipline: str(entry.discipline) ?? '' }]
  })
}

function guideRef(guide: Loose): AgentGuideRef | null {
  const discipline = str(guide.discipline)
  if (!discipline) return null
  const versions = isObject(guide.versions) ? guide.versions : {}
  const version = num(versions.company) ?? num(versions.starter)
  const guideId = str(guide.guideId)
  const projectChanges = num(guide.projectChanges)
  return {
    discipline,
    name: str(guide.name) ?? str(guide.label) ?? disciplineWords(discipline),
    ...(guideId && { guideId }),
    ...(version !== undefined && { version }),
    ...(projectChanges !== undefined && { projectChanges }),
  }
}

/** A resolved checklist item of an answer, or null without its id and status. */
function checklistRef(value: unknown): AgentChecklistRef | null {
  if (!isObject(value)) return null
  const itemId = str(value.id)
  const status = str(value.status)
  if (!itemId || !status) return null
  return {
    itemId,
    title: str(value.title) ?? itemId,
    discipline: str(value.discipline) ?? itemDiscipline(itemId),
    status,
  }
}

/** What a successful call of `tool` read of the guides, from its answer `text`; undefined: nothing. */
export function guideReadOf(tool: string, text: string | undefined): AgentGuideRead | undefined {
  const value = toolAnswerValue(text)
  if (!isObject(value)) return undefined
  if (tool === 'get_takeoff_guide') {
    const guides = list(value.guides).flatMap((guide) => guideRef(guide) ?? [])
    return guides.length ? { kind: 'index', guides } : undefined
  }
  if (tool === 'get_guide_entries') {
    const entries = entryRefs(value.entries)
    return entries.length ? { kind: 'entries', entries } : undefined
  }
  if (tool === 'resolve_checklist_item') {
    if (value.dryRun === true || value.changed === false) return undefined
    // AS-5's items[] answer `items`, the single form `item`.
    const items = (Array.isArray(value.items) ? list(value.items) : [value.item]).flatMap(
      (item) => checklistRef(item) ?? [],
    )
    const [item, ...others] = items
    if (!item) return undefined
    return { kind: 'checklist', item, ...(others.length && { others }) }
  }
  // Any other tool: the `guide` block of a result touching a condition.
  if (isObject(value.guide)) {
    const entries = entryRefs(value.guide.entries)
    const more = num(value.guide.more)
    return entries.length ? { kind: 'block', entries, ...(more && { more }) } : undefined
  }
  return undefined
}

/** "Concrete – high-rise · v12 · 3 project changes": a strip chip's text. */
export function guideChipLabel(guide: AgentGuideRef): string {
  return [
    guide.name,
    guide.version !== undefined && `v${guide.version}`,
    guide.projectChanges ? count(guide.projectChanges, 'project change') : undefined,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "Guide: 2 entries of Concrete": the line over a `guide` block's entries. */
export function guideBlockLine(read: Extract<AgentGuideRead, { kind: 'block' }>): string {
  const disciplines = [...new Set(read.entries.map((entry) => entry.discipline))]
  const of =
    disciplines.length === 1 && disciplines[0] ? ` of ${disciplineWords(disciplines[0])}` : ''
  const n = read.entries.length + (read.more ?? 0)
  return `Guide: ${count(n, 'entry', 'entries')}${of}`
}

export const checklistStatusWords = (status: string): string =>
  CHECKLIST_STATUS_WORDS[status] ?? status

/** Every tool part of `parts`, a sub-agent's included, in order. */
function* toolParts(parts: readonly AgentPart[]): Generator<Extract<AgentPart, { type: 'tool' }>> {
  for (const part of parts) {
    if (part.type === 'tool') yield part
    else if (part.type === 'subagent') yield* toolParts(part.parts)
  }
}

/**
 * The Using guides strip: one guide per discipline the conversation read (an index read names it;
 * entries read without one name the discipline), in the order first read, the latest read's
 * version and project changes kept.
 */
export function agentGuidesUsed(messages: readonly AgentMessage[]): AgentGuideRef[] {
  const byDiscipline = new Map<string, AgentGuideRef>()
  for (const message of messages)
    for (const part of toolParts(message.parts)) {
      const read = part.guide
      if (!read || part.state === 'failed') continue
      if (read.kind === 'index')
        for (const guide of read.guides) byDiscipline.set(guide.discipline, guide)
      else if (read.kind === 'entries')
        for (const entry of read.entries)
          if (entry.discipline && !byDiscipline.has(entry.discipline))
            byDiscipline.set(entry.discipline, {
              discipline: entry.discipline,
              name: disciplineWords(entry.discipline),
            })
    }
  return [...byDiscipline.values()]
}

/** What one agent (the conversation's or a sub-agent) followed of the guides in a run. */
export interface AgentGuidesFollowedGroup {
  /** Entries read in full or shown in a `guide` block, each once, in the order first read. */
  entries: AgentGuideEntryRef[]
  /** Checklist items resolved, each once with its last status. */
  checklist: AgentChecklistRef[]
}

/** The Guides followed summary of a run. */
export interface AgentGuidesFollowed extends AgentGuidesFollowedGroup {
  /** Sub-agents that followed a guide, under their hand-off (IA16). */
  subagents: ({ id: string; label: string } & AgentGuidesFollowedGroup)[]
}

function collect(
  parts: Iterable<Extract<AgentPart, { type: 'tool' }>>,
  into: AgentGuidesFollowedGroup,
) {
  for (const part of parts) {
    const read = part.guide
    if (!read || part.state === 'failed' || part.state === 'undone') continue
    if (read.kind === 'entries' || read.kind === 'block') {
      for (const entry of read.entries)
        if (!into.entries.some((known) => known.id === entry.id)) into.entries.push(entry)
    } else if (read.kind === 'checklist') {
      for (const item of [read.item, ...(read.others ?? [])]) {
        const at = into.checklist.findIndex((known) => known.itemId === item.itemId)
        if (at >= 0) into.checklist.splice(at, 1)
        into.checklist.push(item)
      }
    }
  }
}

const isEmpty = (group: AgentGuidesFollowedGroup) =>
  !group.entries.length && !group.checklist.length

/** The summary of the assistant messages of one run; null when no agent followed a guide. */
export function guidesFollowedOf(messages: readonly AgentMessage[]): AgentGuidesFollowed | null {
  const own: AgentGuidesFollowedGroup = { entries: [], checklist: [] }
  const subagents: AgentGuidesFollowed['subagents'] = []
  for (const message of messages)
    for (const part of message.parts) {
      if (part.type === 'tool') collect([part], own)
      else if (part.type === 'subagent') {
        const group = { id: part.id, label: part.label, entries: [], checklist: [] }
        collect(toolParts(part.parts), group)
        if (!isEmpty(group)) subagents.push(group)
      }
    }
  return isEmpty(own) && !subagents.length ? null : { ...own, subagents }
}

/** Run states in which the last run has not ended (no summary yet). */
const UNFINISHED: ReadonlySet<AgentRunStatus> = new Set([
  'submitted',
  'streaming',
  'waiting',
  'paused',
])

/**
 * The Guides followed summary of each finished run, by the id of the run's last assistant message
 * (a run: the assistant messages after a person's message). The last run has none while it goes.
 */
export function agentGuidesFollowed(
  messages: readonly AgentMessage[],
  status: AgentRunStatus,
): Map<string, AgentGuidesFollowed> {
  const out = new Map<string, AgentGuidesFollowed>()
  let run: AgentMessage[] = []
  const close = (last: boolean) => {
    if (run.length && !(last && UNFINISHED.has(status))) {
      const summary = guidesFollowedOf(run)
      if (summary) out.set(run.at(-1)!.id, summary)
    }
    run = []
  }
  for (const message of messages) {
    if (message.role === 'user') close(false)
    else run.push(message)
  }
  close(true)
  return out
}

/** "6 entries read · 2 checklist items resolved": the summary's folded line. */
export function guidesFollowedLine(summary: AgentGuidesFollowed): string {
  const entries = new Set(summary.entries.map((entry) => entry.id))
  const items = new Set(summary.checklist.map((item) => item.itemId))
  for (const sub of summary.subagents) {
    for (const entry of sub.entries) entries.add(entry.id)
    for (const item of sub.checklist) items.add(item.itemId)
  }
  return [
    entries.size && `${count(entries.size, 'entry', 'entries')} read`,
    items.size && `${count(items.size, 'checklist item')} resolved`,
  ]
    .filter(Boolean)
    .join(' · ')
}
