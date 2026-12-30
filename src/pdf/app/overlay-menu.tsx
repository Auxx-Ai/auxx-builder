/**
 * The Overlay menu of the scene toolbar: a ghost `xs` button showing the preset in force with a
 * chevron, opening upward as the builder's camera orientation menu does
 * (`CameraOrientationDropdown`, `src/ui/editor-toolbars.tsx`). The choices and Other view… at the
 * top: Discipline ▸ (the disciplines with a plan at the shown view's level, each with the sheet it
 * would draw; the button names the discipline only), Level ▸ Below / Above (the next different
 * drawing, LG19, its sheet and level on the right; greyed with the reason in its tooltip when there
 * is none), Revision ▸ on a project's sheet with more than one revision (its other revisions newest
 * first, "not aligned" greyed but choosable; the revision overlay of `revision-overlay.ts` with
 * this menu's look; in the Versions view over an earlier revision too, with Discipline ▸ and Level
 * ▸ greyed), Other view…, and None in red while an overlay is on; then submenus whose rows show the
 * value in force: Placement (under or over the drawing), Opacity, Colors (Red / green, Magenta /
 * green, Red / cyan, Black + color, Own colors, each with its two swatches; Two colors greyed with
 * several sources), Compare (Steady / Flicker / Swipe, with the swipe's position), Show legend as a
 * check (OC7); then On this page (n) ▸, the page's overlaid views with each source's fit, the
 * levels passed over, or why none shows, marked ⚠ when a fit is poor. A choice that does not line
 * up is greyed "not aligned" with the reason in its tooltip; an overlay on that draws nothing on
 * the page in view marks the button ⚠ with the reason as its tooltip. Other view… opens the sheet
 * picker (`./other-view-picker.ts`) over every view at a level, anchored to the button: a row
 * pointed at shows on the page without being chosen (`preview` of the store, SPK3), and Esc or a
 * click away leaves what was there. While Swipe is on, a slider beside the button drags the swipe
 * back and forth. Self-contained: it writes the app's overlay store (`live-overlay-store.ts`);
 * shown in the Levels group's `overlay` slot after Aspect (`levels-toolbar.tsx`). Opening it asks
 * for the drawing index (`want`), so its choices are read.
 */
import { ChevronDown, TriangleAlert } from 'lucide-react'
import { memo, type ReactNode, useCallback, useMemo, useRef, useState } from 'react'
import { IconButton } from '../../ui/components/icon-button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Slider } from '../../ui/components/slider'
import { setPreference } from '../../shell/preferences'
import { usePreference } from '../../shell/preferences/hooks'
import {
  LIVE_OVERLAY,
  type LiveOverlayColors,
  type LiveOverlayCompare,
  type LiveOverlayPlacement,
  type LiveOverlayPreset,
  OVERLAY_COLOR_CHOICES,
  OVERLAY_COLOR_PAIR_COLORS,
  type OverlayColorPair,
  colorOverlayViews,
  isOverlayColorPair,
  liveOverlaySourceCount,
  overlayColorsOf,
  overlaySourceLabel,
} from '../overlay/live-overlay'
import {
  createOverlayPreviewer,
  type LiveOverlayStore,
  liveOverlayStore,
} from '../overlay/live-overlay-store'
import type { RevisionOverlayMenu } from '../overlay/revision-overlay'
import type { LiveOverlayMenuModel } from '../overlay/use-live-overlay'
import { SheetPickerPopover, type SheetPickerRow } from '../sheet-picker'
import {
  type OtherViewPicker,
  type OtherViewsMenu,
  otherViewPicker,
  overlaidViewKeys,
} from './other-view-picker'

const COMPARES: readonly { id: LiveOverlayCompare; label: string }[] = [
  { id: 'steady', label: 'Steady' },
  { id: 'flicker', label: 'Flicker' },
  { id: 'swipe', label: 'Swipe' },
]

const percent = (value: number) => `${Math.round(value * 100)} %`

