/**
 * Inline palette management of the color popover: the palette actions menu beside the dropdown
 * (Rename, Delete, Copy to Global / This document), the right-click menu of a saved palette's
 * swatches (Rename color, Remove, Move left/right) and the small forms shown in place of the grid
 * (New palette…, Add to palette, Rename). No dialog: every form lives inside the popover.
 */
import { Ellipsis } from 'lucide-react'
import { type ChangeEvent, type KeyboardEvent, type ReactNode, useState } from 'react'
import { COLOR_PICKER } from '../../config/color-picker-policy'
import { Button } from '../components/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../components/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { IconButton } from '../components/icon-button'
import { Input } from '../components/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '../components/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/select'
import { PALETTE_PLACE_LABELS, type PalettePlace, type PopoverPalette } from './palette-source'

/** The form shown in place of the grid, if any. */
export type PalettePanel =
  | { kind: 'new' }
  | { kind: 'add-to' }
  | { kind: 'rename-palette' }
  | { kind: 'rename-color'; index: number }
  /** The color wheel (the edit row's preview button). */
  | { kind: 'wheel' }

/** The actions menu of the saved palette shown; disabled for Default, Recent and Theme. */
export function PaletteActionsMenu({
  label,
  place,
  documentEditable,
  disabled,
  onRename,
  onDelete,
  onCopy,
}: {
  label: string
  /** Where the palette shown lives; null for a built-in palette. */
  place: PalettePlace | null
  documentEditable: boolean
  disabled?: boolean
  onRename: () => void
  onDelete: () => void
  onCopy: (to: PalettePlace) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled || !place}>
        <IconButton label={`${label}: palette actions`} disabled={disabled || !place}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onRename}>Rename palette…</DropdownMenuItem>
        <DropdownMenuItem onSelect={onDelete}>Delete palette</DropdownMenuItem>
        {place === 'document' ? (
          <DropdownMenuItem onSelect={() => onCopy('personal')}>
            Copy to {PALETTE_PLACE_LABELS.personal}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem disabled={!documentEditable} onSelect={() => onCopy('document')}>
            Copy to {PALETTE_PLACE_LABELS.document}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Right-click on a swatch of a saved palette: Rename color, Remove, Move left and right. */
export function SwatchContextMenu({
  enabled,
  count,
  children,
  onRename,
  onRemove,
  onMove,
}: {
  enabled: boolean
  count: number
  children: ReactNode
  onRename: (index: number) => void
  onRemove: (index: number) => void
  onMove: (index: number, by: -1 | 1) => void
}) {
  const [index, setIndex] = useState<number | null>(null)
  if (!enabled) return children
  const at = index ?? -1
  return (
    <ContextMenu onOpenChange={(open) => !open && setIndex(null)}>
      <ContextMenuTrigger asChild>
        <div
          onContextMenu={(event) => {
            const swatch = (event.target as HTMLElement).closest<HTMLElement>('[data-swatch-index]')
            const found = Number(swatch?.dataset.swatchIndex)
            // Only a swatch opens the menu.
            if (Number.isNaN(found) || !swatch) event.preventDefault()
            setIndex(Number.isNaN(found) ? null : found)
          }}
        >
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem disabled={at < 0} onSelect={() => onRename(at)}>
          Rename color…
        </ContextMenuItem>
        <ContextMenuItem disabled={at < 0} onSelect={() => onRemove(at)}>
          Remove
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={at <= 0} onSelect={() => onMove(at, -1)}>
          Move left
        </ContextMenuItem>
        <ContextMenuItem disabled={at < 0 || at >= count - 1} onSelect={() => onMove(at, 1)}>
          Move right
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** One text field with Save and Cancel (rename a palette or a color, name a new palette). */
function NameForm({
  label,
  fieldLabel,
  initial,
  submitLabel,
  allowBlank,
  addon,
  onSubmit,
  onCancel,
}: {
  label: string
  fieldLabel: string
  initial: string
  submitLabel: string
  allowBlank?: boolean
  /** Drawn inside the field's InputGroup after the text (the New palette place select). */
  addon?: ReactNode
  onSubmit: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial)
  const blank = !name.trim()
  const fieldProps = {
    'aria-label': `${label}: ${fieldLabel}`,
    placeholder: fieldLabel,
    maxLength: COLOR_PICKER.maxNameLength,
    value: name,
    autoFocus: true,
    onChange: (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Escape') return
      // Esc closes the form, not the popover.
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    },
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!blank || allowBlank) onSubmit(name)
      }}
    >
      {addon ? (
        <InputGroup className="h-7">
          <InputGroupInput className="px-2" {...fieldProps} />
          <InputGroupAddon>{addon}</InputGroupAddon>
        </InputGroup>
      ) : (
        <Input className="h-7" {...fieldProps} />
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={blank && !allowBlank}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

/**
 * New palette…: the name and, in the same InputGroup, where it is saved: Global (the user's, in
 * every document of this browser; the default) or This document (offered with an open document).
 */
export function NewPaletteForm({
  label,
  documentEditable,
  onCreate,
  onCancel,
}: {
  label: string
  documentEditable: boolean
  onCreate: (name: string, place: PalettePlace) => void
  onCancel: () => void
}) {
  const [place, setPlace] = useState<PalettePlace>('personal')
  return (
    <NameForm
      label={label}
      fieldLabel="palette name"
      initial=""
      submitLabel="Create"
      onSubmit={(name) => onCreate(name, place)}
      onCancel={onCancel}
      addon={
        <Select value={place} onValueChange={(next) => setPlace(next as PalettePlace)}>
          <SelectTrigger
            size="xs"
            variant="transparent"
            className="w-auto gap-1 border-l border-primary-200 rounded-none dark:border-[#2c313a]"
            aria-label={`${label}: palette place`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="personal">{PALETTE_PLACE_LABELS.personal}</SelectItem>
            <SelectItem value="document" disabled={!documentEditable}>
              {PALETTE_PLACE_LABELS.document}
            </SelectItem>
          </SelectContent>
        </Select>
      }
    />
  )
}

export function RenameForm({
  label,
  fieldLabel,
  initial,
  allowBlank,
  onSave,
  onCancel,
}: {
  label: string
  fieldLabel: string
  initial: string
  allowBlank?: boolean
  onSave: (name: string) => void
  onCancel: () => void
}) {
  return (
    <NameForm
      label={label}
      fieldLabel={fieldLabel}
      initial={initial}
      submitLabel="Save"
      allowBlank={allowBlank}
      onSubmit={onSave}
      onCancel={onCancel}
    />
  )
}

/** **+** while Default, Recent or Theme is shown: which saved palette takes the color. */
export function AddToPaletteForm({
  label,
  palettes,
  initial,
  onAdd,
  onNew,
  onCancel,
}: {
  label: string
  palettes: readonly (PopoverPalette & { place: PalettePlace })[]
  initial: string | undefined
  onAdd: (paletteId: string) => void
  onNew: () => void
  onCancel: () => void
}) {
  const [target, setTarget] = useState(
    initial && palettes.some((palette) => palette.id === initial) ? initial : palettes[0]?.id,
  )
  return (
    <div className="space-y-2">
      <Select value={target} onValueChange={setTarget}>
        <SelectTrigger size="xs" aria-label={`${label}: add to`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {palettes.map((palette) => (
            <SelectItem key={palette.id} value={palette.id}>
              {palette.name} ({PALETTE_PLACE_LABELS[palette.place]})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onNew}>
          New palette…
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={!target} onClick={() => target && onAdd(target)}>
          Add
        </Button>
      </div>
    </div>
  )
}
