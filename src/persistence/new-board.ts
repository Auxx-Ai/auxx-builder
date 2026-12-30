/**
 * New board: an empty Free board saved in the library under a name not yet used by a board ("Detail
 * board", "Detail board 2", …): the PDF app's New board and Clip to board's picker, and the project
 * rail's Items › New board (project Home, H13). Desktop writes it to a file in the Save in folder
 * as every new document, through the caller.
 */
import { type BoardDocument, createBoardDocument } from '../board/document'
import { type BoardSettings, type BoardType, DEFAULT_BOARD_SETTINGS } from '../board/model'
import { freeSuffixedName } from '../model/names'
import type { LibraryEntry } from './library-entry'
import type { ProjectDocument } from './project-document'

export const NEW_BOARD_NAME = 'Detail board'

/** `base`, or `base 2`, `base 3`…: the first not used by a board in `entries`. */
export function freeBoardName(entries: readonly LibraryEntry[], base = NEW_BOARD_NAME): string {
  const taken = new Set(
    entries.filter((entry) => entry.kind === 'board' && !entry.trashed).map((entry) => entry.name),
  )
  return freeSuffixedName(base, (name) => taken.has(name))
}

/**
 * The settings of a new board of `project` (BA11, Q4): the boards' defaults with the project's
 * board defaults over them, copied (the board never follows the project after). No project, or
 * one without board defaults: `DEFAULT_BOARD_SETTINGS`.
 */
export function boardSettingsOfProject(
  project: Pick<ProjectDocument, 'boardDefaults'> | null | undefined,
): BoardSettings {
  const defaults = project?.boardDefaults
  return structuredClone(
    defaults
      ? {
          ...DEFAULT_BOARD_SETTINGS,
          revisions: defaults.revisions,
          connectorStyle: defaults.connectorStyle,
        }
      : DEFAULT_BOARD_SETTINGS,
  )
}

/**
 * Saves a new empty board named `name` (or a free default name); returns it as stored. `settings`:
 * a project's (`boardSettingsOfProject`); absent: the boards' defaults.
 */
export async function createBoardInLibrary(
  library: {
    listLibrary(): Promise<LibraryEntry[]>
    saveBoard(document: unknown, baseRevisionId: string | null): Promise<BoardDocument>
  },
  name?: string,
  type: BoardType = 'free',
  settings?: BoardSettings,
): Promise<BoardDocument> {
  const chosen = name?.trim() || freeBoardName(await library.listLibrary())
  return library.saveBoard(
    createBoardDocument({ name: chosen, type, ...(settings && { settings }) }),
    null,
  )
}
