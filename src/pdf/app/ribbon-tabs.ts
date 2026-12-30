/**
 * The PDF app's ribbon (the PDF mapping): its tabs Markup, Modify (the Edit menu's entries, M10),
 * Measure, Takeoff, Document (the Document menu, was Pages), View and Project (the app's own
 * Project menu, M6), and the contextual tabs Edit form (the Form toolbar's groups) and Edit sketch
 * (R10).
 *
 * One table says where every menu entry goes: a button of a group (`buttons`, R5; variants of one
 * tool share a `menu`, R7) or a row of its group's list only (`list`, R6; under a section heading
 * where a submenu or a separator stood). `withPdfRibbonPlaces` (`actions.ts`) writes the places onto
 * the action definitions as `toolbar.tab`/`toolbar.group` and `ribbon`; File and Help go to `home`
 * by their menu (M2, M5). The form tools' slots name the Edit form tab themselves
 * (`form-actions.ts`). The unit test asserts no menu entry is left without a place.
 *
 * No runtime import from `actions.ts` (it imports this table).
 */
import {
  PDF_PICK_GROUP_ACTION_IDS,
  PDF_PICK_GUIDE_LINES_ACTION_ID,
  PDF_PICK_PRESET_ACTION_IDS,
  PDF_RESET_SELECTION_OPTIONS_ACTION_ID,
  PDF_SELECT_MULTIPLE_ACTION_ID,
} from './selection-option-commands'
import {
  PDF_APPEARANCE_ICONS,
  pdfAppearanceActionId,
  SHOW_ORIGINAL_COLORS_ACTION_ID,
} from '../appearance/appearance-ui'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import type { ReactNode } from 'react'
import type { RibbonButtonSize } from '../../shell/actions/registry'
import type { RibbonAppSpec, RibbonGroupSpec } from '../../shell/ui/ribbon/contracts'
import { TILE_WINDOW_ACTION_IDS } from '../../shell/tile-window-actions'
import { DOCUMENT_WINDOW_ACTION_IDS } from '../../shell/document-window-actions'
import { DRAWING_PRESET_ACTION_IDS } from '../view/hidden-drawing'
import { PDF_FORM_RIBBON_TAB, PDF_FORM_TOOLBAR_GROUPS } from './form-actions'

/** What the PDF ribbon's tabs read of the app's state (the contextual tabs, R10). */
export interface PdfRibbonState {
  /** Edit form runs in the active tab. */
  formSession: boolean
  /** A sketch session (Edit sketch) runs. */
  sketchSession: boolean
}

/** A button of a group: an action id, or one with its size, split button and icon. */
type PdfRibbonButton =
  | string
  | {
      id: string
      /** R5: small buttons stack three high. */
      size?: RibbonButtonSize
      /** R7: the buttons of one group sharing a `menu` are one split button. */
      menu?: string
      /** The button's colour icon id where the action has none (menu-only entries until now). */
      icon?: ColourIconId
      /** The submenu of the group's list its row goes in. */
      submenu?: string
      /**
       * The variant's tile in its split button's menu, a `galleryPicture` key: the menu's pictured
       * variants draw as tiles, the rest as rows under them.
       */
      picture?: string
    }

/** A row of a group's list only (R6): an action id, or a section of them under a heading. */
type PdfRibbonListEntry = string | { section: string; ids: readonly string[]; submenu?: boolean }

// R19: keep the tab’s drawing and editing tools open ahead of secondary groups.
interface PdfRibbonGroup extends RibbonGroupSpec {
  buttons?: readonly PdfRibbonButton[]
  list?: readonly PdfRibbonListEntry[]
}

interface PdfRibbonTab {
  id: string
  label: string
  groups: readonly PdfRibbonGroup[]
}

const small = (id: string, icon?: ColourIconId) =>
  ({ id, size: 'small', ...(icon ? { icon } : {}) }) as const
const split = (
  menu: string,
  ids: readonly (
    | string
    | readonly [string, ColourIconId]
    | readonly [string, ColourIconId, string]
  )[],
) =>
  ids.map((entry) =>
    typeof entry === 'string'
      ? { id: entry, menu }
      : { id: entry[0], menu, icon: entry[1], ...(entry[2] ? { picture: entry[2] } : {}) },
  )

