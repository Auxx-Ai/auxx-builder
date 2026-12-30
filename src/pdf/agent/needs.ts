/**
 * What the PDF tools reach beyond the open PDF document, applied to `PDF_AGENT_TOOLS` and to the
 * read tools of every route (`./read-entry.ts`) with `withAgentNeeds`.
 * `src/agent/headless/needs.test.ts` fails when a tool reaches a need it does not declare here.
 * Needs only some inputs reach and that the tool refuses on its own when missing are not declared:
 * `create_measurement { rotate, snapToFill }` (the page's linework) and the form tools on a form
 * not yet adopted (the file's fields).
 */
import type { AgentNeed } from '../../agent/core/needs'

/** The read tools of every route: the drawing index of the library's PDFs. */
const DRAWING: readonly AgentNeed[] = ['pdf-content', 'library']
/** Sets, findings, guides and checklists: other library documents. */
const LIBRARY: readonly AgentNeed[] = ['library']

export const PDF_TOOL_NEEDS: Readonly<Record<string, readonly AgentNeed[]>> = {
  // The project's rows, read through the quantity port and written on the record.
  get_project_takeoff_sheet: LIBRARY,
  add_project_takeoff_rows: LIBRARY,
  edit_project_takeoff_rows: LIBRARY,
  // A move's $ effect, read through the project and its bids.
  preview_family_move: LIBRARY,
  // The sign-off on the project record, the workbook read through the lent ports.
  get_takeoff_sign_off: LIBRARY,
  sign_takeoff: LIBRARY,
  issue_takeoff: LIBRARY,
  export_takeoff: LIBRARY,
  // A cost book's takeoff template, previewed and applied on the project record.
  list_takeoff_templates: LIBRARY,
  // A project's totals, read and edited with any document open or none.
  get_takeoff_totals: LIBRARY,
  set_takeoff_total: LIBRARY,
  apply_takeoff_template: LIBRARY,
  add_family_to_book: LIBRARY,
  list_template_changes: LIBRARY,
  accept_template_changes: LIBRARY,
  // Library PDFs, pages from files, images, templates, export.
  list_library_pdfs: LIBRARY,
  insert_pages: ['pdf-content', 'library', 'assets'],
  place_image: ['assets'],
  import_images: ['assets'],
  find_assets: ['assets'],
  list_templates: LIBRARY,
  apply_template: LIBRARY,
  save_template: LIBRARY,
  export_pdf: ['canvas', 'assets'],
  // Any library PDF by documentId; page text and pictures from the drawn file.
  list_pages: LIBRARY,
  get_page_text: DRAWING,
  find_text: DRAWING,
  render_page: ['canvas', 'pdf-content', 'library'],
  detect_page_labels: DRAWING,
  // The edit half of detect_page_labels.
  apply_page_labels: DRAWING,
  // Sheets, views, grids, levels, dimensions and geometry read from the drawing.
  list_sheets: DRAWING,
  list_views: DRAWING,
  to_real: DRAWING,
  resolve_reference: DRAWING,
  read_table: DRAWING,
  read_grids: DRAWING,
  read_levels: DRAWING,
  read_dimensions: DRAWING,
  get_page_geometry: DRAWING,
  locate_marks: DRAWING,
  compare_grids: DRAWING,
  read_spot_elevations: DRAWING,
  // A legend's rows.
  read_legend: DRAWING,
  // W4 (D5): a shape measured at the resolver's scale, and the scales compared.
  measure_shape: DRAWING,
  check_scale: DRAWING,
  // The drawing index. Building it is a whole-set job (the container's).
  analyze_document: ['pdf-content', 'pdf-content-set', 'library'],
  get_index_status: DRAWING,
  // The set as the project.
  get_project: LIBRARY,
  // The register from the project document (the title blocks from the stored index only).
  list_register: LIBRARY,
  // The project's info, client to measures.
  set_project_info: LIBRARY,
  // The project's Home records.
  get_project_records: LIBRARY,
  set_project_status: LIBRARY,
  edit_project_scope: LIBRARY,
  edit_project_notes: LIBRARY,
  edit_project_contacts: LIBRARY,
  edit_project_files: LIBRARY,
  set_project_job: LIBRARY,
  // The Company directory and the project's picks of it.
  list_companies: LIBRARY,
  get_company: LIBRARY,
  edit_company: LIBRARY,
  list_project_contacts: LIBRARY,
  add_to_project: LIBRARY,
  set_member_discipline: LIBRARY,
  record_findings: LIBRARY,
  edit_findings: LIBRARY,
  delete_findings: LIBRARY,
  get_project_findings: LIBRARY,
  // Run as undo { scope: "project" } (never listed by this name).
  undo_project_edit: LIBRARY,
  // Issues and What changed (the project's PDFs, estimates and boards).
  get_issue_impact: LIBRARY,
  resolve_impact: LIBRARY,
  // An OST project into PDFs with their files, a template and a project.
  import_takeoff: ['library', 'assets'],
  // Sheet links.
  register_sheet: DRAWING,
  get_sheet_links: DRAWING,
  link_sheets: DRAWING,
  // A view's fit to the project grid, read from the drawing index.
  get_view_fit: DRAWING,
  fit_view: DRAWING,
  // Levels and views across the drawings; goto_view shows one in the PDF app.
  project_levels: DRAWING,
  find_views: DRAWING,
  goto_view: DRAWING,
  // Merged levels: the level list from the drawing index, one project edit.
  merge_levels: DRAWING,
  unmerge_level: DRAWING,
  // Another view overlaid on the viewer's pages (the app draws it: a rendered view).
  overlay_view: ['render', 'pdf-content', 'library'],
  // An area through the levels, read from the drawing index.
  level_stack: DRAWING,
  // An area's timeline through the levels (the index, and the pages' linework for walls).
  area_changes: DRAWING,
  // Elements, the model on a sheet, takeoff from the model and from the drawing.
  query_elements: DRAWING,
  get_index_issues: DRAWING,
  compare_model_to_sheet: DRAWING,
  model_takeoff: LIBRARY,
  takeoff_beams: DRAWING,
  conditions_from_schedule: DRAWING,
  read_slab_outline: DRAWING,
  read_framing: DRAWING,
  // D6 (W5): walls (the page's linework, the index's levels) and footings (the index's schedules).
  read_walls: DRAWING,
  read_footings: DRAWING,
  // Writes read_slab_outline's proposal (session state), so where that read runs (headless too, the
  // library optional there as for the reads).
  take_off_slab_outline: DRAWING,
  detect_regions: DRAWING,
  take_off_regions: DRAWING,
  // The open PDF's page content (its text, linework and views) for the rooms pass.
  detect_rooms: ['pdf-content'],
  take_off_rooms: ['pdf-content'],
  copy_takeoff: DRAWING,
  // Guides and the checklist.
  get_takeoff_guide: LIBRARY,
  get_guide_entries: LIBRARY,
  propose_guide_change: LIBRARY,
  // The project's list of guides.
  list_project_guides: LIBRARY,
  add_project_guide: LIBRARY,
  remove_project_guide: LIBRARY,
  set_phase: LIBRARY,
  get_takeoff_checklist: LIBRARY,
  resolve_checklist_item: LIBRARY,
  // A drawing volume split by discipline (never headless: it writes new library PDFs).
  get_volume_split: DRAWING,
  apply_volume_split: ['pdf-content', 'library', 'assets'],
  // A saved Visual Search run again reads the pages' linework (the matcher job).
  rerun_visual_search: ['pdf-content'],
  // Detail boards (never headless: the board's store in this window).
  list_boards: LIBRARY,
  get_board: LIBRARY,
  create_board: LIBRARY,
  add_clip: DRAWING,
  collect_references: DRAWING,
  place_reference: DRAWING,
  edit_clip_outline: LIBRARY,
  connect: LIBRARY,
  add_strip: LIBRARY,
  arrange: DRAWING,
  export_board: ['canvas', 'pdf-content', 'library'],
  // Run as undo { scope: "board" } (never listed by this name).
  undo_board_edit: LIBRARY,
  // Visual Search walks the project's PDFs, reading each page's drawing.
  find_symbols: ['pdf-content', 'pdf-content-set', 'library'],
}
