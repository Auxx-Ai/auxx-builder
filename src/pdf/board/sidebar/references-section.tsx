import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import { Count } from '../../panel/count'
import { SectionRow } from '../../panel/section-row'
import { usePdfSidebarSectionOpen } from '../../panel/sidebar-sections'
import { BoardReferencesPanel } from '../references-panel'
import type { BoardSidebarContext } from './board-sidebar-store'

/**
 * The board sidebar's References: the References list moved from the board tab's right dock (Q2)
 * with the same live list (BA16: the selected clip's references; several clips, a group each;
 * nothing selected, a row per clip with its count not placed), Place, Place all and dragging a
 * reference onto the board (BA18). The strip's toggle, the bar's References (n) and `BR` open the
 * sidebar here (`useBoardWiring`'s `showReferences`).
 */
export function BoardReferencesSection({ context }: { context: BoardSidebarContext }) {
  const [open, setOpen] = usePdfSidebarSectionOpen('boardReferences')
  const { references, store } = context
  const count = references.count
  return (
    <SectionRow
      sectionId="boardReferences"
      label="References"
      icon={<SidebarIcon id="references" />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={
        count ? <Count value={count} title={`${count} of the selected clip not placed`} /> : null
      }
      description="The views the selected clip’s callouts name; Place or drag one onto the board."
    >
      <BoardReferencesPanel
        boardId={context.boardId}
        list={references}
        sources={context.sources}
        drawVersion={context.drawVersion}
        hasClips={store.document.items.some((item) => item.kind === 'clip')}
      />
    </SectionRow>
  )
}
