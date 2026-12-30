import { among, type MenuSubmenu } from '../../shell/actions/menu-structure'
import { RECENT_SLOTS, recentActionId } from '../../shell/actions/open-menu'
import { WORKSPACE_SWITCHER_ACTION_ID } from '../../shell/workspace-switcher-action'
import type { PdfMenuCommand } from './actions'

/**
 * The PDF app's File menu: its submenus' ids and its order (`PDF_MENU_LAYOUT.File`), which is the
 * workspace tile's: the tile lifts New PDF to its top and Library and Open ▸'s files into its
 * Library pane, and leaves out Home and Switch workspace… (its own rows).
 */

/** The template commands, in File › Document ▸ as the builder's are in Design ▸. */
const TEMPLATE_IDS = [
  'pdf.file.save-template',
  'pdf.file.update-template',
  'pdf.file.apply-template',
]

/** File › Import ▸ in its order: a PDF or backup first, then whole projects, then form data (FA38). */
const PDF_IMPORT_IDS = [
  'pdf.file.import',
  'pdf.file.import-takeoff',
  'project-archive-import',
  'form-data-import',
]

/** File › Export ▸ in its order: the PDF first, the project archive, then form data (FA38). */
const PDF_EXPORT_IDS = [
  'pdf.file.export-pdf',
  'project-archive-export',
  'form-data-export-csv',
  'form-data-export-fdf',
  'form-data-export-xfdf',
  'form-data-export-set-csv',
]

/**
 * File › Document ▸, the builder's Design ▸ for the active PDF: Rename, the template commands, Add
 * to project, Move to workspace…, Show in Folder (desktop), then Move to Trash after a separator.
 */
const PDF_DOCUMENT_IDS = [
  'pdf.file.rename',
  ...TEMPLATE_IDS,
  'project-add-pdf',
  'move-to-organization',
  'desktop-file-reveal',
  'pdf.file.trash',
]

/**
 * File's groups, the builder's (`FILE_LAYOUT` in src/ui/menu-structure.ts): New PDF, Library and
 * Open ▸ | Save, Save As | Import ▸, Export ▸ | Document ▸, Close Document | Home, Switch workspace….
 */
export const PDF_FILE_LAYOUT: string[][] = [
  [
    'pdf.file.new',
    'library',
    ...RECENT_SLOTS.map(recentActionId),
    'pdf.file.open',
    'desktop-file-open',
  ],
  ['desktop-file-save', 'desktop-file-save-as'],
  [...PDF_IMPORT_IDS, ...PDF_EXPORT_IDS],
  [...PDF_DOCUMENT_IDS, 'pdf.file.close', 'desktop-file-close'],
  ['home', WORKSPACE_SWITCHER_ACTION_ID],
]

/** File's submenus besides Open ▸, in the order the workspace tile shows them. */
export const PDF_FILE_SUBMENUS: readonly MenuSubmenu<PdfMenuCommand>[] = [
  // The builder's Import ▸ and Export ▸: each entry reads without "Import " or "Export " here; the
  // command search keeps the whole label. A PDF has no `.auxx` backup of its own.
  {
    menu: 'File',
    title: 'Import',
    icon: 'file-import',
    has: among(...PDF_IMPORT_IDS),
    prefix: 'Import ',
    keywords: ['auxx', 'ost', 'csv', 'fdf', 'xfdf'],
  },
  {
    menu: 'File',
    title: 'Export',
    icon: 'file-export',
    has: among(...PDF_EXPORT_IDS),
    prefix: 'Export ',
    keywords: ['download', 'print', 'backup'],
    gated: 'all',
  },
  // File › Document ▸ (`PDF_DOCUMENT_IDS`): the active PDF's commands under one row of the tile's
  // menu, off while all of them are; the command search finds them by their own labels.
  {
    menu: 'File',
    title: 'Document',
    icon: 'file-document',
    has: among(...PDF_DOCUMENT_IDS),
    gated: 'all',
  },
]
