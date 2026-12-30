/**
 * The left sidebar's sections on a board tab: in place of the PDF's document sections,
 * **References** (BW7), **Sources** (BW8), **Contents** (BW9) and, from `BW-4`, **Related boards**
 * (BW10), in that order; the Set panel above and Recent below stay. Each section's open state is
 * kept as the PDF's are, under the board's own ids (`boardReferences`, `boardSources`,
 * `boardContents`, `boardRelated`; `boardNavigator` for `BW-5`'s Navigator in the panel's bottom),
 * so a board's sections never open a PDF's (BW12). The sidebar's search filters Sources, Contents
 * and Related boards (by name).
 *
 * The sections read the board tab's pane through what it publishes (`board-sidebar-store.ts`);
 * until the board is read they show nothing.
 */
import { useSyncExternalStore } from 'react'
import type { BoardStore } from '../board-store'
import { type BoardSidebarContext, useBoardSidebarContext } from './board-sidebar-store'
import { BoardContentsSection } from './contents-section'
import { BoardReferencesSection } from './references-section'
import { BoardRelatedSection, type BoardRelatedSectionProps } from './related-section'
import { type BoardSourcesReads, BoardSourcesSection } from './sources-section'

export function BoardSidebarSections({
  presentationId,
  query,
  reads,
  related,
}: {
  presentationId: string
  query: string
  reads: BoardSourcesReads
  /** What Related boards reads: the board's project, the library, Open board. */
  related: BoardRelatedReads
}) {
  const context = useBoardSidebarContext(presentationId)
  if (!context) return null
  return (
    <>
      <BoardReferencesSection context={context} />
      <BoardSourcesSection context={context} reads={reads} query={query} />
      <BoardContentsSection context={context} query={query} />
      <BoardRelatedMount context={context} related={related} query={query} />
    </>
  )
}

export type BoardRelatedReads = Pick<BoardRelatedSectionProps, 'project' | 'library' | 'openBoard'>

/** Related boards on the board's live document (its subject and clips as edited). */
function BoardRelatedMount({
  context,
  related,
  query,
}: {
  context: BoardSidebarContext
  related: BoardRelatedReads
  query: string
}) {
  const store: BoardStore = context.store
  useSyncExternalStore(store.subscribe, () => store.snapshot)
  return <BoardRelatedSection board={store.document} query={query} {...related} />
}