/** A submenu row's value in force, right-aligned before the chevron. */
const Value = ({ children }: { children: string }) => (
  <span className="ml-auto pl-4 text-xs text-muted-foreground">{children}</span>
)

/** A colored dot, the menu's swatch (On this page ▸'s and Colors ▸'s). */
const Dot = ({ color }: { color: string }) => (
  <span
    aria-hidden="true"
    className="size-2.5 shrink-0 rounded-full"
    style={{ background: color }}
    data-overlay-swatch={color}
  />
)

/** "The other sheet as drawn": a dot of several colors (Own colors). */
const OWN_COLORS_DOT = 'conic-gradient(#e11d48, #f59e0b, #16a34a, #2563eb, #e11d48)'

/** Colors ▸'s two swatches of a row (OC1): this sheet's, then the other's. */
function colorSwatches(choice: LiveOverlayColors, pair: OverlayColorPair): [string, string] {
  if (isOverlayColorPair(choice)) {
    const colors = OVERLAY_COLOR_PAIR_COLORS[choice]
    return [colors.thisSheet, colors.other]
  }
  if (choice === 'black-color') return ['#000000', OVERLAY_COLOR_PAIR_COLORS[pair].other]
  return ['#000000', OWN_COLORS_DOT]
}

/** Keeps the menu open on a choice inside a submenu (the value changes in place). */
const stay = (event: Event) => event.preventDefault()

/**
 * A greyed row's text keeping its tooltip: a disabled row takes no pointer, its text still does
 * (OV2: the reason a level has no target).
 */
const Greyed = ({ reason, children }: { reason: string; children: ReactNode }) => (
  <span className="pointer-events-auto flex flex-1 items-center" title={reason}>
    {children}
  </span>
)

const LEVELS = [
  { id: 'level-below', row: 'Below', choice: 'below' },
  { id: 'level-above', row: 'Above', choice: 'above' },
] as const

export interface OverlayMenuProps {
  model: LiveOverlayMenuModel
  /** The app's store by default (a test passes its own). */
  store?: LiveOverlayStore
  /** Other view…'s choices (`level-wiring.ts`); absent or null: no Other view…. */
  otherViews?: OtherViewsMenu | null
  /** Revision ▸ on a project's sheets tab (`revisionOverlayMenu`, OV3); absent or null: none. */
  revisions?: RevisionOverlayMenu | null
  /**
   * Why Discipline ▸ and Level ▸ cannot overlay here (the Versions view: they draw on the tab's
   * pages only); the rows greyed with it as their tooltip. Absent or null: as the model.
   */
  presetsOff?: string | null
}

