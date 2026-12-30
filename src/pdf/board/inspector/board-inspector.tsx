/**
 * The PDF app's Inspector on a board tab. `useBoardInspector` gives `PdfInspector` the panel's
 * title, header and sections for the active board tab:
 *
 * - nothing selected: the board's name in the header, then its type, subject, item counts and
 *   settings (`BoardHeaderSection`);
 * - clips (`ClipSection`), connectors (`ConnectorSection`) or perimeter strips (`StripSection`);
 * - several kinds: the shared header (counts by kind, Locked where every item has a lock), as the
 *   PDF Inspector does for mixed markups;
 * - markups (`markup`): the `markups` slot, which the wiring fills with the PDF's own
 *   `PdfMarkupInspector` on the board page document (`BoardMarkupSection`).
 *
 * The hook re-renders its caller (the PDF app) only when the title changes; the sections subscribe
 * to the board's store and the tab's selection themselves, so a board edit renders the panel only.
 */
import { type ReactNode, useCallback, useSyncExternalStore } from 'react'
import type { BoardDocument } from '../../../board/document'
import {
  type BoardClip,
  type BoardConnector,
  type BoardItem,
  type BoardStrip,
  boardItemLocked,
} from '../../../board/model'
import { FieldNote } from '../../../ui/field-panel'
import { InspectorSection } from '../../../ui/inspector-section'
import { PdfCheckboxField, PdfOutputRow } from '../../inspector/fields'
import { pdfSelectionStore } from '../../interaction/selection'
import { boardItemCounts } from '../board-status'
import type { BoardStore } from '../board-store'
import type { PdfDisplayUnits } from '../../app/format'
import { lockableItem, setItemsLocked } from '../edits'
import { BoardHeaderSection, BoardInspectorName } from './board-header-section'
import {
  boardInspectorSelection,
  boardInspectorTitle,
  boardItemCountsText,
  sharedState,
} from './board-inspector-model'
import { type BoardInspectorSources, useBoardInspectorSources } from './board-inspector-sources'
import { runBoardEdit } from './board-line-rows'
import { ClipSection } from './clip-section'
import { ConnectorSection } from './connector-section'
import { StripSection } from './strip-section'

/** What the Inspector shows for a board tab (`PdfInspector`'s `board`). */
export interface BoardInspectorView {
  title: string
  headerContent?: ReactNode
  content: ReactNode
}

/** What the board's markups show in the Inspector (`BoardMarkupSection`). */
export interface BoardInspectorMarkupSlotInput {
  board: BoardDocument
  store: BoardStore
  /** The selected markup items' ids. */
  ids: readonly string[]
  units: PdfDisplayUnits
}

export interface BoardInspectorSlots {
  /** The sections of selected markups; absent: a note that they have none here. */
  markups?(input: BoardInspectorMarkupSlotInput): ReactNode
}

export interface BoardInspectorInput {
  /** The active board's store, or null (no board tab active, or not read yet). */
  store: BoardStore | null
  /** The active board tab. */
  presentationId: string | null
  /** Go to source of a clip (DB5). */
  onOpenSource?(clip: BoardClip): void
  slots?: BoardInspectorSlots
}

/** The tab's selected ids, kept while the tab is hidden. */
function useBoardSelectionIds(presentationId: string): readonly string[] {
  const selection = pdfSelectionStore(presentationId)
  return useSyncExternalStore(selection.subscribe, () => selection.get().ids)
}

/**
 * The board Inspector of the active board tab, given the display units; null while no board tab
 * is active or its board is not read yet.
 */
export function useBoardInspector(
  input: BoardInspectorInput,
): ((units: PdfDisplayUnits) => BoardInspectorView) | null {
  const { store, presentationId } = input
  const selection = presentationId ? pdfSelectionStore(presentationId) : null
  // Only the title is read here: the caller renders again when it changes, not on every edit.
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = [store?.subscribe(listener), selection?.subscribe(listener)]
      return () => {
        for (const off of offs) off?.()
      }
    },
    [store, selection],
  )
  const title = useSyncExternalStore(subscribe, () =>
    store && selection
      ? boardInspectorTitle(boardInspectorSelection(store.document, selection.get().ids))
      : '',
  )
  if (!store || !presentationId) return null
  return (units) => ({
    title,
    headerContent: title === 'Board' ? <BoardInspectorHeaderName store={store} /> : undefined,
    content: (
      <BoardInspectorContent
        store={store}
        presentationId={presentationId}
        units={units}
        {...(input.onOpenSource ? { onOpenSource: input.onOpenSource } : {})}
        {...(input.slots ? { slots: input.slots } : {})}
      />
    ),
  })
}

