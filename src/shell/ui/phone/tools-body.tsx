/**
 * A ribbon tab for a finger (PT3; the phone's Tools sheet and the narrow tablet's collapsed
 * ribbon): each group a heading over a grid of buttons with their icon and full label (a
 * split button runs its command, its chevron opens the variants in place, as a menu button does),
 * and its list-only entries as rows, so every
 * command of the tab is reached without a hover or a second menu. A disabled one says why when it
 * is tapped. A command calls `onCommand` after it ran; a toggle does not.
 */
import { Check, ChevronDown } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useId, useState } from 'react'
import { cn } from '../../../ui/lib/utils'
import { splitButtonItem, toolbarMenuLabel } from '../../../ui/toolbar-split-button'
import { liveActionState, useLiveActionState, useLivePressed } from '../../actions/live-disabled'
import { splitMenuSections, type ToolbarItem } from '../../actions/registry'
import {
  listBesideButtons,
  type RibbonButtonEntry,
  type RibbonGroupModel,
  type RibbonListRow,
  type RibbonListSection,
  type RibbonTabModel,
} from '../../actions/ribbon-places'
import { type LentRibbon, ribbonGroupKey } from '../ribbon/contracts'
import { ribbonButtonLabel, ribbonIcon, useSplitLastUsed } from '../ribbon/ribbon-button'
import './phone.css'

/** What Search reveals on the tab: a list-only entry's group opens its rows. */
export interface ToolsReveal {
  group: string
  serial: number
}

const NO_REASON = 'Not available right now.'
/** A group's list-only rows show at once up to this many; more wait behind More. */
const ROWS_SHOWN = 4

const entryKey = (entry: RibbonButtonEntry) =>
  entry.kind === 'item' ? entry.item.id : `menu:${entry.menu}`

const isSwitch = (row: RibbonListRow) =>
  row.checked !== undefined && !row.checkedFromButton && !row.startsTool

/**
 * The buttons of a group that are switches: checked in its list by the action itself. A pressed
 * tool's button is a command (its check is only the button's state).
 */
export function toggleIds(group: Pick<RibbonGroupModel, 'list'>): ReadonlySet<string> {
  return new Set(
    group.list.flatMap((section) => section.rows.filter(isSwitch).map((row) => row.id)),
  )
}

export function ToolsBody({
  tab,
  content,
  reveal,
  onCommand,
}: {
  tab: RibbonTabModel
  content?: LentRibbon['groupContent']
  reveal?: ToolsReveal | null
  onCommand: () => void
}) {
  return (
    <div className="tools-body" key={tab.id}>
      {tab.groups.map((group) => {
        const lent = content?.[ribbonGroupKey(tab.id, group.id)]
        if (!group.buttons.length && !group.list.length && lent === undefined) return null
        return (
          <ToolGroup
            key={group.id}
            group={group}
            content={lent}
            reveal={reveal?.group === group.id ? reveal.serial : undefined}
            onCommand={onCommand}
          />
        )
      })}
    </div>
  )
}

