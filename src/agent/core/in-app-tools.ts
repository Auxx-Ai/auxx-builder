/**
 * The in-app agent's tools per document kind: each turn lists the cloud tools, the gateway tools
 * and the takeoff guide tools, then only these document tools of the active document's kind, most
 * used first: the turn's policy reads them (edit or read, dry runs), and only the kind's core below
 * is given definitions. Every other document tool stays reachable through `list_document_tools` /
 * `call_document_tool` (found by a query, no longer named in a list, so this list has no cap). A
 * short list keeps weaker models reliable and the prompt's cacheable prefix small (the IA-0 spike
 * measured ~28,000 tokens of tool definitions per step with "the first 40" of a kind).
 *
 * The order here is the order the tools are offered in (a stable order keeps the provider's prompt
 * cache warm across steps). `in-app-tools.test.ts` checks every name against the kind's registry.
 */

export type InAppToolKind = 'design' | 'pdf' | 'estimate' | 'cost-book'

const DESIGN = [
  'get_context',
  'list_records',
  'get_records',
  'get_record_details',
  'get_properties',
  'get_findings',
  'explain_finding',
  'get_schedule',
  'list_types',
  'describe_type',
  'list_catalog_types',
  'render_view',
  'measure',
  'distance_between',
  'get_bounds',
  'select',
  'zoom_to',
  'create_wall',
  'create_opening',
  'place_object',
  'place_lift',
  'place_mirror',
  'create_floor',
  'create_roof',
  'create_beam',
  'create_level',
  'create_dimension',
  'create_text',
  'create_plan_view',
  'create_section',
  'move',
  'rotate',
  'copy',
  'delete',
  'set_type',
  'set_properties',
  'set_wall_elevation',
  'break_up_stacked_walls',
  'set_primary_host',
  'update_wall_type',
  'rename',
  'apply_batch',
  'undo',
  'redo',
  'revert_agent_edits',
] as const

const PDF = [
  'get_context',
  'list_pages',
  'get_page_text',
  'find_text',
  'render_page',
  'get_page_geometry',
  'list_sheets',
  'analyze_document',
  'read_legend',
  'read_table',
  'to_real',
  'list_markups',
  'get_markup_details',
  'get_measurements',
  'get_takeoff',
  'check_takeoff',
  'get_takeoff_setup',
  'list_conditions',
  'get_condition_costs',
  'list_templates',
  'set_page_scales',
  'create_measurement',
  'create_markup',
  'set_markup_properties',
  'reset_label_position',
  'move_markups',
  'copy_markups',
  'delete_markups',
  'assign_condition',
  'create_condition',
  'edit_condition',
  'place_symbol_counts',
  'detect_rooms',
  'take_off_rooms',
  'apply_template',
  'manage_comments',
  'apply_batch',
  'undo',
  'redo',
  'revert_agent_edits',
] as const

const ESTIMATE = [
  'get_context',
  'compute_estimate',
  'get_totals',
  'list_lines',
  'get_lines',
  'get_estimate_issues',
  'get_estimate_scope',
  'query_cost_book',
  'try_assembly',
  'get_line_rows',
  'read_source_quantities',
  'get_source_changes',
  'list_model_bindings',
  'list_revisions',
  'compare_estimates',
  'get_proposal_summary',
  'make_proposal',
  'accept_source_changes',
  'bind_model',
  'take_off_elements',
  'add_lines',
  'edit_lines',
  'delete_lines',
  'set_globals',
  'set_markups',
  'set_estimate_info',
  'set_assembly_choices',
  'rerun_assembly',
  'copy_from_book',
  'add_line_rows',
  'edit_line_rows',
  'read_from_takeoff',
  'set_scope_notes',
  'save_revision',
  'apply_batch',
  'undo',
  'redo',
  'revert_agent_edits',
] as const

/** A cost book has fewer than 40 tools: every one is listed. */
const COST_BOOK = [
  'get_context',
  'list_book_records',
  'get_book_records',
  'list_change_requests',
  'try_assembly',
  'check_benchmarks',
  'list_import_sources',
  'list_conceptual_templates',
  'set_book_items',
  'set_assemblies',
  'set_rate_lists',
  'set_rate_tables',
  'set_benchmarks',
  'set_lookup_tables',
  'set_formulas',
  'set_book_globals',
  'set_book_pricing',
  'delete_book_records',
  'decide_change_request',
  'build_rate_table_from_estimates',
  'build_rate_table_from_actuals',
  'import_files',
  'import_file',
  'new_conceptual_estimate',
  'apply_batch',
  'undo',
  'redo',
  'revert_agent_edits',
] as const

export const IN_APP_TOOLS: Readonly<Record<InAppToolKind, readonly string[]>> = {
  design: DESIGN,
  pdf: PDF,
  estimate: ESTIMATE,
  'cost-book': COST_BOOK,
}

