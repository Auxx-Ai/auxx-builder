/**
 * The list of a sample's answers to tick: Match properties' Fields chip and Paste fields both show
 * it. Presentational, over the plain list saved at copy, so it works for a source in another PDF or
 * since deleted; `PdfFieldRowsView`'s rows are editors and need the source. The caller holds the
 * ticks and says when they take effect. `PdfFieldPickCard` is the card both draw it in: heading,
 * where it came from, the list, a footer.
 */
import { TriangleAlert } from 'lucide-react'
import { type ComponentProps, type ReactNode, useMemo, useRef } from 'react'
import { AnchoredCardHeader, anchoredPopoverClassName } from '../../ui/components/anchored-card'
import { ScrollArea } from '../../ui/components/scroll-area'
import { RowLead } from '../../ui/components/tree-row'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { FieldPanelGroup } from '../../ui/field-panel-group'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'
import { cn } from '../../ui/lib/utils'
import {
  copiedFieldWarning,
  type PdfCopiedField,
  type PdfCopiedSwatch,
} from '../commands/copy-fields'
import {
  fieldPickGroups,
  fieldPickHeadingState,
  fieldPickOrder,
  type PdfFieldPickSkips,
  withFieldPickClick,
  withFieldPickHeading,
} from './field-pick-rows-model'

const NO_COLOR = '#888888'

/** For the `PopoverContent` a `PdfFieldPickCard` opens in: the card's surface, wide as the Fields card. */
export const fieldPickPopoverClassName = cn(anchoredPopoverClassName, 'w-[300px]')

const PICK_LIST_CLASS =
  'max-h-[min(50vh,calc(var(--radix-popover-content-available-height,100vh)-7rem))]'

/** The row's lead fills the icon slot: at full strength, its check the size a heading's has. */
const ROW_CLASS =
  '[&_[data-slot=field-row-icon]]:opacity-100 [&_[data-slot=checkbox]_svg]:size-2.5!'

/** As a Fields row's swatch, from what a sample holds. */
function PickSwatch({ color, fillPattern }: PdfCopiedSwatch) {
  return (
    <span
      aria-hidden="true"
      className="relative inline-block size-3 shrink-0 overflow-hidden rounded-sm border"
      style={{ background: color ?? NO_COLOR }}
    >
      {fillPattern && (
        <FillPatternOverlay pattern={fillPattern.pattern} color={fillPattern.color} />
      )}
    </span>
  )
}

/** CA14: why this field starts unticked, on hover or focus. */
function PickWarning({ text }: { text: string }) {
  return (
    <SimpleTooltip content={text}>
      <span
        role="img"
        tabIndex={0}
        aria-label={text}
        data-pdf-field-pick-warning=""
        className="inline-flex text-(--severity-warning-fg) [&_svg]:size-3!"
      >
        <TriangleAlert aria-hidden="true" />
      </span>
    </SimpleTooltip>
  )
}

function PickRow({
  field,
  ticked,
  skip,
  onTick,
}: {
  field: PdfCopiedField
  ticked: boolean
  /** Why it is not tickable (CA15). */
  skip: string | undefined
  onTick: (on: boolean, shift: boolean) => void
}) {
  const skipped = skip !== undefined
  const warning = copiedFieldWarning(field)
  const text = skipped ? `${field.text} · ${skip}` : field.text
  return (
    <FieldPanelRow
      title={field.name}
      className={cn(
        ROW_CLASS,
        skipped
          ? 'opacity-60'
          : 'cursor-pointer select-none hover:bg-primary-200/40 dark:hover:bg-white/5',
      )}
      rowProps={{
        'data-pdf-field-pick-row': field.fieldId,
        'data-ticked': ticked ? '' : undefined,
        'data-skipped': skipped ? '' : undefined,
        ...(skipped ? {} : { onClick: (event) => onTick(!ticked, event.shiftKey) }),
      }}
      icon={
        <RowLead
          compact
          selectable
          selecting
          selected={ticked}
          disabled={skipped}
          selectionLabel={field.name}
          onSelectChange={(on, { shift }) => onTick(on, shift)}
        />
      }
      {...(warning ? { labelActions: <PickWarning text={warning} /> } : {})}
    >
      <span
        title={text}
        className={cn(
          'flex w-full min-w-0 min-h-7 items-center gap-1.5 px-2 text-xs',
          ticked ? 'text-foreground' : 'text-muted-foreground',
        )}
      >
        {field.swatches?.map((swatch) => (
          <PickSwatch key={swatch.name} {...swatch} />
        ))}
        <span className="min-w-0 truncate">{text}</span>
      </span>
    </FieldPanelRow>
  )
}

