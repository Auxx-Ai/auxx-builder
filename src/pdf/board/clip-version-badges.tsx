/**
 * The Newer version badge of a board's clips: over the top right corner of each clip offered a
 * newer version of its page, a badge whose menu gives Update, Keep this version and Compare. A clip
 * being updated shows "Finding the view…" instead while the drawing index reads the new page. A
 * clip whose outline was edited by hand (DB26) says so in its badge ("Outline edited by hand"):
 * Update keeps its outline and masks on the page, so the person checks what the new content shows
 * through them.
 */
import { GitCompareArrows, Loader2, RefreshCw } from 'lucide-react'
import { boundsOf } from '../../geometry/vec2'
import { clipOutline } from '../../board/geometry'
import type { BoardClip } from '../../board/model'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import type { PdfCamera } from '../workspace/contracts'
import { type BoardViewport, boardToScreen } from './board-camera'

/** What the badge of a clip with a hand-edited outline adds (DB26). */
export const OUTLINE_EDITED_NOTE = 'Outline edited by hand'

export interface ClipVersionBadge {
  clip: BoardClip
  /** Its source page's own turn, clockwise degrees. */
  pageRotation: number
  /** Offered a newer version (a menu), or being updated (a note). */
  state: 'newer' | 'pending'
}

export interface ClipVersionBadgesProps {
  badges: readonly ClipVersionBadge[]
  camera: PdfCamera
  viewport: BoardViewport
  onUpdate(clip: BoardClip): void
  onKeep(clip: BoardClip): void
  onCompare(clip: BoardClip): void
}

export function ClipVersionBadges(props: ClipVersionBadgesProps) {
  const { camera, viewport } = props
  if (!viewport.width) return null
  return (
    <>
      {props.badges.map(({ clip, pageRotation, state }) => {
        const screen = clipOutline(clip.source.region, clip.placement, pageRotation).map((p) =>
          boardToScreen(camera, viewport, p),
        )
        const box = boundsOf(screen)
        // Off screen: no badge.
        if (box.x > viewport.width || box.y > viewport.height || box.x + box.width < 0) return null
        if (box.y + box.height < 0) return null
        const style = {
          left: Math.min(viewport.width - 4, Math.max(4, box.x + box.width)),
          top: Math.min(viewport.height - 24, Math.max(4, box.y + 4)),
        }
        if (state === 'pending')
          return (
            <span
              key={clip.id}
              className="-translate-x-full pointer-events-none absolute flex items-center gap-1 rounded-sm border bg-popover px-1.5 py-0.5 text-muted-foreground text-xs shadow-sm"
              style={style}
              data-clip-version={clip.id}
              data-clip-version-state="pending"
            >
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Finding the view…
            </span>
          )
        return (
          <DropdownMenu key={clip.id}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="-translate-x-full absolute rounded-sm border border-amber-500/60 bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900 text-xs shadow-sm hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900"
                style={style}
                data-clip-version={clip.id}
                data-clip-version-state="newer"
                aria-label={`Newer version of ${clip.name ?? 'the clip'}'s page${clip.outlineEdited ? '; outline edited by hand' : ''}`}
                {...(clip.outlineEdited && { 'data-clip-outline-edited': '' })}
              >
                Newer version
                {clip.outlineEdited && (
                  <span className="block font-normal text-[0.6875rem] leading-tight">
                    {OUTLINE_EDITED_NOTE}
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onSelect={() => props.onUpdate(clip)}>
                <RefreshCw aria-hidden />
                Update
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => props.onKeep(clip)}>
                Keep this version
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => props.onCompare(clip)}>
                <GitCompareArrows aria-hidden />
                Compare
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      })}
    </>
  )
}
