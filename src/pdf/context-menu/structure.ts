/**
 * The PDF app's right-click menu as lists of its commands (PDF context menu plan, "The markup
 * menu", "The page menu"): pure, over the resolved actions on the registry's `context` surface, so
 * label, shortcut, availability and reason are the menu bar's. A later command joins the menu by
 * its `context` surface and its id in one list here (`pdfContextMenuPlaces`, checked by
 * `pdfActionProblems`).
 *
 * Unavailable entries are left out, as in the builder's menu. Kept although disabled: Paste, and
 * the entries a locked markup in the selection refuses (`lockReason`), so the menu shows why
 * nothing can be done beside Unlock.
 *
 * Links: one selected link offers Follow link, Edit link… and Copy link target first; a right-click
 * on a link with the Select tool opens the link menu (`kind: 'link'`) with those three alone,
 * without selecting the link.
 *
 * Leaders: one selected text box or callout offers Add leader after Fit box to text; a right-click
 * on one of its leaders opens the markup menu for it with Delete leader first (`kind: 'leader'`).
 *
 * Nodes: a right-click on a node or an edge of the one selected chain markup opens the markup menu
 * with the node's or edge's entries first (`kind: 'node' | 'edge'`): Add node here, Delete node,
 * Split here, Make arc or Straighten, Fillet corner, as offered.
 */
import type { ActionSurface } from '../../shell/actions/registry'
import type { PdfBoxSide } from '../model/markup'
import { PDF_ALIGN_ROWS } from '../app/arrange-meta'
import { PDF_IMAGE_ACTION_IDS } from '../app/image-meta'
import { PDF_COMBINE_ACTION_IDS } from '../app/combine-meta'
import type { MenuCommand } from '../../shell/ui/application-menu'
import { DRAWING_HIDE_REASONS, DRAWING_PRESET_ACTION_IDS } from '../view/hidden-drawing'
import { PDF_NODE_COMMANDS } from '../edit/node-menu'
import { PDF_SIMPLIFY_ACTION_ID } from '../edit/simplify-meta'
import {
  PDF_CONVERT_HEADING,
  PDF_CONVERT_TITLES,
  pdfConvertActionIds,
  pdfConvertTargetOf,
} from '../edit/convert'

/** What the menu was opened on: the selected markups, or a page (`pageId` null beside the pages). */
export type PdfContextMenuTarget =
  | {
      kind: 'markups'
      /** Why the selection cannot be changed (a selected markup is locked); absent: it can. */
      lockReason?: string
      /** Compare clouds are selected: Remove compare results takes their runs. */
      compareClouds?: boolean
    }
  | { kind: 'page'; pageId: string | null }
  /** A link right-clicked with the Select tool, not selected: its entries act on it alone. */
  | { kind: 'link'; markupId: string }
  /**
   * A leader of the selected text box or callout right-clicked (L7): the markup menu with Delete
   * leader first, which deletes that leader (`side`, `tip` as `LeaderRef`).
   */
  | {
      kind: 'leader'
      markupId: string
      side: PdfBoxSide
      tip: number
      /** Why the markup cannot be changed (it is locked); absent: it can. */
      lockReason?: string
    }
  /** A node or an edge of the one selected chain markup right-clicked: its entries first. */
  | {
      kind: 'node' | 'edge'
      markupId: string
      /** Why the markup cannot be changed (it is locked); absent: it can. */
      lockReason?: string
    }

export interface PdfContextMenuGroup<A> {
  title: string
  actions: A[]
  /** The actions under small headings (Convert to, Duplicate as: Shapes, Paths, Measurements). */
  sections?: { heading: string; actions: A[] }[]
}

/** The actions of Convert to or Duplicate as under their headings, in order. */
function convertSections<A extends { id: string }>(actions: readonly A[]) {
  const sections: { heading: string; actions: A[] }[] = []
  for (const action of actions) {
    const target = pdfConvertTargetOf(action.id)
    const heading = target ? PDF_CONVERT_HEADING[target] : ''
    const last = sections.at(-1)
    if (last?.heading === heading) last.actions.push(action)
    else sections.push({ heading, actions: [action] })
  }
  return sections
}

