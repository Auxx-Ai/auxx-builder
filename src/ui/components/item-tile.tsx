/**
 * One tile of an `ItemView` in Icons (item views plan, "The icon tile"): a picture fitted in a
 * fixed square box with badges in its corners, the caption under it on at most two lines (then …,
 * the full text in the tooltip), a ⋯ menu top-right on hover and a checkbox bottom-right on hover
 * or while several items are selected, as rows show theirs.
 *
 * ```
 * ┌──────────────┐
 * │ 12         ⋯ │  topLeft badge, menu on hover
 * │   [picture]  │
 * │ 1/4″       ☐ │  bottomLeft badge, checkbox
 * └──────────────┘
 *   A-101 Floor     caption
 * ```
 *
 * The tile is the `group/tree-row` of its menu button (`RowMenu` shows on that group's hover). A
 * click anywhere on the tile but its controls is `onClick`; a double-click on the caption is
 * `onCaptionDoubleClick` (rename). Right-click menus are the caller's: wrap the tile in
 * `RowContextMenu`. The box carries `data-list-drag-target` (where a drag's ghost settles).
 *
 * In a sheet bar (`ItemView` with `barFlow`, which provides `ItemTileBar`) the same tile has a
 * landscape box and a one-line caption; at Tiny the box has no room for the bottom-left badge, here
 * and in the sidebar, and the controls leave the tile's middle to its click: a small ⋯ in the
 * corner, the checkbox only while selecting, at left.
 */
import {
  createContext,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useContext,
  useRef,
} from 'react'
import { cn } from '../lib/utils'
import { Checkbox } from './checkbox'
import { type RowCheckModifiers, useRowCheckHandlers } from './tree-row'
import { ITEM_TILE } from './item-view-model'

/** The tile's measures in a sheet bar, CSS px; null: the sidebar's tile. */
export interface ItemTileBarMeasures {
  boxHeightPx: number
  padPx: number
  captionPx: number
}
export const ItemTileBar = createContext<ItemTileBarMeasures | null>(null)

