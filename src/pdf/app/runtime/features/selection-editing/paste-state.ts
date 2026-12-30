/**
 * Paste Special's state: the open paste menu, a cell the root renders with, and the pointer and key
 * notes the paste commands, the paste listener and the keys read at event time. The notes are plain
 * `{ current }` holders (the root's refs before), written by the keys and the pointer listeners
 * outside this feature.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { cellSetter, type Setter } from '../../../../../runtime/core/cell-setter'
import type { StoreCell } from '../../../../../runtime/core/store'
import type { RowListAnchor } from '../../../../../ui/row-list-menu'
import type { PdfPanePointer } from '../../../pdf-pane'
import { definePdfAppFeature } from '../feature'

/** The open paste menu (client point), its Place at cursor page point and the clipboard's images. */
export type PasteSpecialMenu = {
  anchor: RowListAnchor
  at: (PdfPanePointer & { presentationId: string }) | null
  images: File[]
} | null

/** The pointer in client coordinates (the paste menu opens there). */
export type ClientPointer = { x: number; y: number; document: Document } | null

export interface PasteStateApi extends FeatureInstance {
  readonly pasteSpecialMenuCell: StoreCell<PasteSpecialMenu>
  readonly setPasteSpecialMenu: Setter<PasteSpecialMenu>
  readonly clientPointer: { current: ClientPointer }
  /** When ⇧⌘/Ctrl V was pressed: its `paste` event opens the menu instead of pasting. */
  readonly pasteSpecialPressed: { current: number }
  /** ⌥ held at the last key or pointer press: a paste row chosen with it keeps paper size (PL4). */
  readonly pasteAltHeld: { current: boolean }
  /** When ⌥⌘/Ctrl V was pressed: its `paste` event pastes at paper size. */
  readonly pastePaperSizePressed: { current: number }
}

export const pasteStateFeature = definePdfAppFeature<void, PasteStateApi>(
  'selection-editing.paste-state',
  ({ runtime }) => {
    const pasteSpecialMenuCell = runtime.store.cell<PasteSpecialMenu>(
      null,
      'selection-editing.pasteSpecialMenu',
    )
    return {
      pasteSpecialMenuCell,
      setPasteSpecialMenu: cellSetter(pasteSpecialMenuCell),
      clientPointer: { current: null },
      pasteSpecialPressed: { current: 0 },
      pasteAltHeld: { current: false },
      pastePaperSizePressed: { current: 0 },
    }
  },
)