export interface PdfContextMenuStructure<A> {
  /** The first entries: Finish group edit, the selection's Edit, Create Similar, the clipboard. */
  direct: A[]
  /**
   * After them: the format painter, the Tool Chest and Remove compare results over selected clouds
   * (markups), the view commands (page).
   */
  specialized: A[]
  /** Submenus: Transform, Convert to, Duplicate as, Group, Image, Label and Hide/Isolate. */
  groups: PdfContextMenuGroup<A>[]
  /** Lock and Unlock, as offered for the selection. */
  lock: A[]
  /**
   * The Arrange submenu: the four draw order commands, then Align and Distribute (`separator` set
   * on the first of each group); disabled ones stay, with their reason.
   */
  arrange: A[]
  /** The last entries: Reset to type and Properties. */
  last: A[]
}

/** The selection's Edit entry: the first of these the selection offers. */
const EDIT = ['edit-text', 'edit-sketch', 'edit-group']
/** Simplify after the Edit entry, and after a node's entries. */
const SIMPLIFY = [PDF_SIMPLIFY_ACTION_ID]
/** A count's entries after the Edit entry, which is Edit sketch (item mode, CI6). */
const COUNT = [
  'continue-count',
  'turn-all',
  'reset-item-values',
  'split-count-items',
  'move-count-items',
  'split-count-by-mark',
  'join-counts',
]
/** A Linear dimension's string, after a count's place. */
const DIMENSION_STRING = [
  'dimension-select-string',
  'dimension-continue-start',
  'dimension-continue-end',
  'dimension-split',
  'dimension-merge',
]
/** Fit box to text, Add leader and a text markup's Add/Remove note (N17), after the Edit entry. */
const FIT = ['fit-box-to-text', 'add-leader', 'add-note', 'remove-note']
/** First in a leader's menu (L7). */
const LEADER = ['delete-leader']
/** First in a node's or an edge's menu, as each offers them. */
const NODE = [...PDF_NODE_COMMANDS]
/** A link's entries, before the clipboard. */
const LINK = ['follow-link', 'edit-link', 'copy-link-target']
const CLIPBOARD = ['create-similar', 'cut', 'copy-to-clipboard', 'paste', 'delete']
const SPECIALIZED = [
  'match-properties',
  'add-to-tool-chest',
  // Visual Search: one count or one rectangle.
  'visual-search-find-similar',
]
/** Over selected Compare clouds only (`compareClouds`). */
const COMPARE = ['remove-compare-results']
const TRANSFORM = [
  'modify-move',
  'modify-copy',
  'modify-rotate',
  'modify-scale',
  'modify-mirror',
  'modify-mirror-draw',
  'modify-array',
  // The line tools pick lines on the page rather than act on the selection. A locked markup is
  // still a Trim/Extend boundary, an Align reference and an Offset copy's source, so a locked
  // selection keeps those; Split, the Knife and Fillet/Chamfer could only change it
  // (`LOCK_BLOCKED`).
  'modify-trim',
  'modify-split',
  'modify-knife',
  'modify-offset',
  'modify-align',
  // Fillet/Chamfer picks corners; Join to Reverse act on the selection.
  'modify-fillet',
  'join',
  // Combine shapes after Join: Merge, Subtract, Intersect.
  ...PDF_COMBINE_ACTION_IDS,
  'explode',
  'convert-polygon',
  'convert-polyline',
  'reverse',
]
/** Convert to and Duplicate as: one action per target kind. */
const CONVERT = pdfConvertActionIds('convert')
const DUPLICATE_AS = pdfConvertActionIds('duplicate')
const GROUP = ['group', 'ungroup', 'edit-group']
/**
 * The commands on placed images and Colors… on snapshots; a selection without one has none.
 */
