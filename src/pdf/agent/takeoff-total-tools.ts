/**
 * The takeoff totals tools (one agent path): `get_takeoff_totals` works out a project's totals as
 * the Summary does (the same reader), and `set_takeoff_total` adds, edits or removes one by the
 * functions the Totals tab uses (`../project/project-totals.ts`), one step of the project's history
 * (`undo { scope: "project" }`). Registered with the set tools, so they run with any document open
 * or none. A book's own totals are the template's (`addTotal`,
 * `src/takeoff/contract/template-edits.ts`), and reach a project by `list_template_changes`.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { agentQuantitySource } from '../../agent/core/quantities'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { fullAppText } from '../../config/app-edition'
import { takeoffPorts } from '../../takeoff/contract/ports'
import type { TakeoffBookTemplate } from '../../takeoff/contract/template'
import { createTakeoffReader } from '../../takeoff/reader'
import { addProjectTotal, editProjectTotal, removeProjectTotal } from '../project/project-totals'
import { setIdField, setIdFor, type SetToolDeps, setTool } from './set-tools'
import { newId } from './ids'

const LABEL = 'Change a takeoff total'

async function templatesOf(projectId: string): Promise<readonly TakeoffBookTemplate[]> {
  const ports = await takeoffPorts()
  return 'templates' in ports
    ? (ports as unknown as { templates: { projectTemplates: typeof templatesOf } }).templates
        .projectTemplates(projectId)
        .catch(() => [])
    : []
}

const readerFor = (deps: SetToolDeps, host: AgentHostBase | null) =>
  createTakeoffReader({
    quantities: () => agentQuantitySource(host),
    readProject: (id) => deps.editor.read(id),
    hasLibraryCopy: async () => true,
    subscribe: () => () => {},
    workbook: {
      categoryTotals: (request) => agentQuantitySource(host).categoryTotals(null, request),
      templates: templatesOf,
    },
  })

export function createTakeoffTotalTools(deps: SetToolDeps): AnyAgentTool[] {
  const read = setTool({
    name: 'get_takeoff_totals',
    title: 'Get takeoff totals',
    description:
      'PO17: a project’s takeoff totals, each worked out from the drawing: `name`, `formula`, `value` in `unit` (null reads "–": nothing to add up, no warning), `units` it may be shown in, `shown` on the Summary, `error`, `partial` (it covers only the sheets read so far, with the wording) and `corrections` it took. A total adds up a measure or field across objects and stands alone' +
      fullAppText(': it is not paired with an estimate') +
      '. Changes nothing.',
    effect: 'read',
    input: z.strictObject({ setId: setIdField }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const totals = await readerFor(deps, host).workbook?.totals(id)
      if (!totals) return agentRefusal('Totals cannot be read here.')
      if ('refusal' in totals) return agentRefusal(totals.refusal)
      return agentOk({ setId: id, totals })
    },
  })
  const write = setTool({
    name: 'set_takeoff_total',
    title: 'Set a takeoff total',
    description:
      'Adds a project takeoff total (no `id`), edits one (`id`), or removes one (`id`, `remove: true`). `formula` reads `[Measure or field | Filter = a, b | …]`, such as `[Volume | Production = Tower basement, Tower typical]`, `[Area | Family = PT decks] / 2` or `[SFED] - [PT deck SF]`: `Family =` and `Tab =` filter by folder, any other name by a field, and a bracket with no filter may read another total by name. Kinds must fit (`[Volume] + [Area]` is refused) and cycles are refused. `unit` is the code of a unit from get_takeoff_totals; `shown` lists it on the Summary. Moves no price. One step of the project’s history (undo { scope: "project" }). dryRun: true checks it.',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      id: z.string().min(1).optional().describe('The total to edit or remove; absent: a new one.'),
      name: z.string().min(1).max(200).optional(),
      formula: z.string().max(2000).optional(),
      unit: z
        .string()
        .min(1)
        .max(20)
        .nullable()
        .optional()
        .describe('Null: the default of its kind.'),
      shown: z.boolean().optional(),
      remove: z.boolean().optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const totalId = newId()
      const change = (project: Parameters<typeof removeProjectTotal>[0]) => {
        if (input.id && input.remove) return removeProjectTotal(project, input.id)
        if (input.id)
          return editProjectTotal(project, input.id, {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.formula !== undefined ? { formula: input.formula } : {}),
            ...(input.unit !== undefined ? { unit: input.unit ?? undefined } : {}),
            ...(input.shown !== undefined ? { shown: input.shown } : {}),
          })
        if (input.name === undefined || input.formula === undefined)
          return 'A new total needs a name and a formula.'
        return addProjectTotal(project, {
          id: totalId,
          name: input.name,
          formula: input.formula,
          ...(input.unit ? { unit: input.unit } : {}),
          ...(input.shown !== undefined ? { shown: input.shown } : {}),
        })
      }
      if (input.dryRun) {
        const next = change(await deps.editor.read(id))
        return typeof next === 'string'
          ? agentRefusal(next)
          : agentOk({ setId: id, dryRun: true, ok: true })
      }
      const outcome = await deps.editor.edit(id, LABEL, async (project) => change(project))
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: id,
        ...(input.remove ? { removed: input.id } : { id: input.id ?? totalId }),
      })
    },
  })
  return [read, write]
}
