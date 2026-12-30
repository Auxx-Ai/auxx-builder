/**
 * The color popover shared by the PDF app and the builder. From top to bottom: the palette dropdown
 * (Default, Recent, Theme where the field takes theme tokens, then document and personal palettes
 * from `ColorPaletteSource`), the swatch grid of the chosen palette, the Recent row, the edit row
 * (preview, hex field applied on Enter or blur, and the pipette button where the caller passes
 * `onPipette`), the opacity slider where the caller passes `opacity`, and None where the field
 * allows it.
 *
 * With an `opacity` the hex field also takes `#rrggbbaa`: the digits split into the color and that
 * opacity, and it shows the eight digits under 100 %. Saved colors stay `#rrggbb`: palettes, Recent
 * and the wheel pick the color alone and keep the opacity. Both changing is one edit through
 * `onCommitWithColor`; a caller without it gets `onPick` then `onCommit` in one tick, so each of
 * those must write over the other's result.
 *
 * The caller draws the trigger's content. Swatches are named "<label>: <name>" (Recent row:
 * "<label>: <name> (recent)"); the grid is a `role="grid"` with arrow-key movement and Enter picks.
 * With Mixed showing no swatch is checked and a pick applies to every selected item.
 *
 * Palettes: document palettes come from `DocumentPaletteContext` and personal ones from the
 * personal store (or the whole source from `palettes`). **+** adds the current color to the palette
 * shown (or asks which, while Default, Recent or Theme is shown); the actions menu beside the
 * dropdown renames, deletes and copies the palette shown; right-click on a saved palette's swatch
 * renames, removes or moves it; "New palette..." asks for a name and Global or This document. A
 * palette holds a color once: **+** and Shift-click on a color it has are refused with a message
 * (`PALETTE_MESSAGES.duplicateColor`), and the swatch it already has is focused. The pipette (PDF
 * only) is the caller's: `onPipette` gets a `ColorPipetteSession` whose `commit` is a pick (Recent,
 * `onPick`) and whose `collect` (Shift-click) adds to the saved palette shown through the palette
 * source's `add-color`, or to Recent while a built-in palette is shown.
 */
import './color-popover.css'
import { Check, Pipette, Plus } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { PALETTE_MESSAGES } from '../../config/color-palette'
import { Button } from '../components/button'
import { IconButton } from '../components/icon-button'
import { Input } from '../components/input'
import { Popover, PopoverContent, PopoverTrigger } from '../components/popover'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '../components/select'
import { cn } from '../lib/utils'
import { hexWithAlpha, MIXED_SWATCH, parseHexAlpha, parseHexColor, readableTick } from './color'
import { colorDisplayName, type ThemeSwatch } from './color-names'
import { ColorWheel } from './color-wheel'
import { DEFAULT_GRID_COLUMNS, defaultGridRows } from './default-grid'
import {
  AddToPaletteForm,
  NewPaletteForm,
  PaletteActionsMenu,
  type PalettePanel,
  RenameForm,
  SwatchContextMenu,
} from './palette-controls'
import {
  type ColorPaletteSource,
  PALETTE_PLACE_LABELS,
  type PalettePlace,
  useColorPaletteSource,
} from './palette-source'
import { PercentSlider } from './percent-slider'
import { type PersonalColorStore, personalColorStore, usePersonalColors } from './personal-store'

/** The opacity the popover edits: the opacity of this color, not an alpha saved on it. */
export interface ColorPopoverOpacity {
  /** 0 to 100; undefined while Mixed. */
  percent: number | undefined
  mixed: boolean
  /** The lowest percentage; default 0 (a tool draws nothing invisible: 1). */
  min?: number
  /** Writes one edit; returns the refusal, if any. */
  onCommit: (percent: number) => string | null
  /** Writes a typed `#rrggbbaa`'s new color and new opacity as one edit, one undo step. */
  onCommitWithColor?: (color: string, percent: number) => string | null
}

/**
 * What the pipette gets when its button is pressed; the popover has closed by then.
 */
export interface ColorPipetteSession {
  /** A sampled color picked: recorded in Recent and passed to `onPick` (unless unchanged). */
  commit(color: string): void
  /**
   * Shift-click: adds the color to the palette the popover showed, without applying it. A saved
   * palette (document or personal) takes it through the palette source's `add-color` (a refusal
   * goes to `onError`); Recent and the fixed Default and Theme, or read-only palettes, record it
   * in Recent.
   */
  collect(color: string): void
  /** Opens the popover again. */
  reopen(): void
  /** The popover's trigger (where the field sits). */
  trigger: HTMLElement | null
}

