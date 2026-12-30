/**
 * The fold lines of a scroll with hidden sheets: an HTML line in each fold's gap of the shown stack
 * (`PageStack.folds`), placed from the stack frame through the camera as the pane's other HTML
 * overlays are (`foldLineBox`, `stackToScreen`). A thin rule each side of the label (or "2 hidden
 * sheets · Collapse" above an opened run), every sheet of the fold as its tooltip. The line is a
 * button: a click or Enter opens or collapses the fold (`onToggle`).
 *
 * Rendered with the live camera by the caller (the pane's `LiveCamera`); a paged window has no
 * folds, so it draws nothing there (the status bar's note covers it, `pagedFoldNote`). Pointer
 * events end at the line, so the page view under it never sees a click on it.
 */
import { ChevronsDownUp, EyeOff } from 'lucide-react'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { cn } from '../../ui/lib/utils'
import type { PdfCamera } from '../workspace/contracts'
import type { PageStack, ViewportSize } from './page-layout'
import { foldLineBox, type SheetFold } from './page-folds'

export interface PageFoldLinesProps {
  /** The stack shown (its folds laid out from `folds`). */
  stack: PageStack
  camera: PdfCamera
  viewport: ViewportSize
  /** The folds given to `stackPages`, by id. */
  folds: readonly SheetFold[]
  /** Opens a closed fold, collapses an opened one. */
  onToggle(fold: SheetFold): void
}

/** A line narrower than this on screen (a far zoom) is drawn this wide about its middle. */
const MIN_LINE_PX = 220

const stopPropagation = (event: { stopPropagation(): void }) => event.stopPropagation()

export function PageFoldLines(props: PageFoldLinesProps) {
  const { stack, camera, viewport } = props
  if (stack.folds.length === 0 || props.folds.length === 0) return null
  const byId = new Map(props.folds.map((fold) => [fold.id, fold]))
  return (
    <div
      data-pdf-fold-lines=""
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-label="Hidden sheets"
    >
      {stack.folds.map((placed) => {
        const fold = byId.get(placed.id)
        const box = fold && foldLineBox(placed, camera, viewport, MIN_LINE_PX)
        if (!fold || !box) return null
        const Icon = fold.open ? ChevronsDownUp : EyeOff
        return (
          <div
            key={fold.id}
            className="absolute flex items-center justify-center"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          >
            <SimpleTooltip
              contentComponent={<span className="whitespace-pre-line">{fold.tooltip}</span>}
              allowInteraction
            >
              <button
                type="button"
                data-pdf-fold-line={fold.id}
                data-open={fold.open || undefined}
                aria-expanded={fold.open}
                aria-label={fold.label}
                // No tooltip of the pane's (a hovered markup's value) over the line.
                title=""
                className={cn(
                  'group pointer-events-auto flex w-full items-center gap-2 rounded-sm px-1 text-xs whitespace-nowrap text-muted-foreground outline-none',
                  'hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                )}
                onPointerDown={stopPropagation}
                onPointerUp={stopPropagation}
                onDoubleClick={stopPropagation}
                onContextMenu={stopPropagation}
                onClick={(event) => {
                  event.stopPropagation()
                  props.onToggle(fold)
                }}
              >
                <span
                  aria-hidden="true"
                  className="h-px min-w-4 flex-1 bg-border group-hover:bg-foreground/40"
                />
                <Icon aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate" data-pdf-fold-label="">
                  {fold.label}
                </span>
                <span
                  aria-hidden="true"
                  className="h-px min-w-4 flex-1 bg-border group-hover:bg-foreground/40"
                />
              </button>
            </SimpleTooltip>
          </div>
        )
      })}
    </div>
  )
}