/** The tabs in order (Markup · Modify · Measure · Takeoff · Document · View). */
export const PDF_RIBBON_TABS: readonly PdfRibbonTab[] = [
  {
    id: 'markup',
    label: 'Markup',
    groups: [
      {
        id: 'draw',
        label: 'Draw',
        priority: 30,
        buttons: [
          ...split('pen', ['pdf-pen', 'pdf-highlighter']),
          ...split('text-markup', [
            'pdf-text-markup',
            'pdf-text-markup-underline',
            'pdf-text-markup-strikeout',
          ]),
          ...split('line', ['pdf-line', 'pdf-arrow', 'pdf-polyline']),
          // Shape ▾ (Rectangle, Ellipse, Polygon); the menu id keeps the last used variant.
          ...split('rectangle', ['pdf-rectangle', 'pdf-ellipse', 'pdf-polygon']),
          'pdf-cloud',
          ...split('text-box', ['pdf-text-box', 'pdf-callout', 'pdf-note']),
        ],
      },
      {
        id: 'insert',
        label: 'Insert',
        priority: 10,
        buttons: [
          ...split('stamp', ['pdf-stamp', 'pdf-stamp-from-file']),
          'pdf-signature',
          ...split('image', ['pdf-image', 'pdf-image-recent', 'pdf-image-camera']),
          'pdf-snapshot',
          'pdf-link',
        ],
        // Tools' signatures and the link commands (M10).
        list: [
          'signatures',
          { section: 'Links', ids: ['follow-link', 'edit-link', 'copy-link-target'] },
        ],
      },
      {
        id: 'style',
        label: 'Style',
        buttons: [
          'pdf-paint-bucket',
          'markup-match-properties',
          small('markup-types'),
          small('make-markup-type'),
        ],
        list: ['markup-statuses', 'pdf-author', 'reset-label-position'],
      },
    ],
  },
  {
    // M10: the Edit menu's entries; M7: Clipboard and Select first, small.
    id: 'modify',
    label: 'Modify',
    groups: [
      {
        id: 'clipboard',
        label: 'Clipboard',
        buttons: [small('cut'), small('copy-to-clipboard'), small('paste')],
        list: [
          // Undo and Redo also start the tab row (M3); here they keep a place in a list.
          'undo',
          'redo',
          'pdf-clipboard-cut-base-point',
          'pdf-clipboard-copy-base-point',
          'image-copy',
          'pdf-paste-special',
          'pdf-paste-current-page',
          'pdf-paste-paper-size',
        ],
      },
      {
        id: 'select',
        label: 'Select',
        buttons: [small('select-all'), small('delete'), small('find')],
        list: [
          // Tools' pointer tools (M10); their buttons stay on the scene toolbar (M14).
          'select',
          'pan',
          'select-text',
          'inspect',
          'hide-similar',
          {
            section: 'Selected text',
            ids: [
              'copy-text',
              'text-selection-highlight',
              'text-selection-underline',
              'text-selection-strikeout',
              'text-selection-note',
              'text-selection-callout',
              'text-selection-replace',
              'search-text',
            ],
          },
          // Find: Find next and previous are on while search mode lasts.
          { section: 'Find', ids: ['find-next', 'find-previous'] },
          // Selection options: the scene toolbar's button holds them too; Pick guide lines is in
          // the Guide lines group.
          {
            section: 'Selection options',
            ids: [
              PDF_SELECT_MULTIPLE_ACTION_ID,
              ...PDF_PICK_GROUP_ACTION_IDS,
              ...PDF_PICK_PRESET_ACTION_IDS,
              PDF_RESET_SELECTION_OPTIONS_ACTION_ID,
            ],
          },
        ],
      },
      {
        id: 'transform',
        label: 'Transform',
        priority: 20,
        buttons: [
          'modify-move',
          'modify-copy',
          'modify-rotate',
          ...split('mirror', ['modify-mirror', 'modify-mirror-draw']),
          small('modify-scale'),
          small('modify-array'),
        ],
      },
      {
        id: 'modify',
        label: 'Modify',
        priority: 30,
        buttons: [
          'modify-trim',
          'modify-split',
          'modify-offset',
          'modify-align',
          small('modify-knife'),
          small('modify-fillet'),
          // Combine shapes (CM), merged from main after the ribbon's tables.
          small('pdf-combine'),
        ],
        list: [
          'join',
          'explode',
          'convert-polygon',
          'convert-polyline',
          'reverse',
          'combine-merge',
          'combine-subtract',
          'combine-intersect',
        ],
      },
      // Guide lines.
      {
        id: 'guide-lines',
        label: 'Guide lines',
        buttons: ['guide-line-tool', small('flip-guide-lines')],
        list: [
          // The Guide lines pick group, a checked row.
          PDF_PICK_GUIDE_LINES_ACTION_ID,
          'copy-guide-lines-to-pages',
          'copy-guide-lines-to-level-above',
          'copy-guide-lines-to-level-below',
        ],
      },
      {
        id: 'edit',
        label: 'Edit',
        priority: 10,
        buttons: ['edit-sketch', 'edit-text'],
        list: [
          // Simplify after Edit sketch.
          'simplify',
          'fit-box-to-text',
          'add-leader',
          'delete-leader',
          'add-note',
          'remove-note',
          'create-similar',
          'continue-count',
          'turn-all',
          'reset-item-values',
          'split-count-items',
          'move-count-items',
          'split-count-by-mark',
          'join-counts',
          'dimension-select-string',
          'dimension-continue-start',
          'dimension-continue-end',
          'dimension-split',
          'dimension-merge',
          'match-properties',
          'ask-agent',
          'markup-properties',
          {
            section: 'Nodes',
            ids: [
              'add-node',
              'delete-node',
              'split-here',
              'make-arc',
              'straighten-edge',
              'fillet-corner',
            ],
          },
          {
            section: 'Image',
            ids: [
              'image-crop',
              'image-flip-horizontal',
              'image-flip-vertical',
              'image-rotate-left',
              'image-rotate-right',
              'image-replace',
              'image-save-as',
              'image-reset-crop',
              'image-reset-ratio',
              'image-reset-size',
              // Colors… on snapshots.
              'snapshot-colors',
            ],
          },
        ],
      },
      {
        id: 'arrange',
        label: 'Arrange',
        buttons: split('arrange', [
          'pdf.bringToFront',
          'pdf.bringForward',
          'pdf.sendBackward',
          'pdf.sendToBack',
          'pdf.alignLeft',
          'pdf.alignCenter',
          'pdf.alignRight',
          'pdf.alignTop',
          'pdf.alignMiddle',
          'pdf.alignBottom',
          'pdf.distributeHorizontally',
          'pdf.distributeVertically',
        ]),
      },
      {
        id: 'convert',
        label: 'Convert',
        buttons: split('convert', [
          'convert-to-cloud',
          'convert-to-polygon',
          'convert-to-rectangle',
          'convert-to-line',
          'convert-to-arrow',
          'convert-to-polyline',
          'convert-to-measure-length',
          'convert-to-measure-polylength',
          'convert-to-measure-area',
          'convert-to-measure-perimeter',
          'convert-to-text-box',
          'convert-to-callout',
        ]),
        list: [
          {
            section: 'Duplicate as',
            ids: [
              'duplicate-as-cloud',
              'duplicate-as-polygon',
              'duplicate-as-rectangle',
              'duplicate-as-line',
              'duplicate-as-arrow',
              'duplicate-as-polyline',
              'duplicate-as-measure-length',
              'duplicate-as-measure-polylength',
              'duplicate-as-measure-area',
              'duplicate-as-measure-perimeter',
              'duplicate-as-text-box',
              'duplicate-as-callout',
            ],
          },
        ],
      },
      {
        id: 'organize',
        label: 'Organize',
        buttons: [
          ...split('group', [
            'group',
            'ungroup',
            'edit-group',
            ['finish-group-edit', 'finish-group'],
          ]),
          small('lock-markups'),
          small('unlock-markups'),
        ],
      },
    ],
  },
  {
    id: 'measure',
    label: 'Measure',
    groups: [
      {
        id: 'dimension',
        label: 'Dimension',
        buttons: split('dimension', [
          'pdf-measure-length',
          'pdf-measure-angle',
          'pdf-measure-radius',
          'pdf-measure-diameter',
          'pdf-measure-arc-length',
        ]),
        list: ['pdf-measure', 'pdf-measure-text'],
      },
      {
        id: 'scale',
        label: 'Scale',
        priority: 20,
        buttons: [
          'pdf-calibrate',
          'pdf-scale-region',
          small('measure-detect-scales'),
          small('measure-set-scale-pages'),
          small('measurement-types'),
        ],
        list: [
          'measure-scales',
          'measure-copy-scale',
          'reset-measurements-to-type',
          'label-value-only',
        ],
      },
    ],
  },
  {
    id: 'takeoff',
    label: 'Takeoff',
    groups: [
      {
        id: 'measure',
        label: 'Measure',
        priority: 20,
        buttons: [
          'pdf-measure-polylength',
          'pdf-measure-area',
          'pdf-fill-area',
          'pdf-measure-perimeter',
          'pdf-measure-count',
          'pdf-draw-zone',
        ],
      },
      {
        id: 'conditions',
        label: 'Conditions',
        priority: 10,
        buttons: [
          'takeoff-conditions',
          'takeoff-new-condition',
          'takeoff-zone-sets',
          'pdf-tag-edges',
          'takeoff-checklist',
        ],
        list: [
          // Set up (WB71): the one entry, or one per trade's template, then Add a template.
          'takeoff-set-up',
          ...[0, 1, 2, 3, 4, 5].map((slot) => `takeoff-set-up-book-${slot}`),
          'takeoff-add-template',
          'takeoff-import-conditions',
          'takeoff-summary',
          'takeoff-new-pdf-conditions',
        ],
      },
      {
        id: 'detect',
        label: 'Detect',
        buttons: [
          'takeoff-detect-regions',
          'takeoff-detect-rooms',
          small('takeoff-copy-to-pages'),
          small('pdf-visual-search'),
        ],
        list: ['visual-search-find-similar'],
      },
    ],
  },
  {
    // The Document menu (was Pages, M10), with Tools' Batch Link and Clip to board.
    id: 'document',
    label: 'Document',
    groups: [
      {
        id: 'go-to',
        label: 'Go to',
        buttons: [
          small('previous-page'),
          small('next-page'),
          small('first-page'),
          small('last-page'),
        ],
        list: ['go-to-page', 'go-to-sheet', 'link-back', 'level-down', 'level-up'],
      },
      {
        id: 'pages',
        label: 'Pages',
        priority: 20,
        buttons: [
          'insert-pages-from-images',
          'headers-footers',
          'document-page-labels-from-region',
          // The Project menu's slip sheet (PDF tabs: Document › Pages).
          small('slip-sheet', 'slip-sheet'),
        ],
        list: ['document-properties'],
      },
      {
        id: 'compare',
        label: 'Compare',
        buttons: [
          { id: 'compare', icon: 'compare' },
          small('compare-previous-version', 'compare-previous'),
          small('overlay-pages', 'overlay-pages'),
          small('align-pages', 'align-pages'),
        ],
        list: ['remove-compare-results'],
      },
      { id: 'links', label: 'Links', buttons: ['batch-link'] },
      {
        id: 'forms',
        label: 'Forms',
        buttons: ['edit-form'],
        list: ['edit-form-field', 'reset-form'],
      },
      {
        id: 'boards',
        label: 'Boards',
        buttons: ['pdf-board-clip'],
        // A detail board's tools, shown on a board tab only.
        list: [
          'board-connector',
          'board-perimeter-strip',
          'board-references',
          'board-arrange-references',
        ],
      },
    ],
  },
  {
    id: 'view',
    label: 'View',
    groups: [
      {
        id: 'panels',
        label: 'Panels',
        buttons: [
          { id: 'markups-list', submenu: 'Tiles' },
          // View › Comments (PDF comments plan, C7).
          'comments',
          { id: 'drawing-index', submenu: 'Tiles' },
          // The sheet bar.
          { id: 'sheet-bar', icon: 'panel-sheet-bar' },
          // Tools' Tool Chest (M10).
          'tool-chest',
          ...split('navigator', [
            ['navigator-on-page', 'navigator-page'],
            ['navigator-in-sidebar', 'panel-sidebar'],
          ]),
        ],
        list: [
          'left-panel',
          'inspector',
          'page-rail',
          'agent-panel',
          // The panels opening a tile, as the status bar's Tiles menu.
          {
            section: 'Tiles',
            submenu: true,
            ids: [
              'estimate-cost',
              'agent-activity',
              'takeoff-guide',
              'takeoff-3d',
              'takeoff-workbook',
              'project-changes',
            ],
          },
          {
            section: 'Tool Chest',
            ids: [
              'add-to-tool-chest',
              'tool-set-from-document',
              'tool-set-from-pdf-file',
              'import-tool-sets',
              'export-tool-sets',
            ],
          },
        ],
      },
      {
        id: 'page',
        label: 'Page',
        priority: 10,
        buttons: [
          // Page mode and Layout open picture tiles (Tier 1).
          ...split('page-mode', [
            ['page-mode-single', 'page-single', 'page-mode/single'],
            ['page-mode-continuous', 'page-continuous', 'page-mode/continuous'],
            ['page-mode-side-by-side', 'page-side-by-side', 'page-mode/side-by-side'],
            [
              'page-mode-continuous-side-by-side',
              'page-continuous-side',
              'page-mode/continuous-side-by-side',
            ],
          ]),
          ...split('layout', [
            ['layout-single', 'layout-single', 'page-layout/single'],
            ['layout-side-by-side', 'layout-two-side', 'page-layout/side-by-side'],
            ['layout-stacked', 'layout-two-stacked', 'page-layout/stacked'],
            ['layout-large-left', 'layout-three-left', 'page-layout/large-left'],
            ['layout-large-right', 'layout-three-right', 'page-layout/large-right'],
            ['layout-large-top', 'layout-three-top', 'page-layout/large-top'],
            ['layout-large-bottom', 'layout-three-bottom', 'page-layout/large-bottom'],
            ['layout-grid', 'layout-four', 'page-layout/grid'],
          ]),
          // Appearance keeps its rows: its Show original colors is a checkbox, which a gallery
          // menu's rows (all `menuitemradio`) cannot draw yet (`GR-C2` report).
          ...split('pdf-appearance', [
            [pdfAppearanceActionId('follow-theme'), PDF_APPEARANCE_ICONS['follow-theme']],
            [pdfAppearanceActionId('original'), PDF_APPEARANCE_ICONS.original],
            [pdfAppearanceActionId('dim'), PDF_APPEARANCE_ICONS.dim],
            [pdfAppearanceActionId('dark'), PDF_APPEARANCE_ICONS.dark],
            [SHOW_ORIGINAL_COLORS_ACTION_ID, 'original-colors'],
          ]),
        ],
        list: [
          'cover-page',
          'switch-to-design',
          {
            section: 'Zoom',
            ids: [
              'zoom-in',
              'zoom-out',
              'actual-size',
              'fit-page',
              'fit-width',
              'rotate-view-counterclockwise',
              'rotate-view-clockwise',
            ],
          },
          {
            section: 'Sync tiles',
            ids: ['sync-tiles', 'sync-tiles-sheet', 'sync-tiles-page', 'sync-tiles-off'],
          },
          {
            section: 'Windows',
            ids: [...DOCUMENT_WINDOW_ACTION_IDS, ...TILE_WINDOW_ACTION_IDS],
          },
        ],
      },
      {
        id: 'show',
        label: 'Show',
        buttons: [
          ...split('show', [
            ['show-links', 'show-links'],
            // View › Show note popups.
            ['show-note-popups', 'show-note-popups'],
            ['show-scale-regions', 'show-scale-regions'],
            ['show-zones', 'show-zones'],
            ['show-edge-tags', 'show-labels'],
            ['show-changes', 'show-changes'],
            ['show-header-footers', 'show-headers-footers'],
            ['show-drawing-index', 'panel-drawing-index'],
            ['show-model-on-sheet', 'iso-view'],
          ]),
          // View › Crosshairs: Crosshair is Copy with Base Point's.
          small('crosshairs', 'crosshairs'),
          // View › Rulers.
          small('rulers', 'rulers'),
          // View › Show guide lines.
          small('show-guide-lines', 'show-guide-lines'),
        ],
        list: [
          'next-change',
          'previous-change',
          'hide-measurement-values',
          'highlight-form-fields',
          'link-previews',
          // Open and close note popups.
          {
            section: 'Notes',
            ids: ['open-notes-on-page', 'close-notes-on-page', 'close-all-notes'],
          },
          {
            section: 'Color by',
            ids: [
              'color-by-condition',
              'color-by-set-1',
              'color-by-set-2',
              'color-by-set-3',
              'color-by-set-4',
              'color-by-set-5',
              'color-by-set-6',
              'color-by-set-7',
              'color-by-set-8',
            ],
          },
          {
            section: 'Pattern by',
            ids: [
              'pattern-by-condition',
              'pattern-by-set-1',
              'pattern-by-set-2',
              'pattern-by-set-3',
              'pattern-by-set-4',
              'pattern-by-set-5',
              'pattern-by-set-6',
              'pattern-by-set-7',
              'pattern-by-set-8',
            ],
          },
          {
            section: 'Overlay',
            ids: [
              'overlay-structural-under',
              'overlay-level-below',
              'overlay-level-above',
              'overlay-none',
              'overlay-over',
              'overlay-flicker',
              'overlay-swipe',
              'overlay-colors-red-green',
              'overlay-colors-magenta-green',
              'overlay-colors-red-cyan',
              'overlay-colors-black-color',
              'overlay-colors-own',
              'overlay-show-legend',
            ],
          },
        ],
      },
      {
        id: 'hide',
        label: 'Hide',
        buttons: [
          { id: 'hide-taken-off', icon: 'hide-taken-off' },
          { id: 'reveal-hidden', icon: 'reveal-hidden' },
          { id: 'hide-isolate-reset', icon: 'reset-hide-isolate' },
        ],
        list: [
          'hide-element',
          'isolate-element',
          'hide-condition',
          'isolate-condition',
          'isolate-zone',
          'isolate-window',
          // The presets.
          ...DRAWING_PRESET_ACTION_IDS,
          'show-hidden',
        ],
      },
    ],
  },
  {
    // The app's Project menu (the Sets menu). Inside a project the shell's Project tab has the same
    // id: the shell decides how the two meet.
    id: 'project',
    label: 'Project',
    groups: [
      {
        id: 'project',
        label: 'Project',
        buttons: ['sets-dialog', 'set-export'],
        list: ['set-people', 'set-add-active', 'set-remove-active', 'set-save', 'set-close'],
      },
      {
        id: 'sheets',
        label: 'Sheets',
        priority: 20,
        buttons: [
          { id: 'drawing-register', icon: 'drawing-register' },
          { id: 'bring-in-issue', icon: 'bring-in-issue' },
          { id: 'check-revision-links', icon: 'compare' },
        ],
        list: ['set-previous-sheet', 'set-next-sheet'],
      },
    ],
  },
]

