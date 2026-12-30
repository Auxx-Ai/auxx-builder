/**
 * Bluebeam Revu's keys for the PDF app, from Bluebeam's list of default shortcuts
 * (support.bluebeam.com/revu/resources/keyboard-shortcuts.html, supplied by the owner), only where
 * Revu's key differs from ours. Each entry puts Revu's key first on the PDF row (`pdf:actionId`); a
 * key another PDF command has by default moves to this one (as Replace does, KB4). The builder's
 * rows stay as they are. `./preset-rows.ts` builds the preset from this.
 *
 * Already the same here, so not listed: Highlight H, Arrow A, Callout Q, Cloud C, Line L, Rectangle
 * R, Ellipse E, Typewriter W (our Text box), Snapshot G, Select V, Select Text ⇧T, Zoom +/−, Group
 * ⌘G, Ungroup ⇧⌘G, Send Backward ⌘[, Send to Back ⇧⌘[, Length ⇧⌥L, Open ⌘O, Print ⌘P (our
 * Export), Redo ⌘Y, Select All ⌘A, Previous View ⌥←, Delete.
 *
 * Skipped on purpose:
 * - Shift with a letter alone (taken by typing, as the Record field refuses it): Arc ⇧C,
 *   Dimension ⇧L, Polygon ⇧P, Polyline ⇧N, Hyperlink ⇧H, Eraser ⇧E, Flag ⇧F, Pan ⇧V, Lasso ⇧O,
 *   Zoom tool ⇧Z, Squiggly ⇧U, Snapshot content ⇧G and the redaction keys.
 * - Reserved or kept by the browser (KB6): Preferences ⌘K, Rulers ⌘R, Web tab ⌘T, Create PDF ⌘N,
 *   Security ⌘L, Save ⌘S, Close all ⇧⌘W, Copy, Cut, Paste, Undo; ⌘1 to ⌘9 (the browser's tabs:
 *   Fit page ⌘9, Actual size ⌘8, the page modes ⌘4 to ⌘7, Switch ⌘1, Split vertical ⌘2), Split
 *   horizontal ⌘H (history), Document properties ⌘D (bookmark), Insert blank page ⇧⌘N, Rotate pages
 *   ⇧⌘R and Delete pages ⇧⌘D (the browser's), and the function keys.
 * - Bring forward ⌘J and Bring to front ⇧⌘J: ⌘J is the Agent panel's (`AGENT_BINDING`).
 * - Lock ⇧⌘L (our Dimension's Bluebeam key ⇧⌘L), Format painter ⇧⌘C (Copy with Base Point), Paste
 *   in place ⇧⌘V (our Paste Special), Rotate view ⇧⌘+ / ⇧⌘− (Zoom In's), Fit width ⌘0 (Actual
 *   size's), Next and Previous page ⌘→ / ⌘← and First and Last page (page keys, KB1).
 * - Revu commands with no PDF command here (Cloud+, File attachment, Spell check, Eraser, the
 *   window panels other than the Markups List and the Tool Chest).
 */
import type { KeyBinding } from '../actions/keys'

export interface BluebeamCommand {
  /** Revu's command name. */
  readonly name: string
  /** Revu's default keys, first shown. */
  readonly keys: readonly KeyBinding[]
  /** The PDF action (`PDF_ACTION_DEFINITIONS` id). */
  readonly action: string
}

const alt = (letter: string, shift = true): KeyBinding => ({
  ...(shift ? { shift: true } : {}),
  alt: true,
  key: letter,
  code: `Key${letter.toUpperCase()}`,
})
const modAlt = (letter: string): KeyBinding => ({
  mod: true,
  alt: true,
  key: letter,
  code: `Key${letter.toUpperCase()}`,
})

export const BLUEBEAM_COMMANDS: readonly BluebeamCommand[] = [
  // Markup
  { name: 'Pen', keys: [{ key: 'p' }], action: 'pdf-pen' },
  { name: 'Note', keys: [{ key: 'n' }], action: 'pdf-note' },
  { name: 'Text Box', keys: [{ key: 't' }], action: 'pdf-text-box' },
  { name: 'Stamp', keys: [{ key: 's' }], action: 'pdf-stamp' },
  { name: 'Image', keys: [{ key: 'i' }], action: 'pdf-image' },
  { name: 'Strikethrough', keys: [{ key: 'd' }], action: 'pdf-text-markup-strikeout' },
  { name: 'Underline', keys: [{ key: 'u' }], action: 'pdf-text-markup-underline' },
  { name: 'Align Left', keys: [modAlt('l')], action: 'pdf.alignLeft' },
  { name: 'Align Center', keys: [modAlt('e')], action: 'pdf.alignCenter' },
  { name: 'Align Right', keys: [modAlt('r')], action: 'pdf.alignRight' },
  { name: 'Align Top', keys: [modAlt('t')], action: 'pdf.alignTop' },
  { name: 'Align Middle', keys: [modAlt('m')], action: 'pdf.alignMiddle' },
  { name: 'Align Bottom', keys: [modAlt('b')], action: 'pdf.alignBottom' },
  // Measure
  { name: 'Measure Tool', keys: [{ key: 'm' }], action: 'pdf-measure' },
  { name: 'Area', keys: [alt('a')], action: 'pdf-measure-area' },
  { name: 'Perimeter', keys: [alt('p')], action: 'pdf-measure-perimeter' },
  { name: 'Count', keys: [alt('c')], action: 'pdf-measure-count' },
  { name: 'Polylength', keys: [alt('q')], action: 'pdf-measure-polylength' },
  { name: 'Angle', keys: [alt('g')], action: 'pdf-measure-angle' },
  { name: 'Radius', keys: [alt('u')], action: 'pdf-measure-radius' },
  { name: 'Diameter', keys: [alt('d')], action: 'pdf-measure-diameter' },
  { name: 'Dynamic Fill', keys: [{ key: 'j' }], action: 'pdf-fill-area' },
  // Forms
  { name: 'Add Signature Field', keys: [{ key: 'x' }], action: 'form-tool-signature' },
  { name: 'Forms Editor', keys: [{ mod: true, shift: true, key: 'f' }], action: 'edit-form' },
  // Edit and search
  { name: 'Offset', keys: [{ key: 'o' }], action: 'modify-offset' },
  // Revu's Search is Find: ⌘/Ctrl F as in every keymap, listed so the preset keeps it there should
  // the default move.
  { name: 'Search', keys: [{ mod: true, key: 'f' }], action: 'find' },
  // Window
  { name: 'Markups', keys: [alt('l', false)], action: 'markups-list' },
  { name: 'Tool Chest', keys: [alt('x', false)], action: 'tool-chest' },
]
