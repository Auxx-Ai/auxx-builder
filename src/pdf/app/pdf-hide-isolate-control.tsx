import { useRef } from 'react'
import { CopyPlus, X } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import {
  groupState,
  type LayerVisibility,
  nextVisibility,
  nextVisibilityText,
  VisibilityToggle,
} from '../../ui/components/layer-toggles'
import {
  HideIsolateButton,
  type HideIsolateCommand,
  HideIsolateCommandItems,
} from '../../ui/hide-isolate-parts'
import { cn } from '../../ui/lib/utils'
import { type EyeState, type HideMode, hiddenMarkupsText } from '../view/hide-isolate'

/** A resolved Hide/Isolate command as the menu lists it (the shared shape). */
export type PdfHideIsolateCommand = HideIsolateCommand

/** What the Hide/Isolate menu lists: the bottom bar's and the frame label's are one. */
export interface PdfHideIsolateMenuProps {
  /** `HH`, `HI`, `HC`, `IC` and `HR` in menu order, resolved (labels, keys, reasons). */
  actions: readonly PdfHideIsolateCommand[]
  /** The tab hides nothing now: the button reads "Hide/Isolate" without the accent. */
  empty: boolean
  /** Markups hidden or dimmed one by one: "n hidden markups". */
  markupEntries: number
  /** The hidden or dimmed conditions, each with its three-state eye. */
  conditions: readonly { conditionId: string; name: string; mode: HideMode }[]
  /**
   * The groups of sheet lines, each with its two-state eye (HS6: they cannot dim) and ✕. `page`
   * names its page, or a rule's sheets; `off`, its eye is open and the group shows; `applies`, a
   * preset's row, which goes on other sheets.
   */
  drawingGroups?: readonly {
    key: string
    label: string
    page: string
    off?: boolean
    applies?: boolean
  }[]
  /** A condition's eye; the header's goes over every row. */
  onConditionsEye: (conditionIds: readonly string[], eye: EyeState) => void
  /** A sheet lines row's eye. */
  onDrawingOff?: (key: string, off: boolean) => void
  /** A sheet lines row's ✕. */
  onRemoveDrawing?: (key: string) => void
  /** A preset's row: Apply to sheets… */
  onApplyDrawing?: (key: string) => void
  /**
   * A sheet lines row under the pointer or the keyboard (`on`) and when it leaves: its group is drawn
   * in the Reveal Hidden tint on the sheet. Null with `on` false: the menu closed.
   */
  onPreviewDrawing?: (key: string | null, on: boolean) => void
}

export interface PdfHideIsolateControlProps extends PdfHideIsolateMenuProps {
  /** Markups the set hides or dims: "Hide/Isolate · 12 hidden". */
  count: number
}

const eyeOfMode = (mode: HideMode | null): EyeState =>
  mode === 'hide' ? 'hidden' : mode === 'dim' ? 'dimmed' : 'shown'

const SECTION_LABEL = 'min-w-0 flex-1 text-xs font-medium text-muted-foreground'

/**
 * The Hide/Isolate menu: the commands, then what the tab hides: sheet lines, then conditions, which
 * behave differently. A row's eye keeps the menu open. A condition shown again stays until the menu
 * closes, so its eye can go on round (the menu's contents leave with it, and this ref). The bottom
 * bar's button and the frame's label open the same items.
 */
