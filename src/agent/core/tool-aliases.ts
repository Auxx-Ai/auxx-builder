/**
 * Old agent tool names that keep working for one release, then are refused (AT2). One table for
 * every registry (`registry.ts`), `apply_batch` (`src/pdf/agent/batch.ts`) and the cloud's MCP
 * session (`server/agent/tool-host.ts`). An old name is never listed or searched: it is not a
 * registered tool, only a route to one.
 *
 * - **`PJ-1`**: the Set became the project, so the `*_set` names run the project tools.
 * - **`AT-5`**: merges and renames. Some old names run the new tool with their input reshaped
 *   (`route`): a mode folded into another tool (`calibrate_page` into `set_page_scales`,
 *   `get_sheet_index` into `list_sheets { withViews }`), a scope (`undo_project_edit` is `undo {
 *   scope: "project" }`) or an action split off (`manage_zones`' actions went to three tools).
 * - **`OP-5`**: one definition per tool across both servers. The cloud MCP's own tools took
 *   snake_case inputs (`document_id`, `set_id`, `folder_id`, `with_set`); they take the desktop's
 *   camelCase now, and the old field names keep working (`AGENT_INPUT_FIELD_ALIASES`, applied by
 *   `resolveAgentToolCall` to every tool's input).
 *
 * **Refusing them after the release:** add the release to `REFUSED_ALIAS_RELEASES`. Its old names
 * are then refused with the new form to call (`retiredToolRefusal`), and the old forms a tool keeps
 * itself (`list_pages` with a project's id) check `aliasReleaseRefused`. A release later, delete
 * its entries here and those checks.
 *
 * Imports nothing, so the registry stays free of zod and of either app.
 */

/** A release whose renames this table carries. */
export type AgentAliasRelease = 'PJ-1' | 'AT-5' | 'OP-5' | 'TF-1'

/**
 * The releases whose old names are refused now. Add `'AT-5'` one release after `AT-5` shipped
 * (AT2): every `AT-5` entry below is then refused, naming its new form.
 */
export const REFUSED_ALIAS_RELEASES: ReadonlySet<AgentAliasRelease> = new Set<AgentAliasRelease>([])

/** Whether the old names and forms of `release` are refused now. */
export const aliasReleaseRefused = (release: AgentAliasRelease): boolean =>
  REFUSED_ALIAS_RELEASES.has(release)

type Input = Record<string, unknown>

/** What an old call is now: the tool and input to run, or why it is refused. */
type Routed = { to?: string; input: Input } | { refusal: string }

/** One old name. */
export interface AgentToolAlias {
  /** The tool the old name runs now (when `route` does not name another). */
  to: string
  /** The release that renamed it. */
  release: AgentAliasRelease
  /**
   * The old input as the current tool takes it, when its shape changed: the tool (default `to`)
   * and its input, a refusal, or null when the call is not the old form (a current name that also
   * had an old form, such as `detect_page_labels { apply }`: run as it is).
   */
  route?(input: Input): Routed | null
  /** The new form, for the refusal after the release (default `to`). */
  use?: string
}

const without = (input: Input, omit: readonly string[]): Input =>
  Object.fromEntries(Object.entries(input).filter(([key]) => !omit.includes(key)))

/**
 * `manage_zones`' zone actions by the action of edit_zones that has them now. Its set and value
 * actions are category sets', retired by TF-1 for manage_takeoff_fields (refused, below).
 */
const ZONE_ACTIONS: Readonly<Record<string, string>> = {
  create_zone: 'create_zone',
  set_zone_values: 'set_zone_fields',
  reshape_zone: 'reshape_zone',
  rename_zone: 'rename_zone',
  set_color: 'set_color',
}

/**
 * Category sets, their values and edge tags are takeoff fields. The old tools' inputs do not map
 * one to one, so a call is refused naming the new form.
 */
const TAKEOFF_FIELDS_TOOLS =
  'list_takeoff_fields, get_takeoff_fields, set_takeoff_field (values by hand, on edges, zones and defaults) and manage_takeoff_fields (add_field, edit_field, delete_field, add_choice)'

const retiredForFields = (name: string, to: string, use: string): AgentToolAlias => ({
  to,
  release: 'TF-1',
  route: () => ({
    refusal: `${name} is retired: category sets and edge tags are takeoff fields now. Call ${use}; see ${TAKEOFF_FIELDS_TOOLS}.`,
  }),
  use,
})