const IMAGE = ['image-copy', 'snapshot-colors', ...PDF_IMAGE_ACTION_IDS]
const LOCK = ['lock-markups', 'unlock-markups']
/** The Label submenu: Value only. */
const LABEL = ['label-value-only']
const ARRANGE = [
  'pdf.bringToFront',
  'pdf.bringForward',
  'pdf.sendBackward',
  'pdf.sendToBack',
  // Align and Distribute, each group after a separator.
  ...PDF_ALIGN_ROWS.map((row) => row.id),
]
const ARRANGE_SEPARATED = new Set(
  PDF_ALIGN_ROWS.filter((row) => row.separator).map((row) => row.id),
)
// The Agent panel's right-click entry (in-app agent plan, "Selection actions") before Properties.
const MARKUP_LAST = [
  'reset-measurements-to-type',
  // A moved label back home.
  'reset-label-position',
  'make-markup-type',
  'ask-agent',
  'markup-properties',
]
/**
 * The Hide/Isolate submenu. A page's menu offers what acts on the page's own drawing and Reset; the
 * presets stay, disabled, with why the page cannot hide.
 */
const HIDE_ISOLATE = [
  // Reveal Hidden's Show: offered for a selection the tab hides or dims.
  'show-hidden',
  'hide-element',
  'isolate-element',
  'hide-condition',
  'isolate-condition',
  'isolate-zone',
  ...DRAWING_PRESET_ACTION_IDS,
  'hide-isolate-reset',
]
const PAGE_HIDE_ISOLATE = [
  'show-hidden',
  'hide-element',
  'isolate-element',
  ...DRAWING_PRESET_ACTION_IDS,
  'hide-isolate-reset',
]
/** `edit-form-field`: a right-click on a form field. */
const PAGE_DIRECT = ['edit-form-field', 'paste', 'pdf-paste-current-page', 'select-all']
const PAGE_VIEW = [
  'fit-page',
  'fit-width',
  'actual-size',
  'rotate-view-clockwise',
  'rotate-view-counterclockwise',
  // Note popups of the page under the right-click, then of the whole PDF.
  'open-notes-on-page',
  'close-notes-on-page',
  'close-all-notes',
]
/** A page with an earlier version (slip sheets). */
const PAGE_COMPARE = ['compare-previous-version']
const PAGE_LAST = ['headers-footers', 'document-properties']
/** Inside Edit group, first in both menus. */
const FINISH = 'finish-group-edit'
/** The commands a locked markup in the selection refuses. */
const LOCK_BLOCKED = new Set([
  'edit-text',
  'fit-box-to-text',
  'add-leader',
  'delete-leader',
  'add-note',
  'remove-note',
  'continue-count',
  'turn-all',
  'reset-item-values',
  'split-count-items',
  'move-count-items',
  'split-count-by-mark',
  'join-counts',
  'dimension-continue-start',
  'dimension-continue-end',
  'dimension-split',
  'dimension-merge',
  'edit-sketch',
  'cut',
  'delete',
  'modify-move',
  'modify-rotate',
  'modify-scale',
  'modify-mirror',
  'modify-mirror-draw',
  'modify-array',
  // A locked markup can be no part of a Split, a Knife cut or a Fillet/Chamfer (each changes what
  // it picks).
  'modify-split',
  'modify-knife',
  'modify-fillet',
  'join',
  ...PDF_COMBINE_ACTION_IDS,
  'explode',
  'convert-polygon',
  'convert-polyline',
  'reverse',
  'group',
  'ungroup',
  'reset-measurements-to-type',
  'label-value-only',
  'reset-label-position',
  'make-markup-type',
  'remove-compare-results',
  'edit-link',
  ...PDF_NODE_COMMANDS,
  ...SIMPLIFY,
])
const LABELS: Record<string, string> = {
  'copy-to-clipboard': 'Copy',
  delete: 'Delete',
  'markup-properties': 'Properties',
}
const PLACED = new Set([
  FINISH,
  ...EDIT,
  ...SIMPLIFY,
  ...COUNT,
  ...DIMENSION_STRING,
  ...FIT,
  ...LEADER,
  ...NODE,
  ...LINK,
  ...CLIPBOARD,
  ...SPECIALIZED,
  ...COMPARE,
  ...TRANSFORM,
  ...CONVERT,
  ...DUPLICATE_AS,
  ...GROUP,
  ...IMAGE,
  ...LOCK,
  ...LABEL,
  ...ARRANGE,
  ...MARKUP_LAST,
  ...HIDE_ISOLATE,
  ...PAGE_DIRECT,
  ...PAGE_VIEW,
  ...PAGE_COMPARE,
  ...PAGE_LAST,
])

