/**
 * Guide entries inside the PDF takeoff tools' results ("How the agent receives it" 3): a tool that
 * touches a condition (lists it, takes off on it, moves objects onto it, makes or changes it) adds
 * a `guide` block with the entries the condition links (`guideEntryIds`) or that name it
 * (`appliesWhen.conditions`), at the takeoff's phase: ids, titles, summaries and the bodies of
 * short measurement rules (`GUIDE_AGENT_LIMITS`). The tools are wrapped here by name
 * (`withGuideBlocks`), so their own files stay as they are; `apply_batch` runs their plans and
 * carries no block. Also `list_conditions`, the conditions with their links.
 */
import { z } from 'zod'
import { recordAgentActivity } from '../../agent/core/activity'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import { GUIDE_AGENT_LIMITS } from '../../config/agent-policy'
import { type GuideBlock, guideBlock } from '../../guides/block'
import { guideSource, readTakeoffGuides } from '../../guides/source'
import { isExtraCondition } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import { conditionKindOf, isTakeoffKind } from '../model/takeoff'
import { matchCondition, matchFolder, noFolderRefusal } from './condition-refs'
import { definePdfTool } from './define'
import { guideTakeoffFor } from './guide-takeoff'
import type { PdfAgentHost } from './host'

/**
 * The `guide` block of conditions `conditionIds` of the open PDF, or null when they link no entry
 * (or none is a takeoff condition). Logged as shown to the agent by `tool`.
 */
export async function conditionGuideBlock(
  host: PdfAgentHost,
  conditionIds: readonly string[],
  tool: string,
): Promise<GuideBlock | null> {
  const document = host.document()
  const wanted = new Set(conditionIds)
  const conditions = document.records.measurementTypes
    .filter((type) => wanted.has(type.id) && isTakeoffKind(type.kind))
    .map((type) => ({
      id: type.id,
      name: type.name,
      ...(type.guideEntryIds && { guideEntryIds: type.guideEntryIds }),
    }))
  if (!conditions.length) return null
  const source = guideSource()
  const takeoff = await guideTakeoffFor(source, host)
  const guides = await readTakeoffGuides(source, takeoff)
  const block = guideBlock(guides, { conditions, phase: takeoff?.phase }, GUIDE_AGENT_LIMITS)
  if (block)
    recordAgentActivity(
      {
        kind: 'guide-block',
        tool,
        entries: block.entries.map((entry) => ({
          id: entry.id,
          title: entry.title,
          discipline: entry.discipline,
        })),
      },
      { documentId: document.documentId },
    )
  return block
}

type Value = Record<string, unknown>
/** The condition ids a tool's call touched, from its input, its result and the PDF after it. */
type ConditionPicker = (input: Value, value: Value, document: PdfDocument) => readonly string[]

const ids = (list: unknown): string[] =>
  Array.isArray(list)
    ? list.flatMap((item) =>
        item && typeof item === 'object' && typeof (item as Value).id === 'string'
          ? [(item as Value).id as string]
          : [],
      )
    : []
const conditionOf = (value: Value): string[] =>
  value.condition && typeof value.condition === 'object' ? ids([value.condition]) : []

/** The condition id `ref` (an input's id, prefix or name) names, or null. */
function conditionIdOf(document: PdfDocument, ref: unknown): string | null {
  if (typeof ref !== 'string') return null
  const match = matchCondition(document, ref)
  return match && 'id' in match ? match.id : null
}

/** The tools whose results carry a guide block, and the conditions each touched. */
const PICKERS: Readonly<Record<string, ConditionPicker>> = {
  get_takeoff: (_input, value) => ids(value.conditions),
  get_takeoff_setup: (_input, value) => ids(value.conditions),
  list_conditions: (_input, value) => ids(value.conditions),
  create_measurement: (input, value, document) => {
    const asked = conditionIdOf(document, input.conditionId ?? input.typeId)
    if (asked) return [asked]
    const markup = document.records.markups.find((item) => item.id === value.id)
    return markup && 'typeId' in markup && typeof markup.typeId === 'string' ? [markup.typeId] : []
  },
  assign_condition: (input, _value, document) => {
    const asked = conditionIdOf(document, input.conditionId)
    return asked ? [asked] : []
  },
  create_condition: (_input, value) => conditionOf(value),
  edit_condition: (_input, value) => conditionOf(value),
  duplicate_condition: (_input, value) => conditionOf(value),
}

/** `tool` with a `guide` block added to its successful results (dry runs included). */
function withGuideBlock(tool: AnyAgentTool, pick: ConditionPicker): AnyAgentTool {
  return Object.freeze({
    ...tool,
    async run(host: PdfAgentHost, input: unknown) {
      const result = await tool.run(host, input)
      if (!result.ok || !result.value || typeof result.value !== 'object') return result
      try {
        const touched = pick((input ?? {}) as Value, result.value as Value, host.document())
        if (!touched.length) return result
        const guide = await conditionGuideBlock(host, touched, tool.name)
        return guide ? { ...result, value: { ...(result.value as Value), guide } } : result
      } catch {
        // The guide never stands in the way of the tool's own result.
        return result
      }
    },
  })
}

/** `tools` with the guide block on those that touch a condition (`PICKERS`), the rest as they are. */
export function withGuideBlocks(tools: readonly AnyAgentTool[]): AnyAgentTool[] {
  return tools.map((tool) => {
    const pick = PICKERS[tool.name]
    return pick ? withGuideBlock(tool, pick) : tool
  })
}

/** `list_conditions`: the takeoff conditions, their folders, objects and guide links. */
export const LIST_CONDITIONS_TOOL = definePdfTool({
  name: 'list_conditions',
  title: 'List conditions',
  description:
    'The takeoff conditions of the open PDF (measurement types of the Linear, Area, Perimeter and Count kinds): id, name, kind, folder, object count, extra: true for an Extra of its family (WE23), and the takeoff guide entries each links (guideEntryIds). The result carries a guide block with the linked entries (titles, summaries, short measurement rules). get_takeoff_setup gives their appearance and quantities; get_takeoff their totals.',
  effect: 'read',
  input: z.strictObject({
    folderId: z.string().optional().describe('Only conditions in this takeoff folder'),
  }),
  run(host: PdfAgentHost, input) {
    const d = host.document()
    if (input.folderId !== undefined && !matchFolder(d, input.folderId))
      return agentRefusal(noFolderRefusal(input.folderId))
    const counts = new Map<string, number>()
    for (const { typeId } of host.query().recordRefs())
      if (typeId !== null) counts.set(typeId, (counts.get(typeId) ?? 0) + 1)
    const conditions = d.records.measurementTypes.flatMap((type) => {
      const kind = type.kind
      if (!isTakeoffKind(kind)) return []
      if (input.folderId !== undefined && type.folderId !== input.folderId) return []
      const folder = d.records.takeoffFolders.find((item) => item.id === type.folderId)
      return [
        {
          id: type.id,
          name: type.name,
          kind: conditionKindOf(kind),
          folder: folder ? { id: folder.id, name: folder.name } : null,
          objectCount: counts.get(type.id) ?? 0,
          // WE23: an Extra of its family (a family marked Extras, or another condition's).
          ...(isExtraCondition(d.records.takeoffFolders, type) ? { extra: true as const } : {}),
          ...(type.guideEntryIds && { guideEntryIds: type.guideEntryIds }),
        },
      ]
    })
    return agentOk({ total: conditions.length, conditions })
  },
})
