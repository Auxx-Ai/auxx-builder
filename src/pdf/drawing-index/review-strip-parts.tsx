/**
 * The parts the reviews over the pages share: Detect slab regions' (`./region-review-strip.tsx`)
 * and Detect rooms and walls' (`./room-review-panel.tsx`). The frame under the action bar, a
 * group's swatch and condition select, and a proposal row's Accept and Reject buttons.
 */
import { Check, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../../ui/components/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'

/** The strip: under the action bar, over the pages, its body scrolling. */
export function ReviewStripFrame({
  label,
  children,
  ...data
}: {
  /** Its accessible name ("Slab regions"). */
  label: string
  children: ReactNode
} & Record<`data-${string}`, string>) {
  return (
    <div
      role="region"
      aria-label={label}
      {...data}
      className="absolute inset-x-0 top-[var(--editor-action-bar-height,0px)] z-[var(--z-control-status)] flex max-h-72 flex-col border-b bg-background text-xs"
    >
      {children}
    </div>
  )
}

/** A group's colour. */
export function ReviewSwatch({ tint }: { tint: string }) {
  return (
    <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: tint }} />
  )
}

/** The value of "New: <name>" in a group's condition select. */
export const REVIEW_NEW_CONDITION = '__new'

/** A group's condition: an existing condition, or "New: <name>" when it maps to none yet. */
export function ReviewConditionSelect({
  label,
  value,
  newName,
  options,
  onChange,
}: {
  /** The select's accessible name ("Condition of 150 mm slab"). */
  label: string
  /** The condition's id, or `REVIEW_NEW_CONDITION`. */
  value: string
  /** The new condition's name; absent: no New entry. */
  newName: string | null
  options: readonly { id: string; label: string }[]
  onChange(value: string): void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className="w-52 min-w-0 shrink">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {newName !== null && <SelectItem value={REVIEW_NEW_CONDITION}>New: {newName}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A proposal's Accept and Reject, with `children` between them (Adjust, Next candidate). */
export function ReviewRowActions({
  text,
  onAccept,
  onReject,
  children,
}: {
  /** The proposal's words, for the buttons' names. */
  text: string
  onAccept(): void
  onReject(): void
  children?: ReactNode
}) {
  return (
    <>
      <Button size="icon-sm" variant="ghost" aria-label={`Accept ${text}`} onClick={onAccept}>
        <Check className="size-3.5" />
      </Button>
      {children}
      <Button size="icon-sm" variant="ghost" aria-label={`Reject ${text}`} onClick={onReject}>
        <X className="size-3.5" />
      </Button>
    </>
  )
}
