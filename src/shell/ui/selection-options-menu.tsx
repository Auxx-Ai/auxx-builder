import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { ExplainHost, useExplain } from '../../ui/explain/explain-host'

/**
 * The Selection options button and menu of the scene toolbar, shared by the builder and the PDF
 * app: each app feeds its own pick groups and switches, the look and the indicators are one. The
 * button is pressed while Select Multiple is on, shows a filled dot while a pick group is off and a
 * hollow dot while another switch is off its default; its tooltip and accessible name list every
 * state off its default, one per line. The pick groups sit in a Pickable submenu (the presets are
 * commands only, SO16, PSO16). The menu stays open while rows are changed (SO13). Each row with an
 * `explainId` shows its explain card and drops its native `title`, which returns only when cards
 * are off.
 */

export type SelectionOptionsToggle = {
  on: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
}

export type SelectionOptionsTouchPrecision = {
  value: 'direct' | 'crosshair' | 'magnifier'
  onChange: (value: 'direct' | 'crosshair' | 'magnifier') => void
}

/** One switch row after the Pickable section; `option` absent hides it. */
export interface SelectionOptionsSwitchRow {
  key: string
  label: string
  option: SelectionOptionsToggle | undefined
  /** Off its default: the row's override mark and the button's hollow dot (SO25, SO27, PSO11). */
  differs: boolean
  testId?: string
  /** The plain tooltip; shown only while explain cards are off or the row has no entry (EC12). */
  title?: string
  disabled?: boolean
  /** The row's explain entry (`src/ui/explain/`): its preference id, or `selection.<row>`. */
  explainId?: string
  /** Why the row is disabled, shown on its card (EC7). */
  disabledReason?: string
}

/** The Pickable submenu's checkboxes (SO5, PSO5). */
export interface SelectionOptionsPickSection<Id extends string> {
  /** The groups listed, in menu order. */
  groups: readonly { id: Id; label: string }[]
  excluded: readonly Id[]
  onGroup: (id: Id, pickable: boolean) => void
  /** The Pickable row's explain entry: its preference id. */
  explainId?: string
}

export interface SelectionOptionsMenuProps<Id extends string> {
  /** The tooltip's first line ("Selection options", or the builder's "· Visible only"). */
  heading: string
  icon: ReactNode
  /** Every state off its default, one per line (SO24, PSO11); none at the defaults. */
  stateLines: readonly string[]
  disabled?: boolean
  /** Further `data-*` attributes of the button. */
  triggerData?: Readonly<Record<`data-${string}`, string | undefined>>
  /** Touch preview after Select Multiple, on touch devices. */
  touchPrecision?: SelectionOptionsTouchPrecision
  /** Select Multiple (`SM`), the first row (SO21, PSO3); the button is pressed while it is on. */
  selectMultiple?: SelectionOptionsToggle
  pickGroups?: SelectionOptionsPickSection<Id>
  switches: readonly SelectionOptionsSwitchRow[]
  /** A note under the switches (the builder's Select through geometry note). */
  footnote?: ReactNode
  /** Reset selection options (SO7, PSO13); omitted hides the row. */
  onReset?: () => void
}

/** The inspector's override mark after a row's label (SO25, PSO11): the row is off its default. */
function DiffersMark({ on }: { on: boolean }) {
  if (!on) return null
  return (
    <span
      aria-hidden
      data-slot="selection-option-differs"
      className="field-override-mark size-1.5 shrink-0 rounded-full bg-info"
    />
  )
}

/** The explain id of the Select Multiple row, shared by both apps. */
export const SELECT_MULTIPLE_EXPLAIN_ID = 'selection.selectMultiple'

/** The button's tooltip and accessible name: the heading, then every state line. */
export const selectionOptionsName = (heading: string, lines: readonly string[]): string =>
  [heading, ...lines].join('\n')

