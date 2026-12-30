/**
 * New board of a type: a board made from a recipe, under the next free board name. The empty Free
 * board of New board is `src/persistence/new-board.ts`.
 */
import { type BoardDocument, createBoardDocument } from '../../board/document'
import type { LibraryEntry } from '../../persistence/library-entry'
import { freeBoardName, NEW_BOARD_NAME } from '../../persistence/new-board'
import type { BoardSettings } from '../../board/model'
import type { BoardRecipe } from './board-recipes'
import { type ClipRegisterRead, clipsOnSheets } from './clip-versions'

/**
 * Saves a new board of `recipe`: its type, subject and first items, under the recipe's name or the
 * next free one ("Pour 3 2"…). `entries` collects names used in one batch. `settings`: the
 * project's board defaults (`boardSettingsOfProject`, BA11); absent: the boards'.
 */
export async function createBoardFromRecipe(
  library: {
    listLibrary(): Promise<LibraryEntry[]>
    saveBoard(document: unknown, baseRevisionId: string | null): Promise<BoardDocument>
  },
  recipe: BoardRecipe,
  entries?: LibraryEntry[],
  settings?: BoardSettings,
  /** The register a clip's PDF belongs to: clips of revision pages take the sheet's id. */
  readRegister?: ClipRegisterRead,
): Promise<BoardDocument> {
  const listed = entries ?? (await library.listLibrary())
  const name = freeBoardName(listed, recipe.name.trim() || NEW_BOARD_NAME)
  const saved = await library.saveBoard(
    createBoardDocument({
      name,
      type: recipe.type,
      ...(recipe.subject ? { subject: recipe.subject } : {}),
      items: await clipsOnSheets(recipe.items, readRegister),
      ...(settings && { settings }),
    }),
    null,
  )
  // A batch's next board sees this name as taken.
  entries?.push({ id: saved.documentId, kind: 'board', name, trashed: false, modifiedAt: null })
  return saved
}