/**
 * A sample's answers in groups, each ticked by a checkbox in the kind icon's slot (CA9): a click on
 * the row toggles it, Shift takes the range from the row last clicked, and a heading's checkbox sets
 * its group. With `skips` (Paste fields, through `fieldPickSkips`), those rows show greyed with their
 * reason, read unticked and cannot be ticked.
 */
export function PdfFieldPickRows({
  fields,
  ticked,
  onTickedChange,
  skips,
}: {
  fields: readonly PdfCopiedField[]
  /** By `PdfCopiedField.fieldId`. */
  ticked: ReadonlySet<string>
  onTickedChange: (next: ReadonlySet<string>) => void
  skips?: PdfFieldPickSkips
}) {
  const groups = useMemo(() => fieldPickGroups(fields), [fields])
  const anchor = useRef<string | null>(null)
  const order = fieldPickOrder(groups, skips)
  const tick = (id: string, on: boolean, shift: boolean) => {
    onTickedChange(withFieldPickClick(order, ticked, anchor.current, id, on, shift))
    anchor.current = id
  }
  if (!groups.length) return null
  return (
    <FieldPanel
      orientation="horizontal"
      appearance="plain"
      defaultLabelWidth={132}
      data-testid="pdf-field-pick-rows"
    >
      {groups.map((group) => (
        <FieldPanelGroup
          key={group.id}
          title={group.title}
          stateId={`field-pick/${group.id}`}
          count={group.fields.length}
          defaultOpen
          lead={
            <RowLead
              compact
              selectable
              selecting
              selected={fieldPickHeadingState(group, ticked, skips)}
              disabled={group.fields.every(({ fieldId }) => skips?.has(fieldId))}
              selectionLabel={`All ${group.title}`}
              onSelectChange={(on) =>
                onTickedChange(withFieldPickHeading(group, ticked, on, skips))
              }
            />
          }
        >
          {group.fields.map((field) => {
            const skip = skips?.get(field.fieldId)
            return (
              <PickRow
                key={field.fieldId}
                field={field}
                ticked={skip === undefined && ticked.has(field.fieldId)}
                skip={skip}
                onTick={(on, shift) => tick(field.fieldId, on, shift)}
              />
            )
          })}
        </FieldPanelGroup>
      ))}
    </FieldPanel>
  )
}

/**
 * The card of a list to tick (CA8): `icon` and `title`, "From `place`", the list scrolling, and what
 * `children` add below it: Paste fields' report and button; nothing for Match properties (CA10).
 */
export function PdfFieldPickCard({
  icon,
  title,
  place,
  fields,
  ticked,
  onTickedChange,
  skips,
  children,
  ...rest
}: {
  icon: ReactNode
  title: string
  place: string | null
  children?: ReactNode
} & ComponentProps<typeof PdfFieldPickRows> &
  Record<`data-${string}`, string>) {
  return (
    <div className="flex min-h-0 flex-col" {...rest}>
      <AnchoredCardHeader className="h-7.5 pl-2.5">
        {icon}
        <strong className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold">{title}</strong>
      </AnchoredCardHeader>
      {place && (
        <p className="truncate px-2.5 pb-1.5 text-[11px] text-muted-foreground" title={place}>
          From {place}
        </p>
      )}
      <ScrollArea
        className="min-h-0 shrink border-t"
        viewportClassName={PICK_LIST_CLASS}
        scrollbarClassName="mr-0.5 w-1 before:w-2"
        noFade
      >
        <PdfFieldPickRows
          fields={fields}
          ticked={ticked}
          onTickedChange={onTickedChange}
          {...(skips ? { skips } : {})}
        />
      </ScrollArea>
      {children}
    </div>
  )
}
