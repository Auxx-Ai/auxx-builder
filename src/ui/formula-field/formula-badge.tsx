/**
 * A reference's badge: in the formula field's text and in its "Uses" strip. By kind, a colour and
 * an icon (a library formula shows the `fx` mark); selected, a ring; unknown, destructive with a
 * warning icon and the reason as its tooltip.
 */
import {
  AlertTriangle,
  Columns3,
  Globe,
  ListChecks,
  type LucideIcon,
  SlidersHorizontal,
  Table2,
  TextCursorInput,
  Ruler,
  Tags,
  Variable,
} from 'lucide-react'
import { cn } from '../lib/utils'
import type { FormulaTokenKind } from './formula-field-model'

const KIND: Record<FormulaTokenKind, { icon: LucideIcon | null; label: string; tone: string }> = {
  variable: {
    icon: Variable,
    label: 'Variable',
    tone: 'border-accent-200 bg-accent-50 text-accent-800',
  },
  global: {
    icon: Globe,
    label: 'Global',
    tone: 'border-good-200 bg-good-50 text-good-800',
  },
  spec: {
    icon: ListChecks,
    label: 'Specification',
    tone: 'border-comparison-200 bg-comparison-50 text-comparison-800',
  },
  formula: {
    icon: null,
    label: 'Library formula',
    tone: 'border-primary-200 bg-primary-50 text-foreground',
  },
  table: {
    icon: Table2,
    label: 'Lookup table',
    tone: 'border-primary-200 bg-primary-50 text-foreground',
  },
  parameter: {
    icon: SlidersHorizontal,
    label: 'Parameter',
    tone: 'border-accent-200 bg-accent-50 text-accent-800',
  },
  column: {
    icon: Columns3,
    label: 'Column',
    tone: 'border-comparison-200 bg-comparison-50 text-comparison-800',
  },
  field: {
    icon: TextCursorInput,
    label: 'Field',
    tone: 'border-good-200 bg-good-50 text-good-800',
  },
  condition: {
    icon: Ruler,
    label: 'Condition',
    tone: 'border-primary-200 bg-primary-50 text-foreground',
  },
  category: {
    icon: Tags,
    label: 'Category set',
    tone: 'border-comparison-200 bg-comparison-50 text-comparison-800',
  },
}

/** A kind's name as the picker and tooltips say it. */
export const formulaKindLabel = (kind: FormulaTokenKind): string => KIND[kind].label

export interface FormulaBadgeProps {
  name: string
  /** The kind of the token it names; none (and not unknown): a plain grey badge. */
  kind?: FormulaTokenKind
  /** Why the name is unknown (shows the badge as unknown). */
  unknown?: string
  selected?: boolean
  /** The tooltip of a known badge (unit, sample, description). */
  title?: string
  /**
   * The source text in the formula field (`[Depth]`): the badge's text for copying and assistive
   * technology, while the name is drawn (so the field's text is the formula as typed).
   */
  raw?: string
  className?: string
}

export function FormulaBadge({
  name,
  kind,
  unknown,
  selected,
  title,
  raw,
  className,
}: FormulaBadgeProps) {
  const known = !unknown && kind ? KIND[kind] : null
  const Icon = unknown ? AlertTriangle : known?.icon
  return (
    <span
      data-badge=""
      data-kind={unknown ? 'unknown' : kind}
      data-selected={selected ? 'true' : undefined}
      title={unknown ?? title}
      className={cn(
        'inline-flex h-[18px] max-w-56 items-center gap-0.5 rounded-sm border px-1 align-baseline font-sans text-[11px] leading-none',
        unknown
          ? 'border-destructive/40 bg-destructive/10 text-destructive'
          : (known?.tone ?? 'border-primary-200 bg-primary-50 text-foreground'),
        selected && 'ring-2 ring-info ring-offset-1 ring-offset-background',
        className,
      )}
    >
      {known && kind === 'formula' ? (
        <span
          aria-hidden
          className="font-mono text-[10px] italic text-info before:content-['fx']"
        />
      ) : (
        Icon && <Icon aria-hidden className="size-3 shrink-0" />
      )}
      {raw === undefined ? (
        <span className="truncate">{name}</span>
      ) : (
        <span className="truncate before:content-[attr(data-label)]" data-label={name}>
          <span className="sr-only">{raw}</span>
        </span>
      )}
    </span>
  )
}
