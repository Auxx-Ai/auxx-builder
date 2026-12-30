/**
 * Edits of the Tool Chest (pure; `store.ts` saves the result). Every function returns a new chest
 * and leaves its input unchanged; an unknown set or tool id leaves the chest as it was.
 */
import { clamp } from '../../units/numbers'
import { newPdfId } from '../model/document'
import {
  canDrawTool,
  DEFAULT_TOOL_SET_NAME,
  defaultToolUse,
  type PdfChestTool,
  type PdfToolChest,
  type PdfToolSet,
  type PdfToolUse,
} from './model'

/** `base`, else `base 2`, `base 3`…: the first name no set has (case-insensitive). */
export function nextToolSetName(chest: PdfToolChest, base = DEFAULT_TOOL_SET_NAME): string {
  const taken = new Set(chest.sets.map((set) => set.name.trim().toLowerCase()))
  if (!taken.has(base.trim().toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

const mapSet = (
  chest: PdfToolChest,
  setId: string,
  change: (set: PdfToolSet) => PdfToolSet,
): PdfToolChest => ({
  ...chest,
  sets: chest.sets.map((set) => (set.id === setId ? change(set) : set)),
})

/** Adds a set (at the end); `onAdded` gets its id. */
export function addToolSet(
  chest: PdfToolChest,
  name = nextToolSetName(chest),
  options: { newId?: () => string; tools?: PdfChestTool[]; onAdded?: (id: string) => void } = {},
): PdfToolChest {
  const id = (options.newId ?? newPdfId)()
  options.onAdded?.(id)
  return { ...chest, sets: [...chest.sets, { id, name, tools: [...(options.tools ?? [])] }] }
}

export function renameToolSet(chest: PdfToolChest, setId: string, name: string): PdfToolChest {
  const trimmed = name.trim()
  if (!trimmed) return chest
  return mapSet(chest, setId, (set) => ({ ...set, name: trimmed }))
}

export function deleteToolSet(chest: PdfToolChest, setId: string): PdfToolChest {
  return { ...chest, sets: chest.sets.filter((set) => set.id !== setId) }
}

/** Adds tools to the end of a set. */
export function addTools(
  chest: PdfToolChest,
  setId: string,
  tools: readonly PdfChestTool[],
): PdfToolChest {
  return mapSet(chest, setId, (set) => ({ ...set, tools: [...set.tools, ...tools] }))
}

export function renameTool(
  chest: PdfToolChest,
  setId: string,
  toolId: string,
  name: string,
): PdfToolChest {
  const trimmed = name.trim()
  if (!trimmed) return chest
  return mapSet(chest, setId, (set) => ({
    ...set,
    tools: set.tools.map((tool) => (tool.id === toolId ? { ...tool, name: trimmed } : tool)),
  }))
}

export function deleteTool(chest: PdfToolChest, setId: string, toolId: string): PdfToolChest {
  return mapSet(chest, setId, (set) => ({
    ...set,
    tools: set.tools.filter((tool) => tool.id !== toolId),
  }))
}

/** Moves a tool up (`-1`) or down (`1`) in its set; at an end it stays. */
export function moveTool(
  chest: PdfToolChest,
  setId: string,
  toolId: string,
  step: -1 | 1,
): PdfToolChest {
  return mapSet(chest, setId, (set) => {
    const from = set.tools.findIndex((tool) => tool.id === toolId)
    const to = from + step
    if (from < 0 || to < 0 || to >= set.tools.length) return set
    const tools = [...set.tools]
    ;[tools[from], tools[to]] = [tools[to], tools[from]]
    return { ...set, tools }
  })
}

/**
 * Moves the tools `toolIds` of a set together, in their order in the set, so the first of them is
 * at `toIndex` of the new order (clamped; RO3): a drag, a keyboard move or Move to top. Ids not in
 * the set are ignored; a set left in its order keeps its object.
 */
export function moveTools(
  chest: PdfToolChest,
  setId: string,
  toolIds: readonly string[],
  toIndex: number,
): PdfToolChest {
  return mapSet(chest, setId, (set) => {
    const moving = new Set(toolIds)
    const moved = set.tools.filter((tool) => moving.has(tool.id))
    if (!moved.length) return set
    const rest = set.tools.filter((tool) => !moving.has(tool.id))
    const at = clamp(Math.round(toIndex), 0, rest.length)
    const tools = [...rest.slice(0, at), ...moved, ...rest.slice(at)]
    return tools.every((tool, index) => tool === set.tools[index]) ? set : { ...set, tools }
  })
}

/** The tool with `toolId` and its set, or null. */
export function findChestTool(
  chest: PdfToolChest,
  toolId: string,
): { set: PdfToolSet; tool: PdfChestTool } | null {
  for (const set of chest.sets) {
    const tool = set.tools.find((t) => t.id === toolId)
    if (tool) return { set, tool }
  }
  return null
}

/**
 * Sets added from elsewhere (an `.auxxtools` file): every set and tool gets a new id, and a set
 * whose name is taken gets the next free one (`nextToolSetName`).
 */
export function mergeToolSets(
  chest: PdfToolChest,
  sets: readonly PdfToolSet[],
  newId: () => string = newPdfId,
): PdfToolChest {
  let next = chest
  for (const set of sets)
    next = addToolSet(next, nextToolSetName(next, set.name.trim() || DEFAULT_TOOL_SET_NAME), {
      newId,
      tools: structuredClone(set.tools).map((tool) => ({ ...tool, id: newId() })),
    })
  return next
}

// ── One tool (item views IV-3) ───────────────────────────────────────────────────────────────

/** The chest with the tool `toolId` replaced by `change(tool)`, its id kept; unknown: unchanged. */
export function updateTool(
  chest: PdfToolChest,
  toolId: string,
  change: (tool: PdfChestTool) => PdfChestTool,
): PdfToolChest {
  if (!findChestTool(chest, toolId)) return chest
  return {
    ...chest,
    sets: chest.sets.map((set) => ({
      ...set,
      tools: set.tools.map((tool) =>
        tool.id === toolId ? { ...change(tool), id: tool.id } : tool,
      ),
    })),
  }
}

/** Draw or Place for a tool (T1); Draw on a tool that cannot draw (`canDrawTool`) is ignored. */
export function setToolUse(chest: PdfToolChest, toolId: string, use: PdfToolUse): PdfToolChest {
  return updateTool(chest, toolId, (tool) =>
    use === 'draw' && !canDrawTool(tool) ? tool : { ...tool, use },
  )
}

/**
 * Update tool from selection: `next` (a tool captured from the selection) takes the place of
 * `toolId`, keeping its id, name and place in its set; its use stays when it still applies, else
 * the new content's default.
 */
export function replaceToolContent(
  chest: PdfToolChest,
  toolId: string,
  next: PdfChestTool,
): PdfToolChest {
  return updateTool(chest, toolId, (tool) => ({
    ...next,
    id: tool.id,
    name: tool.name,
    use: tool.use === 'draw' && !canDrawTool(next) ? defaultToolUse(next) : tool.use,
  }))
}
