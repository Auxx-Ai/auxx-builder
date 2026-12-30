/** The Markups List's tile and its markup helper (moved out of `pdf-app.tsx`). */
import { type ReactNode, useRef } from 'react'
import { ContextMenu, ContextMenuTrigger } from '../../../ui/components/context-menu'
import { useContextMenuGate } from '../../../ui/lib/context-menu-gate'
import { markupExtentPoints } from '../../commands/markups'
import type { PdfMarkup } from '../../model/markup'

/**
 * The Markups List's tile with the context menu of its rows (PDF context menu plan): a right-click
 * on a markup's row opens the markup menu; a field and every other place keep the browser's own
 * menu.
 */
export function PdfMarkupsListTile({ menu, children }: { menu: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useContextMenuGate(root, (target) =>
    // The grid decides: a markup's or zone's row opens the markup menu below (`onRowContextMenu`),
    // a heading, group or total row the grid's own menu.
    target.closest('[data-grid]') ? 'menu' : 'browser',
  )
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={root}
          className="pdf-markups-list-tab"
          data-testid="pdf-markups-list-tab"
          // Clear of an action bar shown in this tile (the followed pages tab is hidden).
          style={{
            height: '100%',
            overflow: 'auto',
            boxSizing: 'border-box',
            paddingTop: 'var(--editor-action-bar-height, 0px)',
          }}
        >
          {children}
        </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>
  )
}

/** The middle of a markup's extent, page mm (the Markups List goes there, as a search hit). */
export function markupCenter(markup: PdfMarkup) {
  const points = markupExtentPoints(markup)
  if (!points.length) return undefined
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
}
