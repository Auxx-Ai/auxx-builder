/**
 * The ghost rows of a synced tab: for each of the partner's sheets this tab lacks, a light grey
 * card with a dashed edge in its row of the shown stack (`PageStack.ghosts`), the size of the
 * partner's page, with one line giving the reason. HTML over the canvas, placed from the stack
 * frame through the camera as the fold lines are (`PageFoldLines`). The card takes no pointer, so
 * the view pans and zooms over it; a hidden or filtered sheet's line is a button whose menu offers
 * **Show in this tab**.
 */
import { Eye } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { cn } from '../../ui/lib/utils'
import type { PdfCamera } from '../workspace/contracts'
import { placeholderShowable, type ViewSyncGhost } from '../workspace/view-sync'
import { type PageStack, stackToScreen, type ViewportSize } from './page-layout'

export interface PageGhostsProps {
  /** The stack shown (its ghosts laid out from `ghosts`). */
  stack: PageStack
  camera: PdfCamera
  viewport: ViewportSize
  /** The ghosts given to `stackPages`, with their lines. */
  ghosts: readonly ViewSyncGhost[]
  /** Show in this tab on a hidden or filtered sheet's ghost. */
  onShow(ghost: ViewSyncGhost): void
}

const stopPropagation = (event: { stopPropagation(): void }) => event.stopPropagation()

export function PageGhosts(props: PageGhostsProps) {
  const { stack, camera, viewport } = props
  if (!stack.ghosts?.length || props.ghosts.length === 0) return null
  const byId = new Map(props.ghosts.map((ghost) => [ghost.id, ghost]))
  return (
    <div
      data-pdf-ghosts=""
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-label="Sheets of the linked tab missing here"
    >
      {stack.ghosts.map((placed) => {
        const ghost = byId.get(placed.id)
        if (!ghost) return null
        const topLeft = stackToScreen(camera, viewport, { x: placed.left, y: placed.top })
        const bottomRight = stackToScreen(camera, viewport, { x: placed.right, y: placed.bottom })
        const width = bottomRight.x - topLeft.x
        const height = bottomRight.y - topLeft.y
        if (
          bottomRight.x < 0 ||
          bottomRight.y < 0 ||
          topLeft.x > viewport.width ||
          topLeft.y > viewport.height
        )
          return null
        const showable = placeholderShowable(ghost.reason)
        const line = (
          <span className="truncate" data-pdf-ghost-label="">
            {ghost.label}
          </span>
        )
        return (
          <div
            key={ghost.id}
            data-pdf-ghost={ghost.key}
            data-reason={ghost.reason.kind}
            className="absolute flex items-center justify-center rounded-sm border border-dashed border-primary-400 bg-primary-100/70 px-2"
            style={{ left: topLeft.x, top: topLeft.y, width, height }}
          >
            {showable ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-pdf-ghost-menu=""
                    // No tooltip of the pane's (a hovered markup's value) over the line.
                    title=""
                    className={cn(
                      'pointer-events-auto flex max-w-full items-center gap-1.5 rounded-sm px-1 text-xs text-muted-foreground outline-none',
                      'hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                    )}
                    onPointerDown={stopPropagation}
                    onPointerUp={stopPropagation}
                    onDoubleClick={stopPropagation}
                    onContextMenu={stopPropagation}
                  >
                    {line}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center" className="min-w-40">
                  <DropdownMenuItem onSelect={() => props.onShow(ghost)}>
                    <Eye />
                    Show in this tab
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <span className="flex max-w-full px-1 text-xs text-muted-foreground">{line}</span>
            )}
          </div>
        )
      })}
    </div>
  )
}
