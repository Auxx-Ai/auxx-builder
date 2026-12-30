/**
 * A label's own leader: an icon button opening a gallery of the leaders (Line, Arc, Elbow, Never,
 * or the app's `offered`), each a tile with the app's picture, and As type a row under them (leader
 * menu; the ribbon's gallery menus). The button draws the label's own leader; As type and Mixed
 * draw it muted. `LabelRotationField` ends in it (the PDF app); `LabelLeaderRow` stands it in its
 * own row (Auxx Builder, no rotation).
 */
import { useState } from 'react'
import type { LabelLeaderOverride } from '../../model/annotation-label'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../components/dropdown-menu'
import { IconButton } from '../components/icon-button'
import { GalleryGrid, type GalleryOption, type GalleryRow } from '../gallery-picker'
import { galleryPicture } from '../gallery-pictures'
import { cn } from '../lib/utils'
import { MIXED_PLACEHOLDER } from '../measurement-field'
import { useLabelPart } from './label-environment'
import { labelLeaderMenuState, labelLeaderPick } from './label-model'
import type { LabelLeaderChoice, LabelLeaderMenuProps, LabelLeaderModel } from './types'

/** A leader drawn small: the label's box, its anchor, and the line, arc, elbow or none between. */
export function LabelLeaderIcon({ leader }: { leader: LabelLeaderOverride }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
    >
      <rect x="8.5" y="2.5" width="6" height="4" rx="1" strokeWidth="1.25" />
      <circle cx="3" cy="13" r="1.5" fill="currentColor" stroke="none" />
      {leader === 'line' && <path d="M4 12 L9 7" strokeWidth="1.25" strokeLinecap="round" />}
      {leader === 'arc' && <path d="M4 12 Q4 6 9 5" strokeWidth="1.25" strokeLinecap="round" />}
      {leader === 'elbow' && (
        <path
          d="M3 11.5 V4.5 H8.5"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}

export function LabelLeaderMenu({ leader, disabled, onError, className }: LabelLeaderMenuProps) {
  const menu = labelLeaderMenuState(leader, MIXED_PLACEHOLDER)
  const part = useLabelPart('leader')
  const [open, setOpen] = useState(false)
  const tiles: GalleryOption<LabelLeaderChoice>[] = []
  const rows: GalleryRow<LabelLeaderChoice>[] = []
  for (const choice of menu.choices) {
    const itemProps = { 'data-option-value': choice.value }
    if (choice.pictureKey)
      tiles.push({
        value: choice.value,
        title: choice.label,
        picture: galleryPicture(choice.pictureKey),
        itemProps,
      })
    else rows.push({ value: choice.value, title: choice.label, itemProps })
  }
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <IconButton
          size="icon-xs"
          label="Leader"
          tooltip={menu.tooltip}
          {...part}
          className={cn(className, menu.muted && 'text-muted-foreground')}
        >
          <LabelLeaderIcon leader={menu.icon} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <GalleryGrid<LabelLeaderChoice>
          role="menu"
          aria-label="Leader"
          // Four leaders, two rows of two.
          columns={2}
          options={tiles}
          rows={rows}
          value={menu.checked}
          onChoose={(next) => {
            setOpen(false)
            const pick = labelLeaderPick(leader, next)
            if (pick !== undefined) onError(leader.onCommit(pick))
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The leader menu in a row of its own ("Leader" and the menu at its end), where there is no rotation. */
export function LabelLeaderRow({
  leader,
  disabled,
}: {
  leader: LabelLeaderModel
  disabled?: boolean
}) {
  const [error, setError] = useState<string | null>(null)
  const part = useLabelPart('leader-row')
  return (
    <div {...part} className="flex flex-col gap-1 px-2 pb-1.5">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs text-muted-foreground">Leader</span>
        <LabelLeaderMenu
          leader={leader}
          disabled={disabled}
          onError={setError}
          className="ml-auto"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-[var(--destructive)]">
          {error}
        </p>
      )}
    </div>
  )
}