export function PdfHideIsolateMenuItems({
  actions,
  markupEntries,
  conditions,
  drawingGroups = [],
  onConditionsEye,
  onDrawingOff,
  onRemoveDrawing,
  onApplyDrawing,
  onPreviewDrawing,
}: PdfHideIsolateMenuProps) {
  const markups = hiddenMarkupsText(markupEntries)
  const listed = useRef(new Map<string, string>())
  const applying = useRef(false)
  for (const condition of conditions) listed.current.set(condition.conditionId, condition.name)
  const rows = [...listed.current].map(([conditionId, name]) => ({
    conditionId,
    name,
    eye: eyeOfMode(
      conditions.find((condition) => condition.conditionId === conditionId)?.mode ?? null,
    ),
  }))
  const allEye = groupState(
    rows.map((row) => row.eye as LayerVisibility),
    'shown',
  )
  const ids = rows.map((row) => row.conditionId)
  return (
    <>
      {/* Reset (`HR`), the last command, under a separator. */}
      <HideIsolateCommandItems
        actions={actions.map((action, index) =>
          index === actions.length - 1 ? { ...action, separator: true } : action,
        )}
      />
      {drawingGroups.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <div className="px-2 py-1">
            <span className={SECTION_LABEL} data-hidden-section="drawing">
              Sheet lines
            </span>
          </div>
          {drawingGroups.map((group) => (
            <DropdownMenuItem
              key={group.key}
              className="gap-2 py-0.5 pl-1 text-sm"
              data-hidden-drawing={group.key}
              data-hidden-off={group.off || undefined}
              onPointerEnter={() => onPreviewDrawing?.(group.key, true)}
              onPointerLeave={() => onPreviewDrawing?.(group.key, false)}
              onFocus={() => onPreviewDrawing?.(group.key, true)}
              onBlur={() => onPreviewDrawing?.(group.key, false)}
              // The menu stays open, so several rows can be turned in a row.
              onSelect={(event) => {
                // Apply to sheets leaves the menu, for its dialog.
                if (applying.current) {
                  applying.current = false
                  return onApplyDrawing?.(group.key)
                }
                event.preventDefault()
                onDrawingOff?.(group.key, !group.off)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Delete' && event.key !== 'Backspace') return
                event.preventDefault()
                onRemoveDrawing?.(group.key)
              }}
            >
              <VisibilityToggle
                state={group.off ? 'shown' : 'hidden'}
                name={group.label}
                onToggle={() => onDrawingOff?.(group.key, !group.off)}
              />
              <span className={cn('min-w-0 flex-1 truncate', group.off && 'text-muted-foreground')}>
                {group.label}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{group.page}</span>
              {group.applies && (
                <IconButton
                  size="icon-xs"
                  variant="ghost"
                  label={`Apply ${group.label} to sheets`}
                  onClick={() => {
                    applying.current = true
                  }}
                >
                  <CopyPlus />
                </IconButton>
              )}
              <IconButton
                size="icon-xs"
                variant="ghost"
                label={`Remove ${group.label}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onRemoveDrawing?.(group.key)
                }}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <X />
              </IconButton>
            </DropdownMenuItem>
          ))}
        </>
      )}
      {(rows.length > 0 || markups) && (
        <>
          <DropdownMenuSeparator />
          <div className="flex items-center gap-2 py-0.5 pr-1 pl-2">
            <span className={SECTION_LABEL} data-hidden-section="conditions">
              Conditions
            </span>
            {rows.length > 0 && (
              <VisibilityToggle
                state={allEye}
                name="every condition"
                tooltip={nextVisibilityText(allEye, 'every condition')}
                data={{ 'data-hidden-conditions-eye': true }}
                onToggle={(event) => onConditionsEye(ids, nextVisibility(allEye, event.altKey))}
              />
            )}
          </div>
          {rows.map((row) => (
            <DropdownMenuItem
              key={row.conditionId}
              className="gap-2 py-0.5 pl-1 text-sm"
              data-hidden-condition={row.conditionId}
              data-hidden-mode={row.eye}
              // The menu stays open, so the eye can go on round.
              onSelect={(event) => {
                event.preventDefault()
                onConditionsEye([row.conditionId], nextVisibility(row.eye))
              }}
            >
              <VisibilityToggle
                state={row.eye}
                name={row.name}
                tooltip={nextVisibilityText(row.eye, row.name)}
                onToggle={(event) =>
                  onConditionsEye([row.conditionId], nextVisibility(row.eye, event.altKey))
                }
              />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
            </DropdownMenuItem>
          ))}
          {markups && (
            <DropdownMenuLabel
              className="text-sm font-normal text-muted-foreground"
              data-hidden-markups={markupEntries}
            >
              {markups}
            </DropdownMenuLabel>
          )}
        </>
      )}
    </>
  )
}

/**
 * The bottom bar's Hide/Isolate button and its menu (the builder's `HideIsolateControl`,
 * `src/ui/hide-isolate-control.tsx`): "Hide/Isolate · 12 hidden" in the accent while the tab hides
 * something; the commands; the groups of sheet lines with a two-state eye and ✕; the conditions
 * with a three-state eye, and one over them all; "n hidden markups".
 */
export function PdfHideIsolateControl({ count, ...menu }: PdfHideIsolateControlProps) {
  const { empty, onPreviewDrawing } = menu
  return (
    <HideIsolateButton
      count={count}
      active={!empty}
      tooltip="Hide, dim and isolate in this tab (not saved)"
      testId="status-hide-isolate"
      onOpenChange={(open) => open || onPreviewDrawing?.(null, false)}
    >
      <PdfHideIsolateMenuItems {...menu} />
    </HideIsolateButton>
  )
}