export interface ColorPopoverProps {
  /** The field's name: the trigger's accessible name and the swatches' prefix. */
  label: string
  /** The saved value (`#rrggbb`, a theme token, or null for None); undefined while Mixed or unset. */
  value: string | null | undefined
  mixed?: boolean
  disabled?: boolean
  /** Offers None (saved as null). */
  allowNone?: boolean
  /** The None choice's name where null means something else ("Follow line"); default "None". */
  noneLabel?: string
  /** None stands first in the popover, above the palettes (a label's Follow line). */
  noneFirst?: boolean
  /** The builder's theme colors, offered as the Theme palette and saved as their tokens (C12). */
  theme?: readonly ThemeSwatch[]
  /** Saved palettes; defaults to the nearest `DocumentPaletteContext` and the personal store. */
  palettes?: ColorPaletteSource
  /** Shows the opacity slider (PDF markups). */
  opacity?: ColorPopoverOpacity
  /** Shows the pipette button (PDF only); called after the popover closes. */
  onPipette?: (session: ColorPipetteSession) => void
  /** Sets the trigger's `title` to the label (the PDF's compact dots). */
  triggerTitle?: boolean
  triggerClassName: string
  /** The trigger's content. */
  children: ReactNode
  /** A pick: a hex, a theme token or null (None). Not called when the value would not change. */
  onPick: (color: string | null) => void
  /** Called while the opacity refuses an edit, or with null after one succeeds. */
  onError?: (message: string | null) => void
  /** The per-user store (tests pass their own). */
  store?: PersonalColorStore
}

interface Swatch {
  /** What a pick saves: a hex or a theme token. */
  value: string
  /** What is drawn. */
  preview: string
  name: string
}

const toRows = (swatches: readonly Swatch[]): Swatch[][] => {
  const rows: Swatch[][] = []
  for (let i = 0; i < swatches.length; i += DEFAULT_GRID_COLUMNS)
    rows.push(swatches.slice(i, i + DEFAULT_GRID_COLUMNS))
  return rows
}

const hexSwatch = (color: string, name?: string): Swatch => ({
  value: color,
  preview: color,
  name: name ?? color,
})

const DEFAULT_ROWS = defaultGridRows().map((row) => row.map((c) => hexSwatch(c.color, c.name)))

/** Built-in palette ids of the dropdown; saved palettes use their own ids. */
export const BUILT_IN_PALETTES = { default: 'default', recent: 'recent', theme: 'theme' } as const

/** The dropdown's "New palette…" entry (not a palette). */
const NEW_PALETTE = '__new-palette__'

const newPaletteId = (): string => globalThis.crypto.randomUUID()