/** The Edit sketch tab's id (R10). */
export const PDF_SKETCH_RIBBON_TAB = 'edit-sketch'

interface PdfRibbonContextualTab extends PdfRibbonTab {
  /** An edit session's tab: the ribbon comes back to it after a command of another tab runs. */
  session?: boolean
  when: (state: PdfRibbonState) => boolean
}

/** The contextual tabs (R10): opened while Edit form or a sketch session runs. */
export const PDF_RIBBON_CONTEXTUAL: readonly PdfRibbonContextualTab[] = [
  {
    // Today's Form toolbar groups; their buttons name this tab in `form-actions.ts`.
    id: PDF_FORM_RIBBON_TAB,
    label: 'Edit form',
    groups: PDF_FORM_TOOLBAR_GROUPS.map(({ group, label }) => ({
      id: group,
      label,
      priority: group === 'form' ? 30 : 0,
    })),
    when: (state) => state.formSession,
  },
  {
    // The session's Draw tools (the sketch bar's keys), its Modify rest and its modify tools as
    // small labelled rows (ES1, ES6, ES8).
    id: PDF_SKETCH_RIBBON_TAB,
    session: true,
    label: 'Edit sketch',
    groups: [
      {
        id: 'select',
        label: 'Select',
        buttons: [{ id: 'sketch-bar-modify', icon: 'modify-select' }],
      },
      {
        id: 'transform',
        label: 'Transform',
        priority: 20,
        buttons: [
          small('sketch-bar-modify-move'),
          small('sketch-bar-modify-copy'),
          small('sketch-bar-modify-rotate'),
          ...split('sketch-mirror', [
            'sketch-bar-modify-mirror',
            'sketch-bar-modify-mirror-draw',
          ]).map((button) => ({ ...button, size: 'small' as const })),
          small('sketch-bar-modify-scale'),
          small('sketch-bar-modify-array'),
        ],
      },
      {
        // Not "Modify": that is the pointer button on this tab (ES8).
        id: 'edit',
        label: 'Edit',
        priority: 10,
        buttons: [
          small('sketch-bar-modify-trim'),
          small('sketch-bar-modify-split'),
          // Connect (J) and Merge points ▾ (⇧J), after Split.
          small('sketch-connect'),
          ...split('sketch-merge', ['sketch-merge-points', 'sketch-merge-center']).map(
            (button) => ({ ...button, size: 'small' as const }),
          ),
          small('sketch-bar-modify-offset'),
          small('sketch-bar-modify-align'),
        ],
      },
      {
        id: 'draw',
        label: 'Draw',
        priority: 30,
        buttons: [
          { id: 'sketch-bar-line', icon: 'line' },
          { id: 'sketch-bar-rectangle', icon: 'rectangle' },
          { id: 'sketch-bar-circle', icon: 'circle' },
          { id: 'sketch-bar-arc', icon: 'arc' },
          { id: 'sketch-bar-ellipse', icon: 'ellipse' },
          { id: 'sketch-bar-pick-lines', icon: 'pick-lines' },
          'sketch-bar-dimension',
          'sketch-bar-fold',
          'sketch-bar-slope-arrow',
        ],
      },
    ],
    when: (state) => state.sketchSession,
  },
]

