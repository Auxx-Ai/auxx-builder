/**
 * Dropped file kinds the open apps do not take themselves: Revit projects and families and AutoCAD
 * drawings, which only the full app opens. It registers them before it renders
 * (`src/app/closed-parts/shell.ts`); with nothing registered those files are refused like any other
 * the app cannot open.
 */
import type { ReactNode } from 'react'
import type { DragGuess, FileDropKind } from '../../file-drop/rules'
import type { FileDropPoint } from './targets'

interface ExtraDrop<Args extends unknown[]> {
  kinds: readonly FileDropKind[]
  /** The label of a drag these files answer for, else null: the place's own. */
  label: (guess: DragGuess) => string | null
  /** Takes its files of the drop and returns the others, in their order. */
  drop: (files: File[], at: FileDropPoint, ...args: Args) => File[]
}

export interface ExtraFileDrops {
  /** An app's default, for files dropped outside every target. */
  app: ExtraDrop<[]>
  /** Project home; `showMenu` draws a menu in the page (null closes it). */
  project: ExtraDrop<[{ projectId: string; showMenu: (menu: ReactNode | null) => void }]>
}

let registered: ExtraFileDrops | null = null

/** Registers the extra kinds, before anything renders; null: none. */
export function registerExtraFileDrops(drops: ExtraFileDrops | null): void {
  registered = drops
}

export const extraFileDrops = (): ExtraFileDrops | null => registered
