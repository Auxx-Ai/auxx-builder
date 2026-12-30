import { useEffect, useRef, useState } from 'react'
import { FEATURE_PICK, HOVER_PICK } from '../config/editor-policy'
import { useOutsidePointerDown } from './lib/outside-pointer-down'
import type { CursorCandidate } from '../editor/cursor-candidates'
import type { Point2 } from '../geometry/vec2'

/**
 * Tab hint chip: a small DOM chip next to the cursor, "Tab · 1/3", once the cursor rests over more
 * than one clickable candidate or any cycle-only one; while Tab cycles it shows the current
 * position. The canvas `title` stays as the accessible hint; the chip is a `role="status"` region
 * named "Tab cycling hint" (`data-testid="tab-hint-chip"`).
 *
 * After a touch tap over several candidates (touch and mobile) the chip is a button at the tap
 * point instead, "1/3 ›": a tap on it selects the next candidate, as Tab then a click does. It
 * shows at once and stays until the next tap on the canvas (`onNext`).
 *
 * The feature chip (`FeatureChip`) is its sibling for feature picks: the hovered feature's name,
 * "Tab n of m" with several under the cursor, and a refused feature's reason in the warning colour,
 * at once while a feature is hovered.
 */

/** Chip text for the `index`-th (1-based) of `count` candidates. */
export const tabHintText = (index: number, count: number, label = 'Tab') =>
  `${label} · ${index}/${count}`

/** Text of the chip as a button after a touch tap: the position, and that a tap goes on. */
export const tapHintText = (index: number, count: number) => `${index}/${count} ›`

/** Accessible name of the chip as a button. */
export const tapHintLabel = (index: number, count: number) =>
  `Select next item, ${index} of ${count}`

/** More than one clickable candidate, or any Tab-only one, makes Tab worth hinting. */
export function tabHintEligible(
  candidates: readonly Pick<CursorCandidate, 'cycleOnly'>[],
): boolean {
  return candidates.some((c) => c.cycleOnly) || candidates.filter((c) => !c.cycleOnly).length > 1
}

/** 1-based position of the cycled candidate; 1 before the first Tab (or when it is not listed). */
export function tabHintIndex(
  candidates: readonly Pick<CursorCandidate, 'key'>[],
  activeKey: string | null,
): number {
  const index = activeKey ? candidates.findIndex((c) => c.key === activeKey) : -1
  return index < 0 ? 1 : index + 1
}

/**
 * Whether the chip shows: never in export or during a gesture (drag, marquee, pan, drawing); at
 * once while cycling; otherwise for eligible candidates once the cursor has rested
 * `tabHintDelayMs`.
 */
export function tabHintShown(state: {
  eligible: boolean
  cycling: boolean
  restedMs: number
  exportMode?: boolean
  gesture?: boolean
}): boolean {
  if (state.exportMode || state.gesture) return false
  if (state.cycling) return true
  return state.eligible && state.restedMs >= HOVER_PICK.tabHintDelayMs
}

/** Top-left of the chip: `tabHintOffsetPx` right of and below the cursor. */
export const tabHintPlacement = (cursor: Point2) => ({
  left: cursor.x + HOVER_PICK.tabHintOffsetPx,
  top: cursor.y + HOVER_PICK.tabHintOffsetPx,
})

/** Below the tapped spot by this much, so that the item stays free to drag. */
const TOUCH_CHIP_CLEAR_PX = 40

/**
 * Where the touch picker goes: closed it stands clear below the tapped spot, wherever that is
 * across a narrow screen; open it also keeps room for its list.
 */
export function touchPickerPlacement(tap: Point2, expanded: boolean) {
  const { left } = tabHintPlacement(tap)
  const top = tap.y + TOUCH_CHIP_CLEAR_PX
  return expanded
    ? {
        left: `clamp(8px, ${left}px, calc(100% - min(300px, 80%)))`,
        top: `clamp(8px, ${top}px, calc(100% - min(344px, 50vh)))`,
      }
    : {
        left: `clamp(8px, ${left}px, calc(100% - 180px))`,
        top: `clamp(8px, ${top}px, calc(100% - 52px))`,
      }
}