function useBoard(store: BoardStore): BoardDocument {
  useSyncExternalStore(store.subscribe, () => store.snapshot)
  return store.document
}

function BoardInspectorHeaderName({ store }: { store: BoardStore }) {
  const board = useBoard(store)
  return <BoardInspectorName key={board.documentId} board={board} store={store} />
}

export function BoardInspectorContent({
  store,
  presentationId,
  units,
  onOpenSource,
  slots,
}: {
  store: BoardStore
  presentationId: string
  units: PdfDisplayUnits
  onOpenSource?(clip: BoardClip): void
  slots?: BoardInspectorSlots
}) {
  const board = useBoard(store)
  const ids = useBoardSelectionIds(presentationId)
  const sources = useBoardInspectorSources(presentationId)
  const selection = boardInspectorSelection(board, ids)
  return (
    <div data-board-inspector={selection.kind ?? 'board'} className="contents">
      <BoardInspectorSections
        board={board}
        store={store}
        items={selection.items}
        kind={selection.kind}
        sources={sources}
        units={units}
        {...(onOpenSource ? { onOpenSource } : {})}
        {...(slots ? { slots } : {})}
      />
    </div>
  )
}

function BoardInspectorSections({
  board,
  store,
  items,
  kind,
  sources,
  units,
  onOpenSource,
  slots,
}: {
  board: BoardDocument
  store: BoardStore
  items: readonly BoardItem[]
  kind: ReturnType<typeof boardInspectorSelection>['kind']
  sources: BoardInspectorSources | null
  units: PdfDisplayUnits
  onOpenSource?(clip: BoardClip): void
  slots?: BoardInspectorSlots
}) {
  switch (kind) {
    case null:
      return <BoardHeaderSection board={board} store={store} />
    case 'clip':
      return (
        <ClipSection
          clips={items as BoardClip[]}
          store={store}
          sources={sources}
          {...(onOpenSource ? { onOpenSource } : {})}
        />
      )
    case 'connector':
      return (
        <ConnectorSection
          connectors={items as BoardConnector[]}
          boardStyle={board.settings.connectorStyle}
          store={store}
        />
      )
    case 'strip':
      return (
        <StripSection
          strips={items as BoardStrip[]}
          items={board.items}
          store={store}
          sources={sources}
          units={units}
        />
      )
    case 'markup':
      // The board's markups in `PdfMarkupInspector` (the wiring's slot).
      return slots?.markups ? (
        slots.markups({ board, store, ids: items.map((item) => item.id), units })
      ) : (
        <InspectorSection title="Annotation">
          <FieldNote>Annotations have no settings here.</FieldNote>
        </InspectorSection>
      )
    case 'frame':
    case 'mixed':
      return <MixedSection items={items} store={store} />
  }
}

/** Several kinds selected (or frames): what they are, and Locked where every item has a lock. */
function MixedSection({ items, store }: { items: readonly BoardItem[]; store: BoardStore }) {
  const lockable = items.every(lockableItem)
  const ids = items.map((item) => item.id)
  return (
    <InspectorSection title="Selection">
      <PdfOutputRow label="Items" value={boardItemCountsText(boardItemCounts(items))} />
      {lockable && (
        <PdfCheckboxField
          label="Locked"
          description="Locked items are not moved, turned, zoomed, edited or deleted."
          state={sharedState(items, boardItemLocked)}
          onCommit={(locked) =>
            runBoardEdit(store, setItemsLocked(ids, locked), locked ? 'Lock' : 'Unlock')
          }
        />
      )}
    </InspectorSection>
  )
}