/**
 * Of a kind's tools above, the ones the in-app agent is given with their definitions; the others it
 * finds with `list_document_tools { query }` (or `{ group }`) and runs through
 * `call_document_tool`. Every step pays for each listed definition again, so a kind's core is what
 * its first steps use, under the 10k budget with the shell on (`tool-list.test.ts`). Order as
 * above. A kind not named here would list all of its tools.
 *
 * `check_takeoff` joined the PDF core, and `get_sheet_index`, `to_real` and `redo` left it (a
 * drawing view's real coordinates serve modeling from a sheet more than a takeoff, and the indexer
 * and modeling roles are given them; redo is rare).
 *
 * `get_sheet_index` is `list_sheets { withViews }` and `calibrate_page` is `set_page_scales {
 * pageIds }`, so both left the PDF list; `count_symbols` is `place_symbol_counts`.
 *
 * Every kind has a core.
 * - **PDF:** `delete_markups` and `assign_condition` left it, for at least 500 tokens of margin
 *   under the 10k budget: neither was called in the 15 local dev conversations (October 22 to 29;
 *   `get_page_geometry`, the most called tool through the gateway, stays out at about 800 tokens).
 *   Tools a takeoff never needs (AT10: `compare_model_to_sheet`, `get_sheet_links`,
 *   `collect_references`, `compare_grids`, `get_view_fit`, `list_visual_searches`,
 *   `rerun_visual_search`) are in neither the core nor the list; search finds them.
 * - **Design, estimate and cost book:** picked by judgment (no usage data for these kinds), to
 *   re-pick from `AS-0`'s `agent-tool-call` lines: what a modeling session, an estimate edit and a
 *   cost-book edit call in their first ten steps.
 */
const PDF_CORE = [
  'get_context',
  'list_pages',
  'get_page_text',
  'find_text',
  'render_page',
  'list_sheets',
  'list_markups',
  'get_measurements',
  'get_takeoff',
  'check_takeoff',
  'get_takeoff_setup',
  'list_conditions',
  'set_page_scales',
  'create_measurement',
  'create_condition',
  'apply_batch',
  'undo',
  'revert_agent_edits',
] as const satisfies readonly (typeof PDF)[number][]

/** A modeling session: read the model, look at it, draw walls, openings, floors and lifts, change them. */
const DESIGN_CORE = [
  'get_context',
  'list_records',
  'get_records',
  'get_properties',
  'list_types',
  'render_view',
  'create_wall',
  'create_opening',
  'place_lift',
  'create_floor',
  'move',
  'delete',
  'set_type',
  'set_properties',
  'apply_batch',
  'undo',
  'revert_agent_edits',
] as const satisfies readonly (typeof DESIGN)[number][]

/** An estimate edit: compute and read lines and issues, find cost data, add and change lines, accept source changes. */
const ESTIMATE_CORE = [
  'get_context',
  'compute_estimate',
  'get_totals',
  'list_lines',
  'get_lines',
  'get_estimate_issues',
  'query_cost_book',
  'accept_source_changes',
  'add_lines',
  'edit_lines',
  'delete_lines',
  'apply_batch',
  'undo',
  'revert_agent_edits',
] as const satisfies readonly (typeof ESTIMATE)[number][]

/**
 * A cost-book edit: read records, try an assembly, change items, assemblies, rates and globals.
 * Left out: the imports, the rate-table builders, conceptual estimates, benchmarks' and pricing's
 * edits (large schemas, rare).
 */
const COST_BOOK_CORE = [
  'get_context',
  'list_book_records',
  'get_book_records',
  'list_change_requests',
  'try_assembly',
  'set_book_items',
  'set_assemblies',
  'set_rate_lists',
  'set_rate_tables',
  'set_book_globals',
  'delete_book_records',
  'decide_change_request',
  'apply_batch',
  'undo',
  'revert_agent_edits',
] as const satisfies readonly (typeof COST_BOOK)[number][]

/**
 * Each kind's core. A project's is the PDF's: its sheets run the PDF tools (the in-app runner's
 * `project` kind, the desktop MCP's fixed list).
 */
export const IN_APP_CORE_TOOLS: Readonly<
  Partial<Record<InAppToolKind | 'project', readonly string[]>>
> = {
  design: DESIGN_CORE,
  pdf: PDF_CORE,
  estimate: ESTIMATE_CORE,
  'cost-book': COST_BOOK_CORE,
  project: PDF_CORE,
}

/** Whether the in-app agent is given `name`'s definition for a document of `kind`. */
export function inAppCoreTool(kind: string | null | undefined, name: string): boolean {
  const core =
    kind && kind in IN_APP_CORE_TOOLS
      ? IN_APP_CORE_TOOLS[kind as keyof typeof IN_APP_CORE_TOOLS]
      : null
  return core ? core.includes(name) : true
}

/** The core of `kind` (every kind has one), in order; an unknown kind has none. */
export function inAppCoreToolsFor(kind: string | null | undefined): readonly string[] {
  return (kind && IN_APP_CORE_TOOLS[kind as keyof typeof IN_APP_CORE_TOOLS]) || []
}

/** The listed document tools of `kind`, in order; an unknown kind lists none (the gateway reaches them). */
export function inAppToolsFor(kind: string | null | undefined): readonly string[] {
  return kind && kind in IN_APP_TOOLS ? IN_APP_TOOLS[kind as InAppToolKind] : []
}
