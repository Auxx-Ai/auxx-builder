/**
 * Which agent tools Auxx PDF as its own app offers: every registry leaves out the ones that only
 * work with a design, an estimate, a cost book or a cloud workspace, so no transport lists them.
 */
import { PDF_ONLY } from '../../config/app-edition'

const FULL_APP_TOOLS: ReadonlySet<string> = new Set([
  // Designs
  'compare_model_to_sheet',
  'create_document',
  'import_design',
  'list_design_templates',
  'model_takeoff',
  'register_sheet',
  // Estimates and cost books
  'accept_template_changes',
  'add_family_to_book',
  'apply_takeoff_template',
  'get_condition_costs',
  'list_takeoff_templates',
  'list_template_changes',
  'preview_family_move',
  // Workspaces
  'move_project',
])

/** The tools of `tools` this app offers. */
export const toolsOfEdition = <T extends { name: string }>(
  tools: readonly T[],
  pdfOnly = PDF_ONLY,
): readonly T[] => (pdfOnly ? tools.filter((tool) => !FULL_APP_TOOLS.has(tool.name)) : tools)