/** Whether the menu has a place for the action `id` (every `context` action needs one). */
export const pdfContextMenuPlaces = (id: string): boolean => PLACED.has(id)

type ContextCommand = MenuCommand & { surfaces: readonly ActionSurface[] }

export function pdfContextMenuStructure<A extends ContextCommand>(
  actions: readonly A[],
  target: PdfContextMenuTarget,
): PdfContextMenuStructure<A> {
  const lockReason =
    target.kind === 'markups' ||
    target.kind === 'leader' ||
    target.kind === 'node' ||
    target.kind === 'edge'
      ? target.lockReason
      : undefined
  const available = actions
    .filter((action) => action.surfaces.includes('context'))
    .map((action): A => {
      // No entry is a toggle here: the format painter starts, it is not switched off by the menu.
      const { checked: _checked, ...entry } = action
      // An entry the selection offers but its lock refuses says so; one it does not offer stays out.
      const blocked = !!lockReason && !action.disabled && LOCK_BLOCKED.has(action.id)
      return {
        ...(entry as A),
        label:
          target.kind === 'node' && action.id === 'split-here'
            ? 'Split at node'
            : (LABELS[action.id] ?? action.label),
        separator: false,
        ...(blocked ? { disabled: true, disabledReason: lockReason } : {}),
      }
    })
    .filter(
      (action) =>
        !action.disabled ||
        action.id === 'paste' ||
        ARRANGE.includes(action.id) ||
        (DRAWING_PRESET_ACTION_IDS.includes(action.id) &&
          DRAWING_HIDE_REASONS.has(action.disabledReason ?? '')) ||
        (!!lockReason && action.disabledReason === lockReason),
    )
  const take = (ids: readonly string[]) =>
    ids.flatMap((id) => available.filter((action) => action.id === id))
  const finish = take([FINISH])
  if (target.kind === 'link')
    return { direct: take(LINK), specialized: [], groups: [], lock: [], arrange: [], last: [] }
  if (target.kind === 'page')
    return {
      direct: [...finish, ...take(PAGE_DIRECT)],
      specialized: [...take(PAGE_VIEW), ...take(PAGE_COMPARE)],
      groups: [{ title: 'Hide/Isolate', actions: take(PAGE_HIDE_ISOLATE) }].filter(
        (group) => group.actions.length,
      ),
      lock: [],
      arrange: [],
      last: take(PAGE_LAST),
    }
  const groups = [
    { title: 'Transform', actions: take(TRANSFORM) },
    ...[
      { title: PDF_CONVERT_TITLES.convert, actions: take(CONVERT) },
      { title: PDF_CONVERT_TITLES.duplicate, actions: take(DUPLICATE_AS) },
    ].map((group) => ({ ...group, sections: convertSections(group.actions) })),
    { title: 'Group', actions: take(GROUP) },
    { title: 'Image', actions: take(IMAGE) },
    { title: 'Label', actions: take(LABEL) },
    { title: 'Hide/Isolate', actions: take(HIDE_ISOLATE) },
  ].filter((group) => group.actions.length)
  return {
    direct: [
      ...finish,
      ...(target.kind === 'leader' ? take(LEADER) : []),
      ...(target.kind === 'node' || target.kind === 'edge' ? take(NODE) : []),
      ...take(EDIT).slice(0, 1),
      ...take(SIMPLIFY),
      ...take(COUNT),
      ...take(DIMENSION_STRING),
      ...take(FIT),
      ...take(LINK),
      ...take(CLIPBOARD),
    ],
    specialized: [
      ...take(SPECIALIZED),
      ...(target.kind === 'markups' && target.compareClouds ? take(COMPARE) : []),
    ],
    groups,
    lock: take(LOCK),
    arrange: take(ARRANGE).map((action) =>
      ARRANGE_SEPARATED.has(action.id) ? { ...action, separator: true } : action,
    ),
    last: take(MARKUP_LAST),
  }
}