/**
 * The chip, positioned absolutely in the canvas container (mount it there, for example with
 * `useDomOverlay(gl.domElement.parentElement, …)`). `position` is the cursor in container CSS
 * pixels; `visible` says the candidates are eligible (`tabHintEligible`) and no gesture or export
 * hides the chip; `cycling` shows it at once. The rest delay restarts whenever `visible` turns on
 * or `restKey` (for example the candidate keys under the cursor) changes. Renders nothing while
 * hidden, so the element is absent rather than invisible.
 *
 * With `onNext` the chip is the button of a touch tap: `position` is the tap point, it shows
 * without the rest delay, and a tap on it calls `onNext`. Its pointer events stop at the chip, so
 * the canvas under it sees no press or click.
 */
export function TabHintChip({
  position,
  index,
  count,
  visible,
  cycling = false,
  restKey = '',
  label,
  onNext,
  candidates,
  onChoose,
  onPreview,
}: {
  position: Point2 | null
  index: number
  count: number
  visible: boolean
  cycling?: boolean
  restKey?: string
  /** What Tab does here, before the count ("Tab cycles faces"); default "Tab". */
  label?: string
  /** The chip is a button at a touch tap: selects the next candidate. */
  candidates?: readonly { key: string; name: string; category: string }[]
  onChoose?: (key: string) => void
  onPreview?: (key: string | null) => void
  onNext?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const preview = useRef(onPreview)
  preview.current = onPreview
  useEffect(() => {
    setExpanded(false)
  }, [restKey, visible])
  // A press in any app window dismisses it.
  useOutsidePointerDown(
    container,
    () => {
      setExpanded(false)
      preview.current?.(null)
    },
    { enabled: expanded },
  )
  useEffect(() => {
    if (!expanded) return
    return () => preview.current?.(null)
  }, [expanded])
  const [rested, setRested] = useState(false)
  useEffect(() => {
    setRested(false)
    if (!visible) return
    const timer = window.setTimeout(() => setRested(true), HOVER_PICK.tabHintDelayMs)
    return () => window.clearTimeout(timer)
  }, [visible, restKey])
  const shown =
    !!position &&
    count > 0 &&
    tabHintShown({
      eligible: visible,
      cycling: visible && (cycling || !!onNext),
      restedMs: rested ? HOVER_PICK.tabHintDelayMs : 0,
    })
  if (!shown) return null
  const at = tabHintPlacement(position)
  if (onNext && candidates?.length && onChoose)
    return (
      <div
        ref={container}
        className="touch-candidate-picker"
        style={touchPickerPlacement(position, expanded)}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="tab-hint-chip-button"
          data-testid="tab-hint-chip"
          aria-label="Choose overlapping item"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {candidates[index - 1]?.name ?? 'Items'} · {index}/{count}
        </button>
        {expanded && (
          <div role="group" aria-label="Overlapping items" className="touch-candidate-list">
            {candidates.map((candidate, position) => (
              <button
                type="button"
                key={candidate.key}
                aria-label={`${candidate.name}, ${candidate.category}, ${position + 1} of ${count}`}
                onPointerEnter={() => onPreview?.(candidate.key)}
                onFocus={() => onPreview?.(candidate.key)}
                onClick={() => {
                  onChoose(candidate.key)
                  setExpanded(false)
                  onPreview?.(null)
                }}
              >
                <span>{candidate.name}</span>
                <small>
                  {candidate.category} · {position + 1}/{count}
                </small>
              </button>
            ))}
          </div>
        )}
      </div>
    )
  if (onNext)
    return (
      <button
        type="button"
        className="tab-hint-chip-button"
        aria-label={tapHintLabel(index, count)}
        data-testid="tab-hint-chip"
        style={{ left: at.left, top: at.top }}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onNext()
        }}
      >
        {tapHintText(index, count)}
      </button>
    )
  return (
    <div
      role="status"
      aria-label="Tab cycling hint"
      data-testid="tab-hint-chip"
      style={{
        position: 'absolute',
        left: at.left,
        top: at.top,
        zIndex: 'var(--z-canvas-annotation)',
        pointerEvents: 'none',
        padding: '1px 6px',
        borderRadius: 4,
        border: '1px solid var(--border)',
        background: 'var(--background)',
        color: 'var(--foreground)',
        font: '11px / 16px var(--font-sans)',
        whiteSpace: 'nowrap',
        boxShadow: '0 1px 3px rgb(0 0 0 / 0.18)',
      }}
    >
      {tabHintText(index, count, label)}
    </div>
  )
}

