/**
 * The PDF app's agent tools, registered by the PDF app while a PDF is open
 * (`./use-pdf-agent-host.ts`). `get_context`, `undo`, `redo` and `apply_batch` share their names
 * with the design tools; the open document's kind picks which runs.
 *
 * Adding tools: a new file exports its read tools and its edit tools (`definePdfEditTool`, which
 * gives them `dryRun`) as lists, and adds one line to `PDF_READ` or `PDF_BATCHABLE` below; edit
 * tools listed in `PDF_BATCHABLE` also run inside `apply_batch`.
 */
import { withAgentNeeds } from '../../agent/core/needs'
import type { AnyAgentTool } from '../../agent/core/types'
import { PDF_ARRANGE_TOOLS } from './arrange-tools'
import { PDF_IMAGE_ASYNC_TOOLS, PDF_IMAGE_READ_TOOLS } from './image-tools'
import { PDF_AUTO_SETUP_TOOLS } from './auto-setup-tools'
import { pdfBatchTool } from './batch'
import { PDF_COLLECTION_TOOLS } from './collection-tools'
import { PDF_COMBINE_TOOLS } from './combine-tools'
import type { PdfEditTool } from './define'
import { PDF_HISTORY_TOOLS, PDF_MARKUP_EDIT_TOOLS } from './edit-tools'
import { PDF_COUNT_ITEM_EDIT_TOOLS } from './count-item-tools'
import { PDF_HOLE_EDIT_TOOLS } from './hole-tools'
import { PDF_FIELD_EDIT_TOOLS, PDF_FIELD_READ_TOOLS } from './field-tools'
import { PDF_FORMAT_TOOLS } from './format-tools'
import { LIST_CONDITIONS_TOOL, withGuideBlocks } from './guide-block'
import { checkFormFieldText } from '../forms/formats'
import { agentFormDetector } from './form-detector'
import { createPdfFormTools } from './form-tools'
import { PDF_OUTPUT_ASYNC_TOOLS, PDF_OUTPUT_READ_TOOLS } from './output-tools'
import { PDF_PAGE_ASYNC_TOOLS, PDF_PAGE_EDIT_TOOLS, PDF_PAGE_READ_TOOLS } from './page-tools'
import { PDF_TOOL_NEEDS } from './needs'
import { PDF_READ_TOOLS } from './read-tools'
import { PDF_TAKEOFF_EDIT_TOOLS, PDF_TAKEOFF_READ_TOOLS } from './takeoff-tools'
import { PDF_VISUAL_SEARCH_EDIT_TOOLS } from './count-symbols-tool'
import { PDF_VISUAL_SEARCH_SAVED_TOOLS } from './visual-search-saved-tools'
import { PDF_ROOM_TOOLS } from './room-tools'

/** The form tools with Detect (`FA-i`) and the format and range check (`FA-f`). */
const PDF_FORM_TOOLS = createPdfFormTools({
  detect: agentFormDetector,
  validateValue: checkFormFieldText,
})

/** The registry group of the PDF app's tools. */
export const PDF_AGENT_TOOL_GROUP = 'pdf'

/** Read tools, one line per file. */
const PDF_READ: readonly AnyAgentTool[] = [
  // Context, pages, text, markups, measurements, takeoff, render_page.
  ...PDF_READ_TOOLS,
  // Library PDFs, takeoff setup, find text, markup details, templates; and the edit tools that need
  // asynchronous work first (insert_pages, place_image, export_pdf, apply_template), which
  // apply_batch cannot run.
  ...PDF_PAGE_READ_TOOLS,
  ...PDF_PAGE_ASYNC_TOOLS,
  // Place_image (data, path, url, assetId), import_images and find_assets.
  ...PDF_IMAGE_ASYNC_TOOLS,
  ...PDF_IMAGE_READ_TOOLS,
  ...PDF_TAKEOFF_READ_TOOLS,
  // takeoff-fields.md: list_takeoff_fields and get_takeoff_fields.
  ...PDF_FIELD_READ_TOOLS,
  ...PDF_OUTPUT_READ_TOOLS,
  ...PDF_OUTPUT_ASYNC_TOOLS,
  // FA-l: list_form_fields, and the form edits that read the file's fields first, with Detect
  // (FA-i) and the value check (FA-f).
  ...PDF_FORM_TOOLS.read,
  ...PDF_FORM_TOOLS.async,
  // Get_auto_setup and apply_auto_setup (they read the drawing index first).
  ...PDF_AUTO_SETUP_TOOLS,
  // List_visual_searches and rerun_visual_search (the re-run reads pages first).
  ...PDF_VISUAL_SEARCH_SAVED_TOOLS,
  // Detect_rooms and take_off_rooms (they read the page and run the rooms pass first).
  ...PDF_ROOM_TOOLS,
]

/** Edit tools `apply_batch` can run, one line per file. */
const PDF_BATCHABLE: readonly PdfEditTool[] = [
  // Markups, calibration, measurements, conditions.
  ...PDF_MARKUP_EDIT_TOOLS,
  // Format_text, match_properties, convert_markups.
  ...PDF_FORMAT_TOOLS,
  // Combine_markups.
  ...PDF_COMBINE_TOOLS,
  // Arrange, align, distribute, move, rotate, copy, group, lock.
  ...PDF_ARRANGE_TOOLS,
  // Manage_layers, manage_statuses, manage_comments.
  ...PDF_COLLECTION_TOOLS,
  // Pages, labels, headers and footers, stamps, links.
  ...PDF_PAGE_EDIT_TOOLS,
  // Conditions, folders, summary, views, zones, scales.
  ...PDF_TAKEOFF_EDIT_TOOLS,
  // HF17: set_hole_fields.
  ...PDF_HOLE_EDIT_TOOLS,
  // Manage_count_items.
  ...PDF_COUNT_ITEM_EDIT_TOOLS,
  // takeoff-fields.md: set_takeoff_field and manage_takeoff_fields (in place of set_edge_tags and
  // the category set and value tools: an edge's tags are a tags field's values, F10).
  ...PDF_FIELD_EDIT_TOOLS,
  // FA-l: reset_form.
  ...PDF_FORM_TOOLS.batchable,
  // Place_symbol_counts (Count as for a find_symbols search).
  ...PDF_VISUAL_SEARCH_EDIT_TOOLS,
]

// The tools that touch a condition carry a guide block (`./guide-block.ts`); list_conditions.
export const PDF_AGENT_TOOLS: readonly AnyAgentTool[] = Object.freeze(
  // H2: what each tool needs beyond the PDF (`./needs.ts`).
  withAgentNeeds(
    withGuideBlocks([
      ...PDF_READ,
      LIST_CONDITIONS_TOOL,
      ...PDF_BATCHABLE,
      ...PDF_HISTORY_TOOLS,
      pdfBatchTool(PDF_BATCHABLE),
    ] as AnyAgentTool[]),
    PDF_TOOL_NEEDS,
  ),
)