function ToolGroup({
  group,
  content,
  reveal,
  onCommand,
}: {
  group: RibbonGroupModel
  content?: ReactNode
  reveal?: number
  onCommand: () => void
}) {
  const heading = useId()
  // One thing is open in place at a time: a menu button's entries or a disabled button's reason.
  const [open, setOpen] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    if (reveal !== undefined) setMore(true)
  }, [reveal])
  const toggles = toggleIds(group)
  const list = group.buttons.length ? listBesideButtons(group.list) : group.list
  const count = list.reduce((sum, section) => sum + section.rows.length, 0)
  const folds = group.buttons.length > 0 && count > ROWS_SHOWN
  const flip = (key: string) => setOpen((now) => (now === key ? null : key))
  return (
    <section className="tools-group" aria-labelledby={heading} data-ribbon-group={group.id}>
      <h3 id={heading}>{group.label}</h3>
      {group.buttons.length > 0 && (
        <div className="tools-grid">
          {group.buttons.map((entry) => {
            const key = entryKey(entry)
            const props = { open: open === key, onOpen: () => flip(key), onCommand }
            return entry.kind === 'item' ? (
              <ItemTile
                key={key}
                item={entry.item}
                toggle={toggles.has(entry.item.id)}
                {...props}
              />
            ) : (
              <MenuTile
                key={key}
                entry={entry}
                toggles={toggles}
                {...props}
                explains={open === `${key}:reason`}
                onExplain={() => flip(`${key}:reason`)}
              />
            )
          })}
        </div>
      )}
      {content !== undefined && <div className="tools-content">{content}</div>}
      {folds && (
        <button
          type="button"
          className="tools-more"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          {more ? 'Fewer' : `More ${group.label}`}
          <span className="tools-more-count">{!more && count}</span>
          <ChevronDown aria-hidden />
        </button>
      )}
      {count > 0 && (!folds || more) && <Rows sections={list} onCommand={onCommand} />}
    </section>
  )
}

interface TileProps {
  open: boolean
  onOpen: () => void
  onCommand: () => void
}

function ItemTile({
  item,
  toggle,
  open,
  onOpen,
  onCommand,
  chevron,
}: TileProps & {
  item: ToolbarItem
  toggle: boolean
  /** A split button's second part, over the tile's corner. */
  chevron?: ReactNode
}) {
  const live = useLiveActionState(item)
  const pressed = useLivePressed(item)
  const reason = useId()
  const explains = open && live.disabled
  const tile = (
    <button
      type="button"
      className="tools-tile"
      data-ribbon-button={item.id}
      data-ribbon-action={item.id}
      data-tone={item.tone}
      aria-label={item.label}
      aria-pressed={pressed}
      aria-disabled={live.disabled || undefined}
      aria-describedby={explains ? reason : undefined}
      onClick={() => {
        if (liveActionState(item).disabled) return onOpen()
        item.run()
        if (!toggle) onCommand()
      }}
    >
      <TileIcon icon={item.icon} attention={!!item.attention} />
      <span className="tools-tile-label">{ribbonButtonLabel(item.text ?? item.label)}</span>
    </button>
  )
  return (
    <>
      {chevron ? (
        <div className="tools-split">
          {tile}
          {chevron}
        </div>
      ) : (
        tile
      )}
      {explains && (
        <p id={reason} role="status" className="tools-reason">
          <b>{ribbonButtonLabel(item.label)}</b> {live.disabledReason ?? NO_REASON}
        </p>
      )}
    </>
  )
}

function TileIcon({ icon, attention }: { icon: unknown; attention?: boolean }) {
  return (
    <span className="tools-tile-icon">
      {ribbonIcon(icon, 24)}
      {attention && <span className="tools-attention" aria-hidden />}
    </span>
  )
}

/**
 * A split button runs what the desktop's main part runs (the pressed, last used or first variant),
 * with its chevron opening the variants under it; a menu button's whole tile opens its entries.
 */
