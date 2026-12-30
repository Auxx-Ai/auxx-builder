/**
 * Where the color popover finds saved palettes: each app passes the open document's palettes and
 * their command through `DocumentPaletteContext`, and the user's personal palettes come from the
 * personal store (`personal-store.ts`), so the popover never depends on either app's model.
 * `useColorPaletteSource` joins the two into one `ColorPaletteSource`; tests and special callers
 * pass a whole source through the popover's `palettes` prop instead.
 */
import { createContext, useContext } from 'react'
import type { ColorPalette, PaletteCommand } from '../../config/color-palette'
import { type PersonalColorStore, personalColorStore, usePersonalColors } from './personal-store'

/** One saved palette as the popover shows it (the saved shape is `ColorPalette`). */
export interface PopoverPalette {
  id: string
  name: string
  colors: readonly { color: string; name?: string }[]
}

/** Where a saved palette lives: the open document ("This document") or the user ("Global"). */
export type PalettePlace = 'document' | 'personal'

/** How the popover names each place: headings, the New palette select, copies. */
export const PALETTE_PLACE_LABELS: Readonly<Record<PalettePlace, string>> = Object.freeze({
  personal: 'Global',
  document: 'This document',
})

export interface ColorPaletteSource {
  /** The open document's palettes ("This document"). */
  documentPalettes: readonly PopoverPalette[]
  /** The user's palettes ("Global": in every document of this browser). */
  personalPalettes: readonly PopoverPalette[]
  /**
   * Runs one palette edit in `place` (a document edit is one undoable command of its app, a
   * personal one is saved at once); returns the refusal or null. Absent: the palettes are read only.
   */
  run?: (place: PalettePlace, command: PaletteCommand) => string | null
  /** Whether a document takes palettes here (no open document: only Global). */
  documentEditable?: boolean
}

export const EMPTY_PALETTE_SOURCE: ColorPaletteSource = {
  documentPalettes: [],
  personalPalettes: [],
}

/** What an app provides: the open document's palettes and the command that edits them. */
export interface DocumentPalettes {
  palettes: readonly ColorPalette[]
  /** One undoable command of the app; returns the refusal or null. */
  run: (command: PaletteCommand) => string | null
}

export const DocumentPaletteContext = createContext<DocumentPalettes | null>(null)

const NO_DOCUMENT = 'Open a document first.'

/** The document palettes of the nearest provider joined with the personal palettes of `store`. */
export function useColorPaletteSource(
  store: PersonalColorStore = personalColorStore(),
): ColorPaletteSource {
  const document = useContext(DocumentPaletteContext)
  const personal = usePersonalColors(store)
  return {
    documentPalettes: document?.palettes ?? [],
    personalPalettes: personal.palettes,
    documentEditable: !!document,
    run: (place, command) =>
      place === 'personal'
        ? store.runPalette(command)
        : document
          ? document.run(command)
          : NO_DOCUMENT,
  }
}