/** What the feature chip says (FP7); null shows no chip. */
export interface FeatureChipContent {
  /** The feature's name ("Lid · top face"); null when the chip shows only a refusal. */
  name: string | null
  /** "Tab n of m" with several features under the cursor. */
  tab: string | null
  /** Why the step does not take the feature, in the warning colour. */
  refusal: string | null
}

/**
 * The chip of the hovered feature: its name and the Tab position, and a refusal's reason. With
 * Name feature at cursor off (`selection.featureChip`, FP19) only a refusal shows, since a click
 * that does nothing must still say why (FP3).
 */
export function featureChipContent(input: {
  label: string | null
  refused?: string | null
  cycle?: { index: number; count: number } | null
  named: boolean
}): FeatureChipContent | null {
  const refusal = input.refused || null
  if (!input.named) return refusal ? { name: null, tab: null, refusal } : null
  if (input.label === null && !refusal) return null
  const cycle = input.cycle
  return {
    name: input.label,
    tab: cycle && cycle.count > 1 ? `Tab ${cycle.index + 1} of ${cycle.count}` : null,
    refusal,
  }
}

/** Top-left of the feature chip: `FEATURE_PICK.chipOffsetPx` right of and below the cursor. */
export const featureChipPlacement = (cursor: Point2) => ({
  left: cursor.x + FEATURE_PICK.chipOffsetPx,
  top: cursor.y + FEATURE_PICK.chipOffsetPx,
})

/**
 * The feature chip at `position` (the cursor in container CSS pixels), mounted like the Tab hint
 * chip in the canvas container; nothing without a position or content. A `role="status"` region
 * named "Feature at cursor" (`data-testid="feature-chip"`).
 */
export function FeatureChip({
  position,
  content,
  warningColor,
}: {
  position: Point2 | null
  content: FeatureChipContent | null
  /** The scene's warning colour, for the refusal. */
  warningColor: string
}) {
  if (!position || !content) return null
  const at = featureChipPlacement(position)
  return (
    <div
      role="status"
      aria-label="Feature at cursor"
      data-testid="feature-chip"
      style={{
        position: 'absolute',
        left: at.left,
        top: at.top,
        zIndex: 'var(--z-canvas-annotation)',
        pointerEvents: 'none',
        padding: '1px 6px',
        borderRadius: 4,
        border: '1px solid var(--border)',
        background: 'var(--background)',
        color: 'var(--foreground)',
        font: '11px / 16px var(--font-sans)',
        whiteSpace: 'nowrap',
        boxShadow: '0 1px 3px rgb(0 0 0 / 0.18)',
      }}
    >
      {content.name}
      {content.tab && (
        <span style={{ color: 'var(--muted-foreground)' }}>
          {content.name ? ' · ' : ''}
          {content.tab}
        </span>
      )}
      {content.refusal && (
        <div data-feature-chip-refusal="" style={{ color: warningColor }}>
          {content.refusal}
        </div>
      )}
    </div>
  )
}