export const OverlayMenu = memo(function OverlayMenu({
  model,
  store,
  otherViews,
  revisions = null,
  presetsOff = null,
}: OverlayMenuProps) {
  const overlays = store ?? liveOverlayStore()
  const chosen = useRef(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Other view…'s list, read once per opening: a preview renders this menu, and the list stays.
  const [picker, setPicker] = useState<OtherViewPicker | null>(null)
  const previewer = useMemo(() => createOverlayPreviewer(overlays), [overlays])
  const onPoint = useCallback(
    (row: SheetPickerRow | null) => {
      const point = row && picker ? picker.pointOf(row) : null
      if (point === 'keep') previewer.keep()
      else previewer.point(point)
    },
    [picker, previewer],
  )
  const closePicker = () => {
    previewer.point(null)
    setPicker(null)
  }
  const { settings, custom } = model.state
  const { choices } = model
  const revisionOn = !!revisions?.on
  const on = custom !== null || settings.preset !== 'none' || revisionOn
  const presetOn = (preset: LiveOverlayPreset) => !custom && settings.preset === preset
  const label = (preset: LiveOverlayPreset) =>
    model.presets.find((each) => each.id === preset)?.label ?? ''
  // Discipline ▸'s discipline in force: the chosen one where it is offered, else the default.
  const underNow =
    choices?.disciplines.find((each) => each.discipline === settings.discipline)?.discipline ??
    choices?.defaultDiscipline ??
    ''
  // Colors ▸: the colors in force for the overlay on.
  const pair = usePreference('pdfMarkup.overlayColors', 'pdf')
  const colors = overlayColorsOf(settings, {
    kind: revisionOn ? 'revision' : 'live',
    sources: revisionOn ? 1 : liveOverlaySourceCount(model.state),
    pair,
  })
  const showLegend = usePreference('pdfMarkup.overlayLegend', 'pdf')
  const views = colorOverlayViews(revisionOn ? revisions!.views : model.views, colors)
  const sources = views.flatMap((view) => view.sources)
  const colorsLabel = OVERLAY_COLOR_CHOICES.find((each) => each.id === colors.choice)?.label ?? ''
  const levelOn = LEVELS.find((level) => presetOn(level.id))
  const poor = sources.some((source) => source.quality === 'poor')
  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && overlays.want()}>
        <DropdownMenuTrigger asChild disabled={!!model.reason}>
          <IconButton
            ref={buttonRef}
            variant={on ? 'secondary' : 'ghost'}
            size="xs"
            label="Overlay"
            tooltip={
              (!revisionOn && model.unavailable) || 'Overlay another view through the grid fit'
            }
            wrap={!!model.reason}
            disabledReason={model.reason ?? undefined}
            data-live-overlay
          >
            {!revisionOn && model.unavailable && (
              <TriangleAlert
                aria-label={model.unavailable}
                className="text-warning"
                size={12}
                data-overlay-unavailable
              />
            )}
            {(revisionOn && revisions?.button) || model.label} <ChevronDown size={12} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="top"
          className="min-w-64"
          onCloseAutoFocus={(event) => {
            if (chosen.current) event.preventDefault()
            chosen.current = false
          }}
        >
          <DropdownMenuLabel>Overlay</DropdownMenuLabel>
          {!presetsOff && choices?.disciplines.length ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                data-overlay-preset="discipline"
                data-overlay-submenu="discipline"
                aria-checked={presetOn('discipline')}
                className={presetOn('discipline') ? 'font-semibold' : undefined}
              >
                Discipline {presetOn('discipline') && <Value>{label('discipline')}</Value>}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={presetOn('discipline') ? underNow : ''}
                  onValueChange={(discipline) => {
                    chosen.current = true
                    overlays.set({ preset: 'discipline', discipline, placement: null })
                  }}
                >
                  {choices.disciplines.map((each) => (
                    <DropdownMenuRadioItem
                      key={each.discipline}
                      value={each.discipline}
                      disabled={!!each.reason}
                      data-overlay-discipline={each.discipline}
                    >
                      {each.reason ? (
                        <Greyed reason={each.reason}>
                          {each.label}
                          <Value>{`${each.target} · not aligned`}</Value>
                        </Greyed>
                      ) : (
                        <>
                          {each.label}
                          {each.target && <Value>{each.target}</Value>}
                        </>
                      )}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger
              data-overlay-submenu="level"
              aria-checked={!!levelOn}
              disabled={!!presetsOff}
              className={levelOn ? 'font-semibold' : undefined}
            >
              {presetsOff ? (
                <Greyed reason={presetsOff}>Level</Greyed>
              ) : (
                <>Level {levelOn && <Value>{levelOn.row}</Value>}</>
              )}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={levelOn?.id ?? ''}
                onValueChange={(value) => {
                  chosen.current = true
                  overlays.set({ preset: value as LiveOverlayPreset, placement: null })
                }}
              >
                {LEVELS.map((level) => {
                  const choice = choices?.[level.choice] ?? null
                  const reason = choice?.reason ?? null
                  return (
                    <DropdownMenuRadioItem
                      key={level.id}
                      value={level.id}
                      disabled={!!reason}
                      data-overlay-preset={level.id}
                    >
                      {reason ? (
                        <Greyed reason={reason}>
                          {level.row}
                          {choice?.target && <Value>{`${choice.target} · not aligned`}</Value>}
                        </Greyed>
                      ) : (
                        <>
                          {level.row}
                          {choice?.target && <Value>{choice.target}</Value>}
                        </>
                      )}
                    </DropdownMenuRadioItem>
                  )
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {revisions?.rows.length ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                data-overlay-submenu="revision"
                aria-checked={revisionOn}
                className={revisionOn ? 'font-semibold' : undefined}
              >
                Revision {revisionOn && revisions.button && <Value>{revisions.button}</Value>}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={revisions.chosen ?? ''}
                  onValueChange={(pageId) => {
                    chosen.current = true
                    revisions.onChoose(pageId)
                    // A revision draws under unless Placement says otherwise (OV3).
                    overlays.set({ placement: null })
                  }}
                >
                  {revisions.rows.map((row) => (
                    <DropdownMenuRadioItem
                      key={row.pageId}
                      value={row.pageId}
                      data-overlay-revision={row.pageId}
                      {...(!row.aligned && { 'data-overlay-revision-unaligned': '' })}
                      className={row.aligned ? undefined : 'text-muted-foreground'}
                      title={
                        row.aligned
                          ? undefined
                          : 'No stored alignment: the pages’ lower-left corners are together'
                      }
                    >
                      {row.aligned ? row.label : `${row.label} · not aligned`}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {otherViews && (
            <DropdownMenuItem
              data-overlay-other-view
              onSelect={() => {
                chosen.current = true
                setPicker(
                  otherViewPicker(
                    otherViews,
                    overlaidViewKeys(model.state, model.views, otherViews.target),
                  ),
                )
              }}
            >
              Other view…
            </DropdownMenuItem>
          )}
          {custom && (
            <DropdownMenuItem onSelect={() => overlays.choose(null)} data-overlay-preset="custom">
              Clear chosen sources
            </DropdownMenuItem>
          )}
          {on && (
            <DropdownMenuItem
              variant="destructive"
              data-overlay-preset="none"
              onSelect={() => {
                chosen.current = true
                overlays.set({ preset: 'none', placement: null })
                revisions?.onEnd()
              }}
            >
              {label('none') || 'None'}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-overlay-submenu="placement">
              Placement <Value>{model.placement === 'over' ? 'Over' : 'Under'}</Value>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={model.placement}
                onValueChange={(value) =>
                  overlays.set({ placement: value as LiveOverlayPlacement })
                }
              >
                <DropdownMenuRadioItem value="under" onSelect={stay}>
                  Under the drawing
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="over" onSelect={stay}>
                  Over the drawing
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-overlay-submenu="opacity">
              Opacity <Value>{percent(colors.opacity)}</Value>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={String(colors.opacity)}
                onValueChange={(value) => overlays.set({ opacity: Number(value) })}
              >
                {LIVE_OVERLAY.opacities.map((opacity) => (
                  <DropdownMenuRadioItem key={opacity} value={String(opacity)} onSelect={stay}>
                    {percent(opacity)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-overlay-submenu="colors">
              Colors <Value>{colorsLabel}</Value>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-80">
              <DropdownMenuRadioGroup
                value={colors.choice}
                onValueChange={(value) => {
                  const choice = value as LiveOverlayColors
                  // A pair is the preferred pair too, kept across sessions (OC5).
                  if (isOverlayColorPair(choice))
                    setPreference('pdfMarkup.overlayColors', choice, 'pdf')
                  overlays.set({ colors: choice })
                }}
              >
                {OVERLAY_COLOR_CHOICES.map((each) => {
                  const [mine, other] = colorSwatches(each.id, colors.pair)
                  const greyed = isOverlayColorPair(each.id) ? colors.twoColorsReason : null
                  const row = (
                    <>
                      <Dot color={mine} />
                      <Dot color={other} />
                      <span className="pl-1">{each.label}</span>
                      <Value>{each.description}</Value>
                    </>
                  )
                  return (
                    <DropdownMenuRadioItem
                      key={each.id}
                      value={each.id}
                      disabled={!!greyed}
                      onSelect={stay}
                      className="gap-1"
                      data-overlay-colors={each.id}
                    >
                      {greyed ? <Greyed reason={greyed}>{row}</Greyed> : row}
                    </DropdownMenuRadioItem>
                  )
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-overlay-submenu="compare">
              Compare{' '}
              <Value>
                {settings.compare === 'swipe'
                  ? `Swipe ${percent(settings.swipe)}`
                  : (COMPARES.find((each) => each.id === settings.compare)?.label ?? '')}
              </Value>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={settings.compare}
                onValueChange={(value) => overlays.set({ compare: value as LiveOverlayCompare })}
              >
                {COMPARES.map((compare) => (
                  <DropdownMenuRadioItem key={compare.id} value={compare.id} onSelect={stay}>
                    {compare.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuCheckboxItem
            checked={showLegend}
            onSelect={stay}
            onCheckedChange={(checked) =>
              setPreference('pdfMarkup.overlayLegend', checked === true, 'pdf')
            }
            data-overlay-show-legend
          >
            Show legend
          </DropdownMenuCheckboxItem>
          {on && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-overlay-submenu="sources">
                  On this page ({sources.length})
                  {poor && (
                    <TriangleAlert
                      aria-label="A fit is poor"
                      className="ml-auto text-warning"
                      data-overlay-poor
                    />
                  )}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-w-96">
                  {views.flatMap((view) =>
                    view.skipped
                      ? [
                          <DropdownMenuItem
                            key={`skipped:${view.viewId}`}
                            disabled
                            data-overlay-skipped
                          >
                            {view.skipped}
                          </DropdownMenuItem>,
                        ]
                      : [],
                  )}
                  {model.loading && !views.length ? (
                    <DropdownMenuItem disabled>Reading the drawing index…</DropdownMenuItem>
                  ) : !views.length ? (
                    <DropdownMenuItem disabled>
                      {revisionOn
                        ? 'The revision is overlaid on another page'
                        : 'No plan view on this page'}
                    </DropdownMenuItem>
                  ) : (
                    views.flatMap((view) =>
                      view.sources.length
                        ? view.sources.map((source) => (
                            <DropdownMenuItem
                              key={`${view.viewId}|${source.documentId}|${source.viewId}`}
                              disabled
                              data-overlay-source={source.quality ?? 'unchecked'}
                            >
                              <Dot color={source.color} />
                              <span className="min-w-0 flex-1 truncate">
                                {overlaySourceLabel(source)}
                              </span>
                            </DropdownMenuItem>
                          ))
                        : [
                            <DropdownMenuItem key={view.viewId} disabled data-overlay-note>
                              {view.note}
                            </DropdownMenuItem>,
                          ],
                    )
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {picker && (
        <SheetPickerPopover
          open
          onOpenChange={(open) => {
            if (!open) closePicker()
          }}
          anchor={buttonRef}
          side="top"
          many={false}
          noun={picker.noun}
          entries={picker.entries}
          placeholder="Overlay a view"
          groupBy="level"
          currentLevel={picker.currentLevel}
          {...(picker.levelOrder ? { levelOrder: picker.levelOrder } : {})}
          {...(picker.issueOrder ? { issueOrder: picker.issueOrder } : {})}
          noteOf={picker.noteOf}
          openOn={picker.openOn}
          onPoint={onPoint}
          onApply={([row]) => {
            const item = row ? picker.itemOf(row) : null
            if (!item) return
            item.run()
            closePicker()
          }}
        />
      )}
      {on && settings.compare === 'swipe' && (
        <Slider
          fraction={settings.swipe}
          bubble={percent(settings.swipe)}
          aria-label="Swipe"
          aria-valuetext={percent(settings.swipe)}
          min={0}
          max={1}
          step={0.01}
          value={settings.swipe}
          onChange={(event) => overlays.set({ swipe: Number(event.currentTarget.value) })}
          wrapperClassName="w-28 flex-none"
          data-overlay-swipe
        />
      )}
    </>
  )
})