/** A small chip in a tile's corner (page number, scale): translucent, 10px, tabular numbers. */
export function TileBadge({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { children: ReactNode }) {
  return (
    <span
      {...props}
      className={cn(
        'max-w-full truncate rounded-sm bg-background/80 px-1 text-[10px] leading-4 text-foreground tabular-nums shadow-xs backdrop-blur-sm',
        className,
      )}
    >
      {children}
    </span>
  )
}

/**
 * A picture's corner checkbox (`ItemTile`, and the List view's preview rows of the type dialogs):
 * shown on hover and keyboard focus of its `group/tree-row`, and always while `selecting`. Absolute;
 * the caller places it over its picture box.
 */
export function TileCheckbox({
  selected,
  selecting = false,
  onSelectChange,
  label,
  className,
  style,
}: {
  selected: boolean | 'indeterminate'
  selecting?: boolean
  onSelectChange?: (selected: boolean, modifiers: RowCheckModifiers) => void
  label: string
  className?: string
  style?: CSSProperties
}) {
  const check = useRowCheckHandlers(onSelectChange)
  return (
    <span
      className={cn(
        'absolute z-10 flex transition-opacity',
        !selecting &&
          'opacity-0 group-hover/tree-row:opacity-100 group-has-[:focus-visible]/tree-row:opacity-100 [@media(hover:none)]:opacity-100',
        className,
      )}
      style={style}
    >
      <Checkbox checked={selected} aria-label={label} className="bg-background" {...check} />
    </span>
  )
}

export interface ItemTileProps {
  /** The picture, fitted in the box by the caller (`max-h-full max-w-full`). */
  picture: ReactNode
  /** The box's edge, CSS px (`ITEM_TILE.boxPx[size]`). */
  boxPx: number
  caption: string
  /** Replaces the caption (a rename field under the tile). */
  captionContent?: ReactNode
  /** Attributes of the caption element (test hooks such as `data-pdf-page-label`). */
  captionProps?: HTMLAttributes<HTMLSpanElement> & Record<`data-${string}`, unknown>
  /** The tile's tooltip; default the caption. */
  tooltip?: string
  /** Badges in the box's corners; the top-right corner is the menu's. */
  badges?: { topLeft?: ReactNode; bottomLeft?: ReactNode }
  /** The ⋯ menu (a `RowMenu`), top-right, shown on hover. */
  menu?: ReactNode
  /** The item being read or used: the accent border. */
  current?: boolean
  selected: boolean
  /** Several items are selected: every tile shows its checkbox. */
  selecting?: boolean
  onSelectChange?: (selected: boolean, modifiers: RowCheckModifiers) => void
  selectionLabel?: string
  /** The tile's accessible name; default the caption. */
  ariaLabel?: string
  onClick?: (event: MouseEvent<HTMLElement>) => void
  onCaptionDoubleClick?: () => void
  className?: string
}

export function ItemTile({
  picture,
  boxPx,
  caption,
  captionContent,
  captionProps,
  tooltip,
  badges,
  menu,
  current = false,
  selected,
  selecting = false,
  onSelectChange,
  selectionLabel,
  ariaLabel,
  onClick,
  onCaptionDoubleClick,
  className,
}: ItemTileProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const bar = useContext(ItemTileBar)
  const padPx = bar?.padPx ?? ITEM_TILE.padPx
  const boxHeightPx = bar?.boxHeightPx ?? boxPx
  const tiny = boxPx <= ITEM_TILE.boxPx.tiny
  return (
    <div
      data-item-tile
      className={cn(
        'group/tree-row relative flex flex-col items-center rounded-md text-sm hover:bg-accent',
        selected && 'bg-accent text-accent-foreground',
        className,
      )}
      style={{ padding: padPx }}
    >
      {/* The tile's click target under its controls; keys and focus land here. */}
      <button
        ref={buttonRef}
        type="button"
        aria-pressed={selected}
        aria-label={ariaLabel ?? caption}
        title={tooltip ?? caption}
        data-item-view-focus
        className="absolute inset-0 rounded-md focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
        onClick={onClick}
      />
      <span
        data-list-drag-target
        data-current={current || undefined}
        className={cn(
          'pointer-events-none relative flex shrink-0 items-center justify-center rounded-sm',
          current && 'outline-2 outline-offset-1 outline-info',
        )}
        style={{ width: boxPx, height: boxHeightPx }}
      >
        {picture}
        {badges?.topLeft && (
          <span className="absolute top-0.5 left-0.5 flex max-w-[70%]">{badges.topLeft}</span>
        )}
        {badges?.bottomLeft && !tiny && (
          <span className="absolute bottom-0.5 left-0.5 flex max-w-[70%]">{badges.bottomLeft}</span>
        )}
      </span>
      {menu && (
        <span
          className={cn(
            'absolute z-10 flex',
            tiny ? 'top-0 right-0 [&_button]:size-4.5 [&_svg]:size-3' : 'top-1 right-1',
          )}
        >
          {menu}
        </span>
      )}
      {onSelectChange && (!tiny || selecting) && (
        <TileCheckbox
          selected={selected}
          selecting={selecting}
          onSelectChange={onSelectChange}
          label={selectionLabel ?? `Select ${caption}`}
          className={tiny ? 'left-1' : 'right-1.5'}
          style={{ top: padPx + boxHeightPx - 20 }}
        />
      )}
      <span
        className={cn(
          'relative w-full min-w-0 text-center',
          !bar && 'text-xs leading-4',
          bar && (tiny ? 'text-[10px]' : 'text-[11px] font-medium'),
        )}
        style={
          bar
            ? { height: bar.captionPx, lineHeight: `${bar.captionPx}px` }
            : {
                marginTop: ITEM_TILE.captionGapPx,
                height: ITEM_TILE.captionLines * ITEM_TILE.captionLinePx,
              }
        }
      >
        {captionContent ? (
          captionContent
        ) : (
          <span
            {...captionProps}
            title={tooltip ?? caption}
            className={bar ? 'block truncate' : 'line-clamp-2 break-words'}
            onClick={(event) => {
              buttonRef.current?.focus({ preventScroll: true })
              onClick?.(event)
            }}
            onDoubleClick={onCaptionDoubleClick}
          >
            {caption}
          </span>
        )}
      </span>
    </div>
  )
}