export function ColorPopover({
  label,
  value,
  mixed = false,
  disabled,
  allowNone,
  noneLabel = 'None',
  noneFirst = false,
  theme,
  palettes,
  opacity,
  onPipette,
  triggerTitle,
  triggerClassName,
  children,
  onPick,
  onError,
  store = personalColorStore(),
}: ColorPopoverProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const contextSource = useColorPaletteSource(store)
  const source = palettes ?? contextSource
  const [panel, setPanel] = useState<PalettePanel | null>(null)
  const content = useRef<HTMLDivElement | null>(null)
  /** The opener's window (a popped-out tile's): the popover opens there. */
  const tile = useTileWindow()
  const [paletteError, setPaletteError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) {
      setPanel(null)
      setPaletteError(null)
    }
  }, [open])
  const personal = usePersonalColors(store)
  const shownValue = mixed ? undefined : value
  const themeEntry = theme?.find((swatch) => swatch.token === shownValue)
  /** The current color as hex (a token shows its color in the current theme). */
  const currentHex = themeEntry ? themeEntry.preview : (shownValue ?? undefined)
  /** What the hex field shows: with an opacity under 100 %, its eight digits. */
  const hexText =
    opacity &&
    currentHex &&
    !opacity.mixed &&
    opacity.percent !== undefined &&
    opacity.percent < 100
      ? hexWithAlpha(currentHex, opacity.percent)
      : (currentHex ?? '')
  const [draft, setDraft] = useState(hexText)
  useEffect(() => {
    if (open) setDraft(hexText)
  }, [open, hexText])
  /** Typed `#rrggbbaa`, where the popover has an opacity for its alpha. */
  const draftAlpha = opacity ? parseHexAlpha(draft) : undefined
  const draftColor = parseHexColor(draft) ?? draftAlpha?.color

  const nameOf = (color: string) => colorDisplayName(color, source, theme)
  const available = [
    BUILT_IN_PALETTES.default,
    BUILT_IN_PALETTES.recent,
    ...(theme?.length ? [BUILT_IN_PALETTES.theme] : []),
    ...source.documentPalettes.map((palette) => palette.id),
    ...source.personalPalettes.map((palette) => palette.id),
  ]
  const remembered = personal.lastPalette
  const paletteId =
    remembered && available.includes(remembered)
      ? remembered
      : theme?.length
        ? BUILT_IN_PALETTES.theme
        : BUILT_IN_PALETTES.default

  const paletteRows = (): Swatch[][] => {
    if (paletteId === BUILT_IN_PALETTES.default) return DEFAULT_ROWS
    if (paletteId === BUILT_IN_PALETTES.recent)
      return toRows(personal.recent.map((color) => hexSwatch(color, nameOf(color))))
    if (paletteId === BUILT_IN_PALETTES.theme)
      return toRows(
        (theme ?? []).map((swatch) => ({
          value: swatch.token,
          preview: swatch.preview,
          name: swatch.name,
        })),
      )
    const saved = [...source.documentPalettes, ...source.personalPalettes].find(
      (palette) => palette.id === paletteId,
    )
    return toRows(
      (saved?.colors ?? []).map((entry) =>
        hexSwatch(entry.color, entry.name ?? nameOf(entry.color)),
      ),
    )
  }
  const rows = paletteRows()

  // Saved palettes and where each lives.
  const savedPalettes = [
    ...source.documentPalettes.map((palette) => ({ ...palette, place: 'document' as const })),
    ...source.personalPalettes.map((palette) => ({ ...palette, place: 'personal' as const })),
  ]
  const shownSaved = savedPalettes.find((palette) => palette.id === paletteId)
  const editable = !!source.run
  const shownPlace: PalettePlace | null = editable && shownSaved ? shownSaved.place : null
  /** The color **+** and New palette… start with: the typed or current color as hex. */
  const addHex = draftColor ?? (currentHex ? parseHexColor(currentHex) : undefined)
  const runPalette = (
    place: PalettePlace,
    command: Parameters<NonNullable<ColorPaletteSource['run']>>[1],
  ) => {
    const refusal = source.run
      ? source.run(place, command)
      : 'These palettes cannot be changed here.'
    setPaletteError(refusal)
    return !refusal
  }
  /** Focuses the swatch of `color` in the grid shown (the one a refused duplicate points at). */
  const focusSwatch = (color: string) => {
    const index = rows.flat().findIndex((swatch) => swatch.value === color)
    if (index >= 0)
      content.current
        ?.querySelector<HTMLElement>(
          `[role="grid"][aria-label="${CSS.escape(`${label} swatches`)}"] [data-swatch-index="${index}"]`,
        )
        ?.focus({ preventScroll: true })
  }
  const addTo = (paletteId: string) => {
    const target = savedPalettes.find((palette) => palette.id === paletteId)
    if (!target || !addHex) return
    if (target.colors.some((entry) => entry.color === addHex)) {
      // Not added twice: the message, and the swatch it has when that palette is shown.
      setPaletteError(PALETTE_MESSAGES.duplicateColor)
      if (target.id === shownSaved?.id) {
        setPanel(null)
        tile.window.requestAnimationFrame(() => focusSwatch(addHex))
      }
      return
    }
    if (runPalette(target.place, { kind: 'add-color', paletteId, color: addHex })) {
      store.setLastTarget(paletteId)
      setPanel(null)
    }
  }
  const onAdd = () => {
    if (!addHex) return
    if (shownSaved) addTo(shownSaved.id)
    else setPanel({ kind: savedPalettes.length ? 'add-to' : 'new' })
  }
  const createPalette = (name: string, place: PalettePlace) => {
    const id = newPaletteId()
    const colors = addHex ? [{ color: addHex }] : []
    if (runPalette(place, { kind: 'create', id, name, colors })) {
      store.setLastPalette(id)
      store.setLastTarget(id)
      setPanel(null)
    }
  }
  const copyShown = (to: PalettePlace) => {
    if (!shownSaved) return
    const id = newPaletteId()
    const colors = shownSaved.colors.map((entry) => ({ ...entry }))
    if (runPalette(to, { kind: 'create', id, name: shownSaved.name, colors }))
      store.setLastPalette(id)
  }

  const pick = (color: string | null) => {
    setOpen(false)
    if (color !== null) store.addRecent(color)
    if (!mixed && color === value) return
    onPick(color)
  }
  const pipetteSession = (): ColorPipetteSession => ({
    commit: (color) => pick(color),
    collect(color) {
      const hex = parseHexColor(color)
      if (shownPlace && shownSaved && source.run && hex) {
        const refusal = source.run(shownPlace, {
          kind: 'add-color',
          paletteId: shownSaved.id,
          color: hex,
        })
        if (refusal) onError?.(refusal)
      } else store.addRecent(color)
    },
    reopen: () => setOpen(true),
    trigger: trigger.current,
  })
  /** One edit with a typed or wheel color (the popover stays open). */
  const applyColor = (hex: string) => {
    store.addRecent(hex)
    if (mixed || hex !== value) onPick(hex)
  }
  /** One edit of the opacity (the slider, or a typed `#rrggbbaa`'s alpha). */
  const commitOpacity = (percent: number) => {
    const message = opacity ? opacity.onCommit(Math.max(percent, opacity.min ?? 0)) : null
    onError?.(message)
    return message
  }
  const applyDraft = () => {
    // Only an edited field applies, so blurring after picking a theme token never turns it into hex.
    if (!draftColor) setDraft(hexText)
    else if (draft !== hexText) {
      const percent =
        draftAlpha && (opacity?.mixed || draftAlpha.percent !== opacity?.percent)
          ? draftAlpha.percent
          : undefined
      if (percent !== undefined && opacity?.onCommitWithColor && (mixed || draftColor !== value)) {
        store.addRecent(draftColor)
        const message = opacity.onCommitWithColor(draftColor, Math.max(percent, opacity.min ?? 0))
        onError?.(message)
      } else {
        applyColor(draftColor)
        if (percent !== undefined) commitOpacity(percent)
      }
      // Six digits typed over eight: the opacity stayed, so the field shows it again.
      setDraft(hexText)
    }
  }
  const wheelOpen = panel?.kind === 'wheel'

  const recentRow =
    paletteId !== BUILT_IN_PALETTES.recent && personal.recent.length > 0
      ? personal.recent.map((color) => hexSwatch(color, nameOf(color)))
      : null
  const noneButton = (
    <Button
      size="sm"
      variant="ghost"
      className="w-full justify-start"
      aria-pressed={!mixed && value === null}
      disabled={disabled}
      onClick={() => pick(null)}
    >
      {noneLabel}
    </Button>
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          variant="transparent"
          size="sm"
          aria-label={label}
          title={triggerTitle ? label : undefined}
          disabled={disabled}
          data-mixed={mixed || undefined}
          className={triggerClassName}
        >
          {children}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[17.5rem] p-3"
        aria-label={label}
        data-color-popover=""
        // While a rich text is being edited the pick hands the focus back to the editor; the
        // trigger must not take it again as the popover closes.
        onCloseAutoFocus={(event) => {
          if (tile.document.activeElement?.closest('[data-rich-text-field]')) event.preventDefault()
        }}
      >
        <div className="space-y-3" ref={content}>
          {allowNone && noneFirst && noneButton}
          <div className="flex items-center gap-1">
            <Select
              value={paletteId}
              onValueChange={(next) => {
                setPaletteError(null)
                if (next === NEW_PALETTE) setPanel({ kind: 'new' })
                else {
                  setPanel(null)
                  store.setLastPalette(next)
                }
              }}
            >
              <SelectTrigger size="xs" className="min-w-0 flex-1" aria-label={`${label}: palette`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={BUILT_IN_PALETTES.default}>Default</SelectItem>
                <SelectItem value={BUILT_IN_PALETTES.recent}>Recent</SelectItem>
                {!!theme?.length && <SelectItem value={BUILT_IN_PALETTES.theme}>Theme</SelectItem>}
                {source.documentPalettes.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>{PALETTE_PLACE_LABELS.document}</SelectLabel>
                    {source.documentPalettes.map((palette) => (
                      <SelectItem key={palette.id} value={palette.id}>
                        {palette.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {source.personalPalettes.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>{PALETTE_PLACE_LABELS.personal}</SelectLabel>
                    {source.personalPalettes.map((palette) => (
                      <SelectItem key={palette.id} value={palette.id}>
                        {palette.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {editable && (
                  <>
                    <SelectSeparator />
                    <SelectItem value={NEW_PALETTE}>New palette…</SelectItem>
                  </>
                )}
              </SelectContent>
            </Select>
            {editable && (
              <PaletteActionsMenu
                label={label}
                place={shownPlace}
                documentEditable={!!source.documentEditable}
                disabled={disabled}
                onRename={() => setPanel({ kind: 'rename-palette' })}
                onDelete={() =>
                  shownSaved &&
                  shownPlace &&
                  runPalette(shownPlace, { kind: 'delete', paletteId: shownSaved.id })
                }
                onCopy={copyShown}
              />
            )}
          </div>
          {paletteError && (
            <p role="alert" className="text-xs text-destructive">
              {paletteError}
            </p>
          )}
          {wheelOpen ? (
            <ColorWheel
              label={label}
              value={draftColor ?? (currentHex ? parseHexColor(currentHex) : undefined)}
              disabled={disabled}
              onPreview={setDraft}
              onCommit={applyColor}
            />
          ) : panel?.kind === 'new' ? (
            <NewPaletteForm
              label={label}
              documentEditable={!!source.documentEditable}
              onCreate={createPalette}
              onCancel={() => setPanel(null)}
            />
          ) : panel?.kind === 'add-to' ? (
            <AddToPaletteForm
              label={label}
              palettes={savedPalettes}
              initial={personal.lastTarget}
              onAdd={addTo}
              onNew={() => setPanel({ kind: 'new' })}
              onCancel={() => setPanel(null)}
            />
          ) : panel?.kind === 'rename-palette' && shownSaved && shownPlace ? (
            <RenameForm
              label={label}
              fieldLabel="palette name"
              initial={shownSaved.name}
              onSave={(name) =>
                runPalette(shownPlace, { kind: 'rename', paletteId: shownSaved.id, name }) &&
                setPanel(null)
              }
              onCancel={() => setPanel(null)}
            />
          ) : panel?.kind === 'rename-color' && shownSaved && shownPlace ? (
            <RenameForm
              label={label}
              fieldLabel="color name"
              initial={shownSaved.colors[panel.index]?.name ?? ''}
              allowBlank
              onSave={(name) =>
                runPalette(shownPlace, {
                  kind: 'rename-color',
                  paletteId: shownSaved.id,
                  index: panel.index,
                  name,
                }) && setPanel(null)
              }
              onCancel={() => setPanel(null)}
            />
          ) : rows.length ? (
            <SwatchContextMenu
              enabled={!!shownPlace && !disabled}
              count={shownSaved?.colors.length ?? 0}
              onRename={(index) => setPanel({ kind: 'rename-color', index })}
              onRemove={(index) =>
                shownSaved &&
                shownPlace &&
                runPalette(shownPlace, { kind: 'remove-color', paletteId: shownSaved.id, index })
              }
              onMove={(index, by) =>
                shownSaved &&
                shownPlace &&
                runPalette(shownPlace, {
                  kind: 'move-color',
                  paletteId: shownSaved.id,
                  index,
                  by,
                })
              }
            >
              <SwatchGrid
                label={label}
                name={`${label} swatches`}
                rows={rows}
                selected={shownValue ?? undefined}
                disabled={disabled}
                onPick={pick}
              />
            </SwatchContextMenu>
          ) : (
            <p className="muted text-xs">No colors yet.</p>
          )}
          {recentRow && (
            <SwatchGrid
              label={label}
              name={`${label} recent colors`}
              suffix=" (recent)"
              rows={[recentRow]}
              selected={shownValue ?? undefined}
              disabled={disabled}
              onPick={pick}
            />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={`${label}: color wheel`}
              aria-expanded={wheelOpen}
              title={wheelOpen ? 'Hide the color wheel' : 'Pick any color on a color wheel'}
              disabled={disabled}
              onClick={() => {
                setPaletteError(null)
                setPanel(wheelOpen ? null : { kind: 'wheel' })
              }}
              className={cn(
                'size-7 shrink-0 rounded-md border border-primary-300 focus:outline-hidden focus-visible:border-info disabled:opacity-50',
                wheelOpen && 'ring-2 ring-info ring-offset-1',
              )}
              style={{
                background: draftColor ?? currentHex ?? (mixed ? MIXED_SWATCH : 'transparent'),
              }}
            />
            <Input
              aria-label={`${label}: hex`}
              className="h-7 min-w-0 flex-1"
              maxLength={opacity ? 9 : 7}
              spellCheck={false}
              placeholder={mixed ? 'Mixed' : '#rrggbb'}
              value={draft}
              disabled={disabled}
              aria-invalid={draft !== '' && !draftColor}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={applyDraft}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                applyDraft()
                if (draftColor) setOpen(false)
              }}
            />
            {editable && (
              <IconButton
                label={`${label}: add to palette`}
                disabled={disabled || !addHex}
                onClick={onAdd}
              >
                <Plus />
              </IconButton>
            )}
            {onPipette && (
              <IconButton
                label={`${label}: pick from page`}
                disabled={disabled}
                onClick={() => {
                  setOpen(false)
                  onPipette(pipetteSession())
                }}
              >
                <Pipette />
              </IconButton>
            )}
          </div>
          {opacity && (
            <div className="space-y-1">
              <span className="muted block text-xs">Opacity</span>
              <PercentSlider
                label="Opacity"
                value={opacity.percent}
                mixed={opacity.mixed}
                disabled={disabled}
                {...(opacity.min !== undefined ? { min: opacity.min } : {})}
                onCommit={commitOpacity}
              />
            </div>
          )}
          {allowNone && !noneFirst && noneButton}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * A grid of swatches: `role="grid"` with one tab stop (the checked swatch or the first), arrow keys
 * move between swatches, Enter or Space picks.
 */
function SwatchGrid({
  label,
  name,
  suffix = '',
  rows,
  selected,
  disabled,
  onPick,
}: {
  label: string
  name: string
  suffix?: string
  rows: readonly Swatch[][]
  selected: string | undefined
  disabled?: boolean
  onPick: (value: string) => void
}) {
  const flat = rows.flat()
  const selectedIndex = flat.findIndex((swatch) => swatch.value === selected)
  const [focusIndex, setFocusIndex] = useState<number | null>(null)
  const tabStop = focusIndex ?? (selectedIndex >= 0 ? selectedIndex : 0)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const index = Number(target.dataset.swatchIndex)
    if (Number.isNaN(index)) return
    const row = Math.floor(index / DEFAULT_GRID_COLUMNS)
    const column = index % DEFAULT_GRID_COLUMNS
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [row, column - 1],
      ArrowRight: [row, column + 1],
      ArrowUp: [row - 1, column],
      ArrowDown: [row + 1, column],
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    const [nextRow, nextColumn] = move
    if (nextRow < 0 || nextRow >= rows.length || nextColumn < 0) return
    if (nextColumn >= rows[nextRow].length) return
    const next = nextRow * DEFAULT_GRID_COLUMNS + nextColumn
    setFocusIndex(next)
    event.currentTarget
      .querySelector<HTMLElement>(`[data-swatch-index="${next}"]`)
      ?.focus({ preventScroll: true })
  }
  return (
    <div role="grid" aria-label={name} className="space-y-1" onKeyDown={onKeyDown}>
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} role="row" className="flex gap-1">
          {row.map((swatch, columnIndex) => {
            const index = rowIndex * DEFAULT_GRID_COLUMNS + columnIndex
            const checked = swatch.value === selected
            return (
              <div key={`${swatch.value}-${index}`} role="gridcell">
                <button
                  type="button"
                  data-swatch-index={index}
                  tabIndex={index === tabStop ? 0 : -1}
                  aria-label={`${label}: ${swatch.name}${suffix}`}
                  aria-pressed={checked}
                  title={swatch.name}
                  disabled={disabled}
                  onFocus={() => setFocusIndex(index)}
                  onClick={() => onPick(swatch.value)}
                  className={cn(
                    'flex size-[1.375rem] items-center justify-center rounded-sm border border-primary-300 focus:outline-hidden focus-visible:border-info disabled:opacity-50',
                    checked && 'ring-2 ring-info ring-offset-1',
                  )}
                  style={{ background: swatch.preview }}
                >
                  {checked && (
                    <Check className="size-3.5" style={{ color: readableTick(swatch.preview) }} />
                  )}
                </button>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
