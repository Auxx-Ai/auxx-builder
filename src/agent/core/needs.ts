/**
 * What a tool needs beyond its document: a runner advertises what it provides, and a call of a tool
 * whose needs it does not provide is refused with them (`needsRefusal`) instead of failing half way
 * or timing out. The kinds declare their tools' needs in one table each (`withAgentNeeds`):
 * `src/agent/tools/needs.ts`, `src/pdf/agent/needs.ts`, `src/estimator/agent/needs.ts`;
 * `src/agent/headless/needs.test.ts` checks that a tool reaching a capability declares it.
 */
import { APP_NAME } from '../../config/app-edition'
import type { AnyAgentTool } from './types'

/**
 * - `render`: a WebGL picture of a view (`render_view`, view exports);
 * - `canvas`: a 2D canvas (page pictures, PDF pages drawn as underlays, export with images);
 * - `pdf-content`: the page content of a PDF file read by pdf.js (text, linework, the drawing index);
 * - `pdf-content-set`: page content of many pages in one call (the drawing index built over a set,
 *   detection over many pages): more than a Worker reads in one call, the container's;
 * - `kernel`: the manifold-3d geometry kernel (`loadKernel`);
 * - `solvers`: the relationship solvers (planegcs, Ondsel);
 * - `library`: other documents of the library (by id, a Set's members, quantity sources);
 * - `assets`: the asset store (stored files: images, PDF sources).
 */
export const AGENT_NEEDS = [
  'render',
  'canvas',
  'pdf-content',
  'pdf-content-set',
  'kernel',
  'solvers',
  'library',
  'assets',
] as const
export type AgentNeed = (typeof AGENT_NEEDS)[number]

/** What each need is, in a refusal. */
export const AGENT_NEED_LABELS: Readonly<Record<AgentNeed, string>> = {
  render: 'a rendered view',
  canvas: 'a drawing canvas',
  'pdf-content': "the PDF file's page content",
  'pdf-content-set': 'the page content of many pages at once',
  kernel: 'the geometry kernel',
  solvers: 'the relationship solvers',
  library: 'the other documents of the library',
  assets: 'the stored files',
}

/** The needs of `tool` that `provided` lacks, in `AGENT_NEEDS` order. */
export function missingAgentNeeds(
  tool: Pick<AnyAgentTool, 'needs'>,
  provided: ReadonlySet<AgentNeed>,
): AgentNeed[] {
  return AGENT_NEEDS.filter((need) => tool.needs?.includes(need) && !provided.has(need))
}

/** The refusal of tool `name`, which needs `missing` where the call ran. */
export function needsRefusal(name: string, missing: readonly AgentNeed[]): string {
  const named = missing.map((need) => `${AGENT_NEED_LABELS[need]} (needs: ${need})`)
  const list =
    named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : (named[0] ?? '')
  return `${name} needs ${list}, which ${named.length > 1 ? 'are' : 'is'} not available where the document is open without a window. Open the document in ${APP_NAME} to use it.`
}

/**
 * The error a runner's port throws when a tool reaches a capability the runner does not provide;
 * its message names the need as `(needs: <need>)`, which the needs tests read back.
 */
export class AgentNeedReached extends Error {
  constructor(readonly need: AgentNeed) {
    super(
      `This needs ${AGENT_NEED_LABELS[need]} (needs: ${need}), which is not available where the document is open without a window.`,
    )
    this.name = 'AgentNeedReached'
  }
}

/** A port whose every member throws `need`'s `AgentNeedReached` (a port the runner does not have). */
export function throwingPort<T extends object>(need: AgentNeed): T {
  return new Proxy({} as T, {
    get(_target, property) {
      if (property === 'then' || typeof property === 'symbol') return undefined
      return () => {
        throw new AgentNeedReached(need)
      }
    },
  })
}

/** The needs a refusal names (`(needs: <need>)`), in order of appearance. */
export function needsNamedIn(reason: string): AgentNeed[] {
  const out: AgentNeed[] = []
  for (const match of reason.matchAll(/\(needs: ([a-z-]+)\)/g)) {
    const need = match[1] as AgentNeed
    if (AGENT_NEEDS.includes(need) && !out.includes(need)) out.push(need)
  }
  return out
}

/**
 * `tools` with the needs of `table` (tool name → needs) declared: a copy of each tool named, the
 * others as they are. A tool's own `needs` stay, joined with the table's.
 */
export function withAgentNeeds<T extends AnyAgentTool>(
  tools: readonly T[],
  table: Readonly<Record<string, readonly AgentNeed[]>>,
): T[] {
  return tools.map((tool) => {
    const listed = Object.hasOwn(table, tool.name) ? table[tool.name] : undefined
    if (!listed?.length) return tool
    const needs = AGENT_NEEDS.filter((need) => listed.includes(need) || tool.needs?.includes(need))
    return Object.freeze({ ...tool, needs })
  })
}

/**
 * `tools` with the optional needs of `table` declared (`AgentTool.optionalNeeds`: needs only some
 * inputs or some runners reach, where the tool refuses on its own without them).
 */
export function withAgentOptionalNeeds<T extends AnyAgentTool>(
  tools: readonly T[],
  table: Readonly<Record<string, readonly AgentNeed[]>>,
): T[] {
  return tools.map((tool) => {
    const listed = Object.hasOwn(table, tool.name) ? table[tool.name] : undefined
    if (!listed?.length) return tool
    const optionalNeeds = AGENT_NEEDS.filter(
      (need) => listed.includes(need) || tool.optionalNeeds?.includes(need),
    )
    return Object.freeze({ ...tool, optionalNeeds })
  })
}
