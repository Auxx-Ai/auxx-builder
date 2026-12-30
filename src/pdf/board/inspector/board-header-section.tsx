/**
 * The board in the Inspector with nothing selected: its type, subject and item counts, and its
 * settings: what clips do with newer page versions (DB12) and the connector style (DB9). The
 * settings moved here from the board's strip. The name is the panel's header
 * (`BoardInspectorName`). Each change is one board undo step.
 */
import type { BoardDocument } from '../../../board/document'
import { BOARD_TYPES, type BoardSettings, type BoardType } from '../../../board/model'
import { useCommittedText } from '../../../ui/use-committed-text'
import { InspectorSection } from '../../../ui/inspector-section'
import { PdfOutputRow, PdfSelectField, PdfTextField } from '../../inspector/fields'
import { BOARD_TYPE_LABELS, boardSubjectLabel, renamedSubject } from '../board-recipes'
import { boardItemCounts } from '../board-status'
import type { BoardStore } from '../board-store'
import { setBoardRevisions } from '../clip-versions'
import { renameBoard, setBoardConnectorStyle, setBoardSubject, setBoardType } from '../edits'
import { boardItemCountsText, lineStyleStates } from './board-inspector-model'
import { BoardLineRows, runBoardEdit } from './board-line-rows'

const REVISION_OPTIONS: readonly { value: BoardSettings['revisions']; label: string }[] = [
  { value: 'ask', label: 'Ask (Newer version badge)' },
  { value: 'follow', label: 'Follow automatically' },
]

export function BoardHeaderSection({ board, store }: { board: BoardDocument; store: BoardStore }) {
  const subject = boardSubjectLabel(board.subject)
  const renamable = !!board.subject && board.subject.kind !== 'element'
  // A level-stack board's type is not one New board offers: shown, not offered.
  const types = BOARD_TYPES.includes(board.type) ? BOARD_TYPES : [...BOARD_TYPES, board.type]
  return (
    <>
      <InspectorSection title="Board">
        <PdfSelectField<BoardType>
          label="Type"
          description="The board's starting recipe; changing it changes nothing on the board."
          state={{ value: board.type, mixed: false }}
          options={types.map((type) => ({ value: type, label: BOARD_TYPE_LABELS[type] }))}
          onCommit={(type) => runBoardEdit(store, setBoardType(type), 'Board type')}
        />
        {board.subject &&
          (renamable ? (
            <PdfTextField
              label="Subject"
              state={{ value: subject ?? '', mixed: false }}
              onCommit={(name) =>
                name.trim() && board.subject
                  ? runBoardEdit(
                      store,
                      setBoardSubject(renamedSubject(board.subject, name.trim())),
                      'Rename subject',
                    )
                  : 'A subject needs a name.'
              }
            />
          ) : (
            <PdfOutputRow
              label="Subject"
              value={subject ?? ''}
              {...(board.subject.kind === 'element' ? { description: "The element's mark." } : {})}
            />
          ))}
        <PdfOutputRow label="Items" value={boardItemCountsText(boardItemCounts(board.items))} />
      </InspectorSection>
      <InspectorSection title="Board settings">
        <PdfSelectField<BoardSettings['revisions']>
          label="New page versions"
          description="When a clip's page has a newer version: show the Newer version badge, or follow it automatically."
          state={{ value: board.settings.revisions, mixed: false }}
          options={REVISION_OPTIONS}
          onCommit={(revisions) =>
            runBoardEdit(
              store,
              setBoardRevisions(revisions),
              revisions === 'follow' ? 'Follow new versions' : 'Ask about new versions',
            )
          }
        />
      </InspectorSection>
      <InspectorSection title="Connector style">
        <BoardLineRows
          states={lineStyleStates([board.settings.connectorStyle])}
          minOpacity={1}
          onStyle={(part, label) =>
            runBoardEdit(
              store,
              setBoardConnectorStyle({ ...board.settings.connectorStyle, ...part }),
              `Board connector ${label.toLowerCase()}`,
            )
          }
        />
      </InspectorSection>
    </>
  )
}

/** The board's name in the panel's header, renamed in place (one undo step). */
export function BoardInspectorName({ board, store }: { board: BoardDocument; store: BoardStore }) {
  const field = useCommittedText({
    value: board.name,
    apply: (text) => {
      const next = text.trim()
      if (!next) return 'A board needs a name.'
      if (next === board.name) return null
      return runBoardEdit(store, renameBoard(next), 'Rename board')
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  return (
    <input
      aria-label="Board name"
      aria-invalid={!!field.error}
      title={field.error ?? undefined}
      data-board-inspector-name=""
      className="h-7 w-full min-w-0 rounded bg-transparent px-1 text-xs font-semibold tracking-wide outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-invalid:ring-1 aria-invalid:ring-destructive"
      {...field.inputProps}
    />
  )
}