const MANAGE_ZONES_SPLIT =
  'edit_zones (create_zone, set_zone_fields, reshape_zone, rename_zone, set_color, set_tint) or manage_takeoff_fields (add_field, edit_field, delete_field, add_choice) for what were category sets and their values'

/** Old name → what it runs now. */
export const AGENT_TOOL_ALIASES: Readonly<Record<string, AgentToolAlias>> = Object.freeze({
  // The set tools under their project names.
  get_set: { to: 'get_project', release: 'PJ-1' },
  open_set: { to: 'open_project', release: 'PJ-1' },
  add_to_set: { to: 'add_to_project', release: 'PJ-1' },
  get_set_findings: { to: 'get_project_findings', release: 'PJ-1' },
  undo_set_edit: { to: 'undo_project_edit', release: 'PJ-1' },
  // Merges.
  get_sheet_index: {
    to: 'list_sheets',
    release: 'AT-5',
    route: (input) => ({ input: { ...input, withViews: true } }),
    use: 'list_sheets { withViews: true }',
  },
  calibrate_page: {
    to: 'set_page_scales',
    release: 'AT-5',
    // Its own old field `ids` (pages, AT2) is `pageIds` too.
    route: (input) => {
      if (!('ids' in input)) return { input }
      if ('pageIds' in input && JSON.stringify(input.pageIds) !== JSON.stringify(input.ids))
        return {
          refusal: '"ids" is the old name of "pageIds"; give one of them (the two differ).',
        }
      return { input: { ...without(input, ['ids']), pageIds: input.ids } }
    },
    use: 'set_page_scales { pageIds, ratio | a, b, realLength, unit }',
  },
  undo_project_edit: {
    to: 'undo',
    release: 'AT-5',
    route: (input) => ({ input: { ...input, scope: 'project' } }),
    use: 'undo { scope: "project" }',
  },
  undo_board_edit: {
    to: 'undo',
    release: 'AT-5',
    route: (input) => ({ input: { ...input, scope: 'board' } }),
    use: 'undo { scope: "board" }',
  },
  // The category and edge tag tools became the field tools.
  manage_category_sets: retiredForFields(
    'manage_category_sets',
    'manage_takeoff_fields',
    'manage_takeoff_fields { action: "add_field" | "edit_field" | "delete_field" }',
  ),
  manage_category_values: retiredForFields(
    'manage_category_values',
    'manage_takeoff_fields',
    'manage_takeoff_fields { action: "add_choice" | "edit_field" }',
  ),
  set_edge_tags: retiredForFields(
    'set_edge_tags',
    'set_takeoff_field',
    'set_takeoff_field on edges (a tags field)',
  ),
  manage_zones: {
    to: 'edit_zones',
    release: 'AT-5',
    route: (input) => {
      const action = typeof input.action === 'string' ? ZONE_ACTIONS[input.action] : undefined
      return action
        ? { to: 'edit_zones', input: { ...input, action } }
        : {
            refusal: `manage_zones is now ${MANAGE_ZONES_SPLIT}: call the one with your action.`,
          }
    },
    use: MANAGE_ZONES_SPLIT,
  },
  detect_page_labels: {
    to: 'detect_page_labels',
    release: 'AT-5',
    // `apply` was the read's edit mode: `apply: true` is apply_page_labels now.
    route: (input) =>
      'apply' in input
        ? {
            to: input.apply === true ? 'apply_page_labels' : 'detect_page_labels',
            input: without(input, ['apply']),
          }
        : null,
    use: 'detect_page_labels to read the labels, apply_page_labels to set them',
  },
  // Renames.
  query_drawing: { to: 'query_elements', release: 'AT-5' },
  count_symbols: { to: 'place_symbol_counts', release: 'AT-5' },
  get_levels: { to: 'project_levels', release: 'AT-5' },
} satisfies Record<string, AgentToolAlias>)

/**
 * Old input field names by tool, each with the field it is now. Only the cloud MCP's own tools had
 * them; the same tools in the app (`get_project`, `open_document`, `create_document`,
 * `list_documents`) took camelCase already.
 */