/** Where an action sits on the PDF ribbon. */
export type PdfRibbonPlace =
  | {
      kind: 'button'
      tab: string
      group: string
      /** Its position in the group's button row. */
      order: number
      size?: RibbonButtonSize
      menu?: string
      icon?: ColourIconId
      /** The submenu of the group's list its row goes in. */
      submenu?: string
      /** The variant's gallery tile picture key (`ToolbarSlot.picture`). */
      picture?: string
    }
  | { kind: 'list'; tab: string; group: string; section?: string; submenu?: boolean }

/**
 * Every place of the table by action id (`withPdfRibbonPlaces`). An id placed twice throws: one
 * place per action.
 */
export function pdfRibbonPlaces(): ReadonlyMap<string, PdfRibbonPlace> {
  const places = new Map<string, PdfRibbonPlace>()
  const put = (id: string, place: PdfRibbonPlace) => {
    if (places.has(id)) throw new Error(`PDF ribbon: ${id} is placed twice`)
    places.set(id, place)
  }
  for (const tab of [...PDF_RIBBON_TABS, ...PDF_RIBBON_CONTEXTUAL])
    for (const group of tab.groups) {
      group.buttons?.forEach((button, order) => {
        const { id, ...rest } = typeof button === 'string' ? { id: button } : button
        put(id, { kind: 'button', tab: tab.id, group: group.id, order, ...rest })
      })
      for (const entry of group.list ?? []) {
        if (typeof entry === 'string') put(entry, { kind: 'list', tab: tab.id, group: group.id })
        else
          for (const id of entry.ids)
            put(id, {
              kind: 'list',
              tab: tab.id,
              group: group.id,
              section: entry.section,
              ...(entry.submenu ? { submenu: true } : {}),
            })
      }
    }
  return places
}

const groupsOf = (tab: PdfRibbonTab) =>
  tab.groups.map(({ id, label, priority }) => ({ id, label, priority }))

/**
 * The PDF app's `RibbonAppSpec` (R4): its tabs, its contextual tabs and its panel toggles (R11:
 * the Sidebar toggle first on the tab row, the Inspector toggle last, as in the other apps).
 */
export function pdfRibbonSpec(docks: {
  start?: ReactNode
  end?: ReactNode
}): RibbonAppSpec<PdfRibbonState> {
  return {
    app: 'pdf',
    tabs: PDF_RIBBON_TABS.map((tab) => ({ id: tab.id, label: tab.label, groups: groupsOf(tab) })),
    contextual: PDF_RIBBON_CONTEXTUAL.map((tab) => ({
      id: tab.id,
      ...(tab.session ? { session: true } : {}),
      label: tab.label,
      groups: groupsOf(tab),
      when: tab.when,
    })),
    ...(docks.start !== undefined ? { sidebarToggle: docks.start } : {}),
    ...(docks.end !== undefined ? { inspectorToggle: docks.end } : {}),
  }
}
