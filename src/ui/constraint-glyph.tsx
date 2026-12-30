/**
 * The constraint glyph: a padlock, open when a dimension can be constrained and closed when it is,
 * and the `EQ` toggle of a string. A locked item shows a pin instead; bindings show a link. The
 * code calls the glyph's button on the canvas a clamp, after its first drawing.
 */
import type { SVGProps } from 'react'
import { isEqualToggleTarget, type MeasurementConstraint } from '../editor/measurement-constraint'
import { CONSTRAINT_NAMES } from '../model/constraints'

export interface ConstraintGlyphProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  /** Closed: the dimension is constrained; open: a click constrains it. */
  closed: boolean
  size?: number
}

/** Closed: a solid body under a whole shackle. Open: a hollow body, the shackle off its far leg. */
const OPEN = (
  <>
    <rect x="3.35" y="7.85" width="9.3" height="5.8" rx="1.2" />
    <path d="M5.2 7.6V4.9a2.8 2.8 0 0 1 5.4-1.05" />
  </>
)
const CLOSED = (
  <>
    <rect x="3.35" y="7.6" width="9.3" height="6.05" rx="1.2" fill="currentColor" />
    <path d="M5.2 7.6V5.1a2.8 2.8 0 0 1 5.6 0V7.6" />
  </>
)

/**
 * The padlock in the current color; its canvas button turns solid blue while it is closed
 * (`data-constraint-state` in `src/app/styles.css`). `aria-hidden` unless a label is given.
 */
export function ConstraintGlyph({ closed, size = 14, ...props }: ConstraintGlyphProps) {
  const labelled = props['aria-label'] !== undefined
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={labelled ? undefined : true}
      role={labelled ? 'img' : undefined}
      data-constraint-glyph={closed ? 'closed' : 'open'}
      {...props}
    >
      {closed ? CLOSED : OPEN}
    </svg>
  )
}

/** The accessible name of a badge's glyph: what a click does. */
export function constraintGlyphLabel(constraint: MeasurementConstraint): string {
  if (isEqualToggleTarget(constraint.target))
    return constraint.state === 'equal'
      ? `Remove ${CONSTRAINT_NAMES.equal}`
      : CONSTRAINT_NAMES.equal
  if (constraint.state === 'closed') return CONSTRAINT_NAMES.release
  return constraint.target.kind === 'detail-align'
    ? CONSTRAINT_NAMES.alignAndLock
    : CONSTRAINT_NAMES.constrain
}

/**
 * The content of a constraint badge's button: `EQ` for a string's toggle, else the padlock. Nothing
 * for an `unavailable` constraint (the Inspector shows its reason).
 */
export function ConstraintBadgeContent({ constraint }: { constraint: MeasurementConstraint }) {
  if (constraint.state === 'unavailable') return null
  if (isEqualToggleTarget(constraint.target))
    return (
      <span className="constraint-equal-toggle" data-on={constraint.state === 'equal'}>
        EQ
      </span>
    )
  return <ConstraintGlyph closed={constraint.state === 'closed'} />
}