function MenuTile({
  entry,
  toggles,
  open,
  onOpen,
  explains,
  onExplain,
  onCommand,
}: TileProps & {
  entry: Extract<RibbonButtonEntry, { kind: 'menu' }>
  toggles: ReadonlySet<string>
  /** The disabled command's reason shows. */
  explains: boolean
  onExplain: () => void
}) {
  const panel = useId()
  const [lastUsed, remember] = useSplitLastUsed(entry.menu, entry.items)
  const { button } = entry
  const shown = splitButtonItem(entry.items, button ? null : lastUsed)
  if (!shown) return null
  const label = ribbonButtonLabel(button?.label ?? shown.text ?? shown.label)
  const isToggle = (item: ToolbarItem) => item.menuRow?.role === 'checkbox' || toggles.has(item.id)
  const remembering = (item: ToolbarItem): ToolbarItem =>
    button || item.menuRow?.role === 'checkbox'
      ? item
      : {
          ...item,
          run: () => {
            remember(item.id)
            item.run()
          },
        }
  const opens = {
    'aria-expanded': open,
    'aria-controls': open ? panel : undefined,
    onClick: onOpen,
  }
  return (
    <>
      {button ? (
        <button
          type="button"
          className="tools-tile"
          data-ribbon-button={button.id}
          data-active={entry.items.some((item) => item.pressed) || undefined}
          {...opens}
        >
          <TileIcon icon={button.icon ?? shown.icon} />
          <span className="tools-tile-label">
            {label}
            <ChevronDown aria-hidden />
          </span>
        </button>
      ) : (
        <ItemTile
          item={remembering(shown)}
          toggle={isToggle(shown)}
          open={explains}
          onOpen={onExplain}
          onCommand={onCommand}
          chevron={
            <button
              type="button"
              className="tools-split-more"
              data-ribbon-button={`${entry.menu}:variants`}
              aria-label={toolbarMenuLabel(entry.menu, entry.items)}
              {...opens}
            >
              <ChevronDown aria-hidden />
            </button>
          }
        />
      )}
      {open && (
        <div id={panel} role="group" aria-label={label} className="tools-variants tools-rows">
          {splitMenuSections(entry.items).map((section, index) => (
            <Fragment key={section.title ?? `section-${index}`}>
              {section.title && <h4>{section.title}</h4>}
              {section.items.map((item) => (
                <VariantRow
                  key={item.id}
                  item={remembering(item)}
                  toggle={isToggle(item)}
                  onCommand={onCommand}
                />
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </>
  )
}

function VariantRow({
  item,
  toggle,
  onCommand,
}: {
  item: ToolbarItem
  toggle: boolean
  onCommand: () => void
}) {
  const pressed = useLivePressed(item)
  return (
    <Row
      row={{
        id: item.id,
        label: item.menuRow?.label ?? item.label,
        icon: item.icon,
        disabled: item.disabled,
        ...(item.disabledReason ? { disabledReason: item.disabledReason } : {}),
        ...(item.liveDisabled ? { liveDisabled: item.liveDisabled } : {}),
        ...(pressed !== undefined ? { checked: pressed } : {}),
        run: item.run,
      }}
      toggle={toggle}
      onCommand={onCommand}
    />
  )
}

/** The list-only entries, by section; a submenu of the desktop's list is a section here. */
function Rows({
  sections,
  onCommand,
}: {
  sections: readonly RibbonListSection[]
  onCommand: () => void
}) {
  return (
    <div className="tools-rows">
      {sections.map((section, index) => (
        <Fragment key={section.title ?? `section-${index}`}>
          {section.title && <h4>{section.title}</h4>}
          {section.rows.map((row) => (
            <Row key={row.id} row={row} toggle={isSwitch(row)} onCommand={onCommand} />
          ))}
        </Fragment>
      ))}
    </div>
  )
}

function Row({
  row: value,
  toggle,
  onCommand,
}: {
  row: Omit<RibbonListRow, 'button' | 'shortcut'>
  toggle: boolean
  onCommand: () => void
}) {
  const row = useLiveActionState(value)
  return (
    <button
      type="button"
      className="tools-row"
      data-ribbon-row={row.id}
      data-ribbon-action={row.id}
      aria-pressed={row.checked}
      aria-disabled={row.disabled || undefined}
      onClick={() => {
        if (liveActionState(value).disabled) return
        value.run()
        if (!toggle) onCommand()
      }}
    >
      <span className="tools-row-icon">{ribbonIcon(row.icon, 20)}</span>
      <span className="tools-row-text">
        {row.label}
        {row.disabled && <small>{row.disabledReason ?? NO_REASON}</small>}
      </span>
      {row.checked && (
        <span className={cn('tools-row-check')}>
          <Check aria-hidden />
        </span>
      )}
    </button>
  )
}
