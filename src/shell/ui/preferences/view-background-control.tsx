/**
 * The View background row (`general.viewBackground`, `src/config/view-background.ts`): for each app
 * theme a row of preset tiles and a Custom tile; with Custom chosen, Gradient or Solid and the
 * colours, through the shared colour popover.
 */
import {
  DEFAULT_VIEW_BACKGROUND,
  VIEW_BACKGROUND_PRESETS,
  type ViewBackgroundFill,
  type ViewBackgroundPreference,
  viewBackgroundPreset,
} from '../../../config/view-background'
import { ColorPopover } from '../../../ui/color-popover/color-popover'
import { PressedButtons } from '../../../ui/components/pressed-buttons'
import { cn } from '../../../ui/lib/utils'

type Theme = keyof ViewBackgroundPreference

const THEMES: readonly { theme: Theme; label: string }[] = [
  { theme: 'light', label: 'Light theme' },
  { theme: 'dark', label: 'Dark theme' },
]

/** The presets in a theme's row: its own first, then the other theme's. */
const presetsFor = (theme: Theme) => [
  ...VIEW_BACKGROUND_PRESETS.filter((p) => p.theme === theme),
  ...VIEW_BACKGROUND_PRESETS.filter((p) => p.theme !== theme),
]

const fillCss = (top: string, bottom: string) =>
  top === bottom ? top : `linear-gradient(to bottom, ${top}, ${bottom})`

/** A fill as top and bottom colours. */
export function fillColors(fill: ViewBackgroundFill): { top: string; bottom: string } {
  if (fill.kind === 'preset') return viewBackgroundPreset(fill.id)
  if (fill.kind === 'gradient') return { top: fill.top, bottom: fill.bottom }
  return { top: fill.color, bottom: fill.color }
}

/** The fill Custom starts from: the current colours, solid when they are one colour. */
export function customFrom(fill: ViewBackgroundFill): ViewBackgroundFill {
  if (fill.kind !== 'preset') return fill
  const { top, bottom } = viewBackgroundPreset(fill.id)
  return top === bottom ? { kind: 'solid', color: top } : { kind: 'gradient', top, bottom }
}

/** A value as words, for the This device chip: "Light: Soft · Dark: Custom". */
export function viewBackgroundText(value: ViewBackgroundPreference): string {
  const name = (fill: ViewBackgroundFill) =>
    fill.kind === 'preset' ? viewBackgroundPreset(fill.id).label : 'Custom'
  return `Light: ${name(value.light)} · Dark: ${name(value.dark)}`
}

const HEX = /^#[0-9a-fA-F]{6}$/

function Swatch({ top, bottom, className }: { top: string; bottom: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('block rounded-[3px] border border-black/15 dark:border-white/20', className)}
      style={{ background: fillCss(top, bottom) }}
    />
  )
}

function ColorField({
  label,
  value,
  onPick,
}: {
  label: string
  value: string
  onPick: (color: string) => void
}) {
  return (
    <ColorPopover
      label={label}
      value={value}
      triggerClassName="h-7 justify-start gap-1.5 px-2"
      onPick={(color) => {
        if (color && HEX.test(color)) onPick(color.toLowerCase())
      }}
    >
      <Swatch top={value} bottom={value} className="size-4 rounded-full" />
      <span className="font-mono text-xs">{value}</span>
    </ColorPopover>
  )
}

function ThemeRow({
  theme,
  label,
  fill,
  onChange,
  testId,
}: {
  theme: Theme
  label: string
  fill: ViewBackgroundFill
  onChange: (fill: ViewBackgroundFill) => void
  testId: string
}) {
  const custom = fill.kind !== 'preset'
  const current = fillColors(fill)
  const isDefault = JSON.stringify(fill) === JSON.stringify(DEFAULT_VIEW_BACKGROUND[theme])
  return (
    <div className="flex flex-col gap-1.5" data-testid={`${testId}-${theme}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{label}</span>
        {!isDefault && (
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onChange(DEFAULT_VIEW_BACKGROUND[theme])}
          >
            Reset
          </button>
        )}
      </div>
      <div
        role="radiogroup"
        aria-label={`View background, ${label}`}
        className="flex flex-wrap gap-1"
      >
        {presetsFor(theme).map((preset) => {
          const chosen = fill.kind === 'preset' && fill.id === preset.id
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              title={preset.label}
              data-preset={preset.id}
              onClick={() => onChange({ kind: 'preset', id: preset.id })}
              className={cn(
                'flex w-12 flex-col items-center gap-1 rounded-md p-0.5 text-[10px] leading-tight outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                chosen && 'bg-accent ring-2 ring-primary',
              )}
            >
              <span className="relative block h-7 w-full">
                <Swatch top={preset.top} bottom={preset.bottom} className="h-full w-full" />
                {preset.classic && (
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-[3px] opacity-40"
                    style={{
                      backgroundImage:
                        'linear-gradient(currentColor 1px, transparent 1px), linear-gradient(90deg, currentColor 1px, transparent 1px)',
                      backgroundSize: '8px 8px',
                      color: preset.theme === 'dark' ? '#5b6672' : '#9aa79f',
                    }}
                  />
                )}
              </span>
              <span className="w-full text-center">{preset.label}</span>
            </button>
          )
        })}
        <button
          type="button"
          role="radio"
          aria-checked={custom}
          title="Custom colors"
          data-preset="custom"
          onClick={() => !custom && onChange(customFrom(fill))}
          className={cn(
            'flex w-12 flex-col items-center gap-1 rounded-md p-0.5 text-[10px] leading-tight outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
            custom && 'bg-accent ring-2 ring-primary',
          )}
        >
          {custom ? (
            <Swatch top={current.top} bottom={current.bottom} className="h-7 w-full" />
          ) : (
            <span className="flex h-7 w-full items-center justify-center rounded-[3px] border border-dashed border-muted-foreground/40 text-base text-muted-foreground">
              +
            </span>
          )}
          <span>Custom</span>
        </button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-center gap-2">
          <PressedButtons
            label={`Custom background, ${label}`}
            options={[
              { value: 'gradient', label: 'Gradient' },
              { value: 'solid', label: 'Solid' },
            ]}
            value={fill.kind}
            onValueChange={(kind) =>
              onChange(
                kind === 'solid'
                  ? { kind: 'solid', color: current.top }
                  : { kind: 'gradient', top: current.top, bottom: current.bottom },
              )
            }
          />
          {fill.kind === 'gradient' ? (
            <>
              <ColorField
                label={`Top color, ${label}`}
                value={fill.top}
                onPick={(top) => onChange({ ...fill, top })}
              />
              <ColorField
                label={`Bottom color, ${label}`}
                value={fill.bottom}
                onPick={(bottom) => onChange({ ...fill, bottom })}
              />
            </>
          ) : fill.kind === 'solid' ? (
            <ColorField
              label={`Color, ${label}`}
              value={fill.color}
              onPick={(color) => onChange({ kind: 'solid', color })}
            />
          ) : null}
        </div>
      )}
    </div>
  )
}

export function ViewBackgroundControl({
  value,
  onChange,
  testId,
}: {
  value: ViewBackgroundPreference
  onChange: (value: ViewBackgroundPreference) => void
  testId: string
}) {
  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      {THEMES.map(({ theme, label }) => (
        <ThemeRow
          key={theme}
          theme={theme}
          label={label}
          fill={value[theme]}
          onChange={(fill) => onChange({ ...value, [theme]: fill })}
          testId={testId}
        />
      ))}
    </div>
  )
}