export const AGENT_INPUT_FIELD_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> =
  Object.freeze({
    list_documents: { folder_id: 'folderId' },
    get_document_info: { document_id: 'documentId' },
    open_document: { document_id: 'documentId', with_set: 'withSet' },
    close_document: { document_id: 'documentId' },
    create_document: { folder_id: 'folderId', set_id: 'setId' },
    open_project: { set_id: 'setId' },
    get_project: { set_id: 'setId' },
    rename_document: { document_id: 'documentId' },
    move_document: { document_id: 'documentId', folder_id: 'folderId' },
  })

/** The release that renamed the fields of `AGENT_INPUT_FIELD_ALIASES`. */
const INPUT_FIELD_RELEASE: AgentAliasRelease = 'OP-5'

/**
 * `input` of tool `name` with its old field names (`AGENT_INPUT_FIELD_ALIASES`) under their current
 * names; a refusal when an old and a current name disagree, or after the release.
 */
export function aliasInputFields(
  name: string,
  input: unknown,
): { input: unknown } | { refusal: string } {
  const fields = AGENT_INPUT_FIELD_ALIASES[name]
  if (!fields || !input || typeof input !== 'object' || Array.isArray(input)) return { input }
  const given = input as Input
  const old = Object.keys(fields).filter((key) => Object.hasOwn(given, key))
  if (!old.length) return { input }
  if (aliasReleaseRefused(INPUT_FIELD_RELEASE))
    return {
      refusal: `${old.map((key) => `"${key}"`).join(', ')} ${old.length === 1 ? 'was' : 'were'} renamed in ${INPUT_FIELD_RELEASE}: give ${old.map((key) => fields[key]).join(', ')}.`,
    }
  const next: Input = without(given, old)
  for (const key of old) {
    const to = fields[key]!
    if (Object.hasOwn(given, to) && JSON.stringify(given[to]) !== JSON.stringify(given[key]))
      return {
        refusal: `"${key}" is the old name of "${to}"; give one of them (the two differ).`,
      }
    next[to] = given[key]
  }
  return { input: next }
}

/** The refusal of old name `name` after its release (`REFUSED_ALIAS_RELEASES`). */
export const retiredToolRefusal = (name: string, alias: AgentToolAlias): string =>
  `${name} was renamed in ${alias.release}: call ${alias.use ?? alias.to}.`

/** A call as it runs now: its tool and input, the old name it came by, or why it is refused. */
export type AgentToolCallRoute =
  | { name: string; input: unknown; alias?: string }
  | { refusal: string }

/** At most this many old names lead one to another (`undo_set_edit` → `undo_project_edit` → `undo`). */
const MAX_HOPS = 4

/**
 * Call `name` with `input` as it runs now: an old name (`AGENT_TOOL_ALIASES`) routed to its tool,
 * its input reshaped where the tool changed, and old input field names
 * (`AGENT_INPUT_FIELD_ALIASES`) renamed; refused when its release is refused. Any other name is
 * returned as it is.
 */
export function resolveAgentToolCall(name: string, input: unknown): AgentToolCallRoute {
  let current = name
  let value = input
  let alias: string | undefined
  for (let hop = 0; hop < MAX_HOPS && Object.hasOwn(AGENT_TOOL_ALIASES, current); hop++) {
    const entry = AGENT_TOOL_ALIASES[current]
    const object =
      value && typeof value === 'object' && !Array.isArray(value) ? (value as Input) : {}
    const routed = entry.route ? entry.route(object) : { input: value as Input }
    if (routed === null) break
    if (aliasReleaseRefused(entry.release)) return { refusal: retiredToolRefusal(current, entry) }
    if ('refusal' in routed) return routed
    alias ??= current
    const next = routed.to ?? entry.to
    value = routed.input
    if (next === current) break
    current = next
  }
  // Old field names of the tool's input.
  const fields = aliasInputFields(current, value)
  if ('refusal' in fields) return fields
  value = fields.input
  return alias ? { name: current, input: value, alias } : { name: current, input: value }
}

/** The current name of tool `name` called with `input` (an old name routed; see above). */
export function currentAgentToolName(name: string, input?: unknown): string {
  const routed = resolveAgentToolCall(name, input ?? {})
  return 'refusal' in routed ? name : routed.name
}