export function SelectionOptionsMenu<Id extends string>({
  heading,
  icon,
  stateLines,
  disabled,
  triggerData,
  touchPrecision,
  selectMultiple,
  pickGroups,
  switches,
  footnote,
  onReset,
}: SelectionOptionsMenuProps<Id>) {
  const excluded = pickGroups?.excluded ?? []
  const groupsOff = excluded.length > 0
  const switchesOff = switches.some((row) => row.option && row.differs)
  const name = selectionOptionsName(heading, stateLines)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={name}
          tooltip={name}
          tooltipContent={<div className="max-w-xs whitespace-pre-line">{name}</div>}
          size="icon-xs"
          aria-pressed={selectMultiple ? selectMultiple.on : undefined}
          data-testid="selection-options"
          data-selection-options
          {...triggerData}
          data-groups-off={groupsOff || undefined}
          data-switches-off={switchesOff || undefined}
          disabled={disabled}
        >
          {icon}
          {groupsOff && <span aria-hidden className="selection-options-dot" data-dot="filled" />}
          {switchesOff && <span aria-hidden className="selection-options-dot" data-dot="hollow" />}
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        // The rows of SO13 outgrow a phone's height: the menu scrolls inside the room it has.
        className="max-h-(--radix-dropdown-menu-content-available-height) min-w-64 overflow-y-auto"
      >
        <ExplainHost>
          <SelectionOptionsRows
            touchPrecision={touchPrecision}
            selectMultiple={selectMultiple}
            pickGroups={pickGroups}
            switches={switches}
            footnote={footnote}
            onReset={onReset}
          />
        </ExplainHost>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The menu's rows, inside the explain host so each row can reach it. */
function SelectionOptionsRows<Id extends string>({
  touchPrecision,
  selectMultiple,
  pickGroups,
  switches,
  footnote,
  onReset,
}: Pick<
  SelectionOptionsMenuProps<Id>,
  'touchPrecision' | 'selectMultiple' | 'pickGroups' | 'switches' | 'footnote' | 'onReset'
>) {
  const explain = useExplain()
  const excluded = pickGroups?.excluded ?? []
  const groupsOff = excluded.length > 0
  const keepOpen = (event: Event) => event.preventDefault()
  return (
    <>
      <DropdownMenuLabel>Selection options</DropdownMenuLabel>
      {selectMultiple && (
        <>
          <DropdownMenuCheckboxItem
            checked={selectMultiple.on}
            disabled={selectMultiple.disabled}
            data-testid="select-multiple-toggle"
            {...explain(
              SELECT_MULTIPLE_EXPLAIN_ID,
              { title: 'Select Multiple', on: selectMultiple.on },
              'Each pick adds to the selection',
            )}
            onSelect={keepOpen}
            onCheckedChange={(checked) => selectMultiple.onChange(checked === true)}
          >
            Select Multiple
            <DiffersMark on={selectMultiple.on} />
            <DropdownMenuShortcut className="selection-options-key">SM</DropdownMenuShortcut>
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
        </>
      )}
      {touchPrecision && (
        <>
          <DropdownMenuLabel>Touch preview</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={touchPrecision.value}
            onValueChange={(value) =>
              touchPrecision.onChange(value as 'direct' | 'crosshair' | 'magnifier')
            }
          >
            <DropdownMenuRadioItem value="direct">Normal touch</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="crosshair">Crosshair preview</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="magnifier">Magnifier preview</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </>
      )}
      {pickGroups && (
        <>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger
              data-testid="pickable-submenu"
              {...explain(pickGroups.explainId, { title: 'Pickable' })}
            >
              Pickable
              <DiffersMark on={groupsOff} />
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-48">
              {pickGroups.groups.map((group) => {
                const off = excluded.includes(group.id)
                return (
                  <DropdownMenuCheckboxItem
                    key={group.id}
                    checked={!off}
                    data-pick-group={group.id}
                    onSelect={keepOpen}
                    onCheckedChange={(checked) => pickGroups.onGroup(group.id, checked === true)}
                  >
                    {group.label}
                    <DiffersMark on={off} />
                  </DropdownMenuCheckboxItem>
                )
              })}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
        </>
      )}
      {switches.map(
        (row) =>
          row.option && (
            <DropdownMenuCheckboxItem
              key={row.key}
              checked={row.option.on}
              disabled={row.option.disabled || row.disabled}
              data-testid={row.testId}
              {...explain(
                row.explainId,
                {
                  title: row.label,
                  on: row.option.on,
                  disabledReason:
                    row.option.disabled || row.disabled ? row.disabledReason : undefined,
                },
                row.title,
              )}
              onSelect={keepOpen}
              onCheckedChange={(checked) => row.option?.onChange(checked === true)}
            >
              {row.label}
              <DiffersMark on={row.differs} />
            </DropdownMenuCheckboxItem>
          ),
      )}
      {footnote}
      {onReset && <DropdownMenuSeparator />}
      {onReset && (
        <DropdownMenuItem
          data-testid="reset-selection-options"
          onSelect={(event) => {
            event.preventDefault()
            onReset?.()
          }}
        >
          Reset selection options
        </DropdownMenuItem>
      )}
    </>
  )
}
