import { ArrowLeft, Check, ChevronRight, Redo2, RotateCw, Undo2, X } from 'lucide-react'
import { type HTMLAttributes, type ReactNode, useEffect, useRef } from 'react'
import { BarEntriesScopeProvider, useBarEntriesHost } from '../command-line/bar-entries-scope'
import type { BarCommandEntry } from '../command-line/contracts'
import { buttonEntry } from '../command-line/entry-kinds'
import { useActionBarSlots } from './action-bar-slots'
import { actionIcon } from '../../ui/colour-icons/action-icon'
import { IconButton, type IconButtonProps } from '../../ui/components/icon-button'
import { Kbd, KbdGroup } from '../../ui/components/kbd'
import { useTouchPointer } from '../../ui/lib/pointer-kind'
import { cn } from '../../ui/lib/utils'
import { usePhone } from '../../ui/lib/device-layout'
import { ToolbarScroll } from '../../ui/toolbar-scroll'
import { PhoneActionBarContent, usePublishedBarHeight } from './action-bar-phone'
import { touchHint } from './touch-hint'

/** Cancel or Accept of an action bar. */
export interface ActionStatusEndAction {
  /** Accessible name, also the tooltip ("Cancel move", "Accept region sketch", …). */
  label: string
  onClick: () => void
  disabled?: boolean
  disabledReason?: string
  /** Visible text of the full variant (defaults to "Cancel" / "Accept"). */
  text?: string
  /**
   * The key shown in the tooltip. Absent: "Esc" for Cancel, "Enter" for Accept. Edit sessions pass
   * their own (Accept is ⌘/Ctrl Enter there, Cancel ⌘/Ctrl Delete) or null where
   * no key does it (Escape only steps back).
   */
  shortcut?: string | null
  /** An Accept whose slot goes with it, where nothing could slide into it; absent: `holdAccept`. */
  held?: false
}

/** Accept of an edit session (sketch sessions, object edit): `acceptOnEnter` in the shortcuts. */
export const SESSION_ACCEPT_SHORTCUT = '⌘/Ctrl Enter'

/** Cancel of an edit session (sketch, object, group; the hard cancel): `cancelOnDelete`. */
export const SESSION_CANCEL_SHORTCUT = '⌘/Ctrl Delete'

/** The Repeat switch of Align and Trim, in the model bar and the session bar (TU-LINE-4). */
export const REPEAT_TOOLTIP =
  'Repeat: stay in the tool for the next pair; off: end after one result'

/**
 * The Repeat switch of a PDF drawing tool: the same switch, worded for the items a drawing tool
 * saves.
 */
export const DRAWING_REPEAT_TOOLTIP =
  'Repeat: stay in the tool for the next item; off: end after one item'

/** The Single switch of Trim/Extend, beside Repeat (Trim/Extend Single). */
export const TRIM_SINGLE_TOOLTIP =
  'Trim or extend only the second pick to the first; the first stays unchanged'

/** The Multi switch of Trim/Extend, shown with Single on (Trim/Extend Multiple Elements). */
export const TRIM_MULTI_TOOLTIP =
  'Keep the boundary and trim or extend one element after another; Escape drops the boundary'

/** Session Undo or Redo of an action bar (sketch sessions and object edit only). */
export interface ActionStatusHistoryAction {
  /** Accessible name and tooltip ("Undo sketch edit", "Undo edit", …). */
  label: string
  onClick: () => void
  /** Nothing to undo/redo: shown disabled, never hidden. */
  disabled: boolean
}

/**
 * One of the four keys a running tool takes that a touch device does not have (touch and mobile):
 * Enter, Escape as a step back, Tab and Space.
 */
export type TouchKey = 'enter' | 'back' | 'next' | 'rotate'

/**
 * The touch keys a tool takes, in one step or at all (`HostedToolTraits.touch`):
 * - `enter`: Enter completes a step, shown as "Finish" or "Confirm"; null: it does not.
 * - `back`: Escape steps back one pick instead of cancelling.
 * - `next`: Tab cycles the candidates.
 * - `rotate`: Space turns what is being placed.
 */
export interface TouchKeys {
  enter: 'finish' | 'confirm' | null
  back: boolean
  next: boolean
  rotate: boolean
}

/** The touch keys of a bar: which ones, and what a tap does (what the key does, never a key event). */
export interface TouchKeyRowProps {
  keys: TouchKeys
  onKey: (key: TouchKey) => void
}

/** The keys in the row's order: the steps back and sideways first, the completing key last. */
const TOUCH_KEY_ORDER = ['back', 'next', 'rotate', 'enter'] as const satisfies readonly TouchKey[]

const TOUCH_KEY_LABELS: Record<TouchKey, string> = {
  back: 'Back',
  next: 'Next candidate',
  rotate: 'Rotate',
  enter: 'Finish',
}

/** The visible text of a touch key (also its accessible name): Enter is "Finish" or "Confirm". */
export const touchKeyLabel = (key: TouchKey, keys: TouchKeys): string =>
  key === 'enter' && keys.enter === 'confirm' ? 'Confirm' : TOUCH_KEY_LABELS[key]

/** The touch keys `keys` asks for, in the row's order. */
export const touchKeysShown = (keys: TouchKeys): TouchKey[] =>
  TOUCH_KEY_ORDER.filter((key) => !!keys[key])

const TOUCH_KEY_ICONS: Record<TouchKey, ReactNode> = {
  back: <ArrowLeft />,
  next: <ChevronRight />,
  rotate: <RotateCw />,
  enter: <Check />,
}

/**
 * One touch key as a bar button. It does not ask for touch mode itself: a bar that shows a key of
 * its own (Finish of the wall bar) decides with `useTouchPointer`, or renders a `TouchKeyRow`.
 * `label` replaces the key's text ("Finish", "Confirm", "Back", "Next", "Rotate").
 */
export function TouchKeyButton({
  touchKey,
  label,
  onClick,
  ...props
}: Omit<ActionBarButtonProps, 'label' | 'icon' | 'onClick'> & {
  touchKey: TouchKey
  label?: string
  onClick: () => void
}) {
  return (
    <ActionBarButton
      label={label ?? TOUCH_KEY_LABELS[touchKey]}
      icon={TOUCH_KEY_ICONS[touchKey]}
      data-touch-key={touchKey}
      // Completing a step reads as Accept does.
      className={cn('editor-touch-key', touchKey === 'enter' && 'editor-action-status-accept')}
      onClick={onClick}
      {...props}
    />
  )
}

/**
 * The touch keys of the running tool as a row of bar buttons, shown in touch mode only
 * (`useTouchPointer`); nothing with a mouse, or when the tool takes none of them in its step.
 * `EditorActionStatus` renders it before Cancel and Accept from its `touchKeys` prop.
 */
export function TouchKeyRow({ keys, onKey }: TouchKeyRowProps) {
  const touch = useTouchPointer()
  const shown = touchKeysShown(keys)
  if (!touch || !shown.length) return null
  return (
    <div className="editor-action-status-touch-keys" role="group" aria-label="Touch keys">
      {shown.map((key) => (
        <TouchKeyButton
          key={key}
          touchKey={key}
          label={touchKeyLabel(key, keys)}
          onClick={() => onKey(key)}
        />
      ))}
    </div>
  )
}

/**
 * Text of a bar button or mode item that collapses to icon-only on narrow bars. The text stays in
 * the accessibility tree (visually hidden), so accessible names never change with the width.
 */
export function ActionStatusText({ children }: { children: ReactNode }) {
  return <span className="editor-action-status-text">{children}</span>
}

export interface ActionBarButtonProps
  extends Omit<IconButtonProps, 'label' | 'size' | 'variant' | 'children' | 'wrap'> {
  /** Accessible name, tooltip and, unless `iconOnly` or `text` is given, the visible text. */
  label: string
  /** Visible text when it differs from the name. */
  text?: ReactNode
  /**
   * A command's colour icon id, drawn at `ACTION_BAR_ICON_SIZE` (CI3, CI6); or a generic control's
   * Lucide component or element (CI7: Undo, Redo, the ▾). See `actionIcon`.
   */
  icon?: unknown
  /** The icon alone (session Undo/Redo, draw order); the label stays the name and tooltip. */
  iconOnly?: boolean
  /** A switch or the running tool: shown pressed (`aria-pressed`); absent for a plain command. */
  pressed?: boolean
  /** The pressed look without being a switch (a split button's ▾ beside a pressed main part). */
  pressedLook?: boolean
  /**
   * The letter that clicks the button while its bar shows (the sketch bar keys, uppercased), or
   * several keys that run it, each a chip: shown after the text, in the tooltip and as
   * `aria-keyshortcuts`.
   */
  barKey?: string | readonly string[]
}

/** The size, in px, the action bar's buttons draw a command's colour icon at (CI4). */
export const ACTION_BAR_ICON_SIZE = 16

/**
 * The one button of the action bar: tool switchers, toggles, commands and session Undo/Redo all
 * render through it, so they share one size, one idle and pressed look and one tooltip. Idle is
 * `ghost`, pressed `secondary`; their colours inside the bar are the bar's tokens (`ui/theme.css`).
 * Text beside an icon collapses on narrow bars and stays the accessible name. Cancel and Accept are
 * not this button: they keep their red and green (`EndButton`).
 */
export function ActionBarButton({
  label,
  text,
  icon,
  iconOnly = false,
  pressed,
  pressedLook = pressed,
  disabledReason,
  barKey,
  ...props
}: ActionBarButtonProps) {
  const barKeys = typeof barKey === 'string' ? [barKey] : (barKey ?? [])
  return (
    <IconButton
      size={iconOnly ? 'icon-xs' : 'xs'}
      variant={pressedLook ? 'secondary' : 'ghost'}
      aria-pressed={pressed}
      data-pressed={pressedLook || undefined}
      aria-keyshortcuts={barKeys.join(' ') || undefined}
      label={label}
      disabledReason={disabledReason}
      shortcut={barKeys.join(' or ') || undefined}
      // A disabled button takes no pointer events: the span keeps the tooltip with its reason.
      wrap={!!disabledReason}
      {...props}
    >
      {actionIcon(icon, ACTION_BAR_ICON_SIZE)}
      {!iconOnly && <ActionStatusText>{text ?? label}</ActionStatusText>}
      {!iconOnly &&
        barKeys.map((key) => (
          <KbdGroup
            key={key}
            variant="inline"
            size="xs"
            className="editor-action-status-key"
            aria-hidden
          >
            <Kbd>{key}</Kbd>
          </KbdGroup>
        ))}
    </IconButton>
  )
}

/**
 * The full-width action bar under the top toolbar shared by every viewport action prompt, in one
 * or two rows. Row 1, the context row: the parent sessions as a breadcrumb, name and shortcut, the
 * step prompt (scrolls; an error replaces it; the snap label sits at its end), then the end actions
 * (session Undo/Redo, Cancel, Accept) of the innermost session. Row 2, the options row, only when
 * there is something in it: tool switchers, then the running tool's inputs. Buttons that do not
 * apply are not passed and so not rendered, except an Accept the bar showed before: it stays,
 * disabled, so Cancel keeps its place (`holdAccept`). Row 2 scrolls sideways with chevrons
 * (`ToolbarScroll`) when wider than the bar. A selection bar (nothing open, so no prompt and no end
 * actions) puts its `commands` in the context row after the name and stays one row. In touch mode
 * the running tool's touch keys (`touchKeys`: Back, Next, Rotate, Finish or Confirm) come first
 * among the end actions. A phone gets one block at the canvas's bottom (`PhoneActionBarContent`).
 */
export function EditorActionStatus({
  crumbs,
  title,
  description,
  error,
  snap,
  commands,
  end,
  modes,
  options,
  undo,
  redo,
  cancel,
  accept,
  touchKeys,
  compact = false,
  className,
  rootProps,
  'aria-label': label,
}: {
  /** Names of the open parent sessions, outermost first, shown before the title. */
  crumbs?: readonly ReactNode[]
  title: ReactNode
  description?: ReactNode
  /** Replaces the description while shown. */
  error?: ReactNode
  /** Snap label at the end of the description ("Endpoint", "Exact move", …). */
  snap?: ReactNode
  /** A selection bar's command buttons, in the context row after the title. */
  commands?: ReactNode
  /**
   * Segments at the end of the context row, after the prompt and before the end actions (the
   * estimate selection bar's New lines place and Showing only matches). They keep their place; the
   * prompt gives way first.
   */
  end?: ReactNode
  /** Tool switchers, at the start of the options row. */
  modes?: ReactNode
  /** The running tool's options and inputs, in the options row after `modes`. */
  options?: ReactNode
  undo?: ActionStatusHistoryAction
  redo?: ActionStatusHistoryAction
  cancel?: ActionStatusEndAction
  accept?: ActionStatusEndAction
  /**
   * The keys the running tool takes that a touch device lacks, shown in touch mode only
   * (`TouchKeyRow`). The bar's own Accept, Cancel, Confirm and Skip stay: pass only what they do
   * not already do.
   */
  touchKeys?: TouchKeyRowProps | null
  /** Icon-only Cancel/Accept for busy bars (the sketch sessions). */
  compact?: boolean
  className?: string
  /**
   * Extra attributes and handlers of the bar's root (the rich text format bar marks itself a
   * format region, `richTextFormatScopeProps`).
   */
  rootProps?: Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'role' | 'aria-label'>
  'aria-label': string
}) {
  const { selectionActions, touchActions, origin } = useActionBarSlots()
  // Accept keeps its slot once shown, so Cancel never slides into it (a double click on Place
  // would cancel the tool); the held one is drawn disabled and never offered to the command line.
  const heldAccept = useRef<HeldAccept | null>(null)
  heldAccept.current = holdAccept(heldAccept.current, label, accept)
  const acceptSlot = accept ?? heldAccept.current?.shown
  const hasEnd = !!(undo || redo || cancel || acceptSlot)
  const hasOptions = !!(modes || options)
  // The command line at the cursor: the bar is one owner; its field rows register with this scope
  // and its end actions follow them.
  const scope = useBarEntriesHost()
  const ends = useRef({ undo, redo, cancel, accept })
  ends.current = { undo, redo, cancel, accept }
  const endsKey = endEntriesKey(undo, redo, cancel, accept)
  useEffect(() => {
    scope.setTail(endEntries(ends))
  }, [scope, endsKey])
  // The Estimator's bars stand in a grid's overlay slot at a fixed height: no phone form there.
  const inGrid = !!className?.includes('estimate-selection-bar')
  const phone = usePhone() && !inGrid
  const touch = useTouchPointer()
  const bar = useRef<HTMLDivElement>(null)
  usePublishedBarHeight(bar, phone)
  const hint =
    typeof description === 'string' && touch && !inGrid ? touchHint(description) : description
  const endActions = hasEnd && (
    <>
      {undo && <HistoryButton action={undo} icon={<Undo2 />} />}
      {redo && <HistoryButton action={redo} icon={<Redo2 />} />}
      {cancel && (
        <EndButton
          action={cancel}
          kind="cancel"
          keyName="Esc"
          compact={compact && !phone}
          icon={<X />}
          fallback="Cancel"
        />
      )}
      {acceptSlot && (
        <EndButton
          action={acceptSlot}
          kind="accept"
          keyName="Enter"
          compact={compact && !phone}
          icon={<Check />}
          fallback="Accept"
        />
      )}
    </>
  )
  const crumbTrail = crumbs && crumbs.length > 0 && (
    <span className="editor-action-status-crumbs">
      {crumbs.map((crumb, index) => (
        <span key={index} className="editor-action-status-crumb">
          {crumb}
          <span aria-hidden="true" className="editor-action-status-crumb-separator">
            ›
          </span>
        </span>
      ))}
    </span>
  )
  if (phone)
    return (
      <BarEntriesScopeProvider value={scope}>
        <div
          {...rootProps}
          ref={bar}
          className={cn('editor-action-status phone-action-bar ri-signals', className)}
          role="region"
          aria-label={label}
        >
          <PhoneActionBarContent
            lead={origin}
            title={
              <>
                {crumbTrail}
                {title}
              </>
            }
            hint={
              (error || hint || snap) && (
                <>
                  {error ? (
                    <span role="alert" className="editor-action-status-error">
                      {error}
                    </span>
                  ) : (
                    hint
                  )}
                  {snap && (
                    <>
                      {' '}
                      <span className="editor-action-status-snap move-snap-label">{snap}</span>
                    </>
                  )}
                </>
              )
            }
            options={
              commands || modes || options || end || touchKeys?.keys.next ? (
                <>
                  {commands}
                  {modes}
                  {options}
                  {end}
                  {/* In words here: an arrow alone beside Finish says nothing. */}
                  {touchKeys?.keys.next && (
                    <TouchKeyButton touchKey="next" onClick={() => touchKeys.onKey('next')} />
                  )}
                </>
              ) : undefined
            }
            actions={
              <>
                {touchActions}
                {/* A running tool's own steps come first: its bar has no room for Move or Delete. */}
                {!touchKeys && (!hasEnd || !!commands) && selectionActions}
                {touchKeys && (
                  <TouchKeyRow {...touchKeys} keys={{ ...touchKeys.keys, next: false }} />
                )}
                {endActions}
              </>
            }
          />
        </div>
      </BarEntriesScopeProvider>
    )
  return (
    <BarEntriesScopeProvider value={scope}>
      <div
        {...rootProps}
        // `ri-signals`: the bar's colour icons draw Amber with signals.
        className={cn('editor-action-status ri-signals', compact && 'compact', className)}
        role="region"
        aria-label={label}
        data-rows={hasOptions ? '2' : '1'}
      >
        <div className="editor-action-status-row editor-action-status-context">
          {origin}
          {crumbTrail}
          <strong className="editor-action-status-title">{title}</strong>
          {/*
           * The commands scroll sideways like row 2, with a chevron at each end they can scroll
           *             to, rather than running off the bar's end.
           */}
          {(commands || selectionActions || touchActions) && (
            <ToolbarScroll
              className="editor-action-status-commands-scroll"
              contentClassName="editor-action-status-commands-content"
            >
              {commands && (
                <div className="editor-action-status-commands" role="group" aria-label="Commands">
                  {commands}
                </div>
              )}
              {touchActions}
              {selectionActions}
            </ToolbarScroll>
          )}
          {/*
           * The prompt gives way first: one line, cut with an ellipsis, its whole text in the
           *             tooltip.
           */}
          <div className="editor-action-status-description">
            {error ? (
              <span
                role="alert"
                className="editor-action-status-error editor-action-status-prompt"
                title={typeof error === 'string' ? error : undefined}
              >
                {error}
              </span>
            ) : (
              hint && (
                <span
                  className="editor-action-status-prompt"
                  title={typeof hint === 'string' ? hint : undefined}
                >
                  {hint}
                </span>
              )
            )}
            {snap && <span className="editor-action-status-snap move-snap-label">{snap}</span>}
          </div>
          {end}
          {/* The row asks for touch mode itself; a bar without end actions shows it alone. */}
          {touchKeys && !hasEnd && <TouchKeyRow {...touchKeys} />}
          {hasEnd && (
            <div className="editor-action-status-actions">
              {touchKeys && <TouchKeyRow {...touchKeys} />}
              {endActions}
            </div>
          )}
        </div>
        {hasOptions && (
          <div className="editor-action-status-row editor-action-status-options-row">
            {/*
             * Scrolls sideways like the top toolbar's tool row, with a chevron at each end it can
             *               scroll to.
             */}
            <ToolbarScroll contentClassName="editor-action-status-options-content">
              {modes && <div className="editor-action-status-modes">{modes}</div>}
              {options && <div className="editor-action-status-options">{options}</div>}
            </ToolbarScroll>
          </div>
        )}
      </div>
    </BarEntriesScopeProvider>
  )
}

/** The Accept a bar showed last (`label`: the bar's), held disabled while it has none. */
export interface HeldAccept {
  readonly label: string
  readonly shown: ActionStatusEndAction
}

/**
 * The Accept the bar `label` holds after this render: `accept` drawn disabled once it goes away,
 * until another bar (another label) takes the place, so the end actions keep their slots.
 */
export function holdAccept(
  held: HeldAccept | null,
  label: string,
  accept: ActionStatusEndAction | undefined,
): HeldAccept | null {
  if (accept) {
    if (accept.held === false) return null
    const { label: name, text, shortcut } = accept
    return {
      label,
      shown: {
        label: name,
        onClick: () => {},
        disabled: true,
        ...(text !== undefined ? { text } : {}),
        ...(shortcut !== undefined ? { shortcut } : {}),
      },
    }
  }
  return held?.label === label ? held : null
}

type EndActions = {
  undo?: ActionStatusHistoryAction | undefined
  redo?: ActionStatusHistoryAction | undefined
  cancel?: ActionStatusEndAction | undefined
  accept?: ActionStatusEndAction | undefined
}

/** What the end entries depend on (not the callbacks, read when pressed). */
const endEntriesKey = (
  ...actions: (ActionStatusHistoryAction | ActionStatusEndAction | undefined)[]
) =>
  actions
    .map((action) =>
      action
        ? `${action.label}|${'text' in action ? (action.text ?? '') : ''}|${action.disabled ? 1 : 0}|${'disabledReason' in action ? (action.disabledReason ?? '') : ''}`
        : '',
    )
    .join('#')

/**
 * The bar's end actions as command line entries: Undo, Redo, Cancel, Accept. Cancel and Accept are
 * found by their words whatever their text reads now ("Discard points", "Save count (3)"):
 * `cancel`, and `finish`, `accept`, `done`.
 */
export function endEntries(ends: { current: EndActions }): BarCommandEntry[] {
  const entry = (
    which: keyof EndActions,
    fallback: string,
    aliases: readonly string[],
  ): BarCommandEntry[] => {
    const action = ends.current[which]
    if (!action) return []
    const label = ('text' in action && action.text) || fallback
    const reason =
      ('disabledReason' in action && action.disabledReason) ||
      (action.disabled
        ? which === 'undo' || which === 'redo'
          ? `Nothing to ${fallback.toLowerCase()}`
          : 'Not available now'
        : undefined)
    return [
      buttonEntry({
        id: which,
        label,
        aliases: [...aliases, ...(action.label !== label ? [action.label] : [])].filter(
          (alias) => alias.toLowerCase() !== label.toLowerCase(),
        ),
        press: () => ends.current[which]?.onClick(),
        ...(reason ? { disabledReason: reason } : {}),
      }),
    ]
  }
  return [
    ...entry('undo', 'Undo', []),
    ...entry('redo', 'Redo', []),
    ...entry('cancel', 'Cancel', ['cancel']),
    ...entry('accept', 'Accept', ['finish', 'accept', 'done']),
  ]
}

function HistoryButton({ action, icon }: { action: ActionStatusHistoryAction; icon: ReactNode }) {
  return (
    <ActionBarButton
      iconOnly
      className="editor-action-status-history"
      label={action.label}
      icon={icon}
      disabled={action.disabled}
      onClick={action.onClick}
    />
  )
}

function EndButton({
  action,
  kind,
  keyName,
  compact,
  icon,
  fallback,
}: {
  action: ActionStatusEndAction
  kind: 'cancel' | 'accept'
  /** The default key; `action.shortcut` replaces it (null: none). */
  keyName: string
  compact: boolean
  icon: ReactNode
  fallback: string
}) {
  const shortcut = action.shortcut === undefined ? keyName : action.shortcut
  return (
    <IconButton
      shortcut={shortcut ?? undefined}
      size={compact ? 'icon-xs' : 'xs'}
      className={`editor-action-status-${kind}`}
      label={action.label}
      disabled={action.disabled || !!action.disabledReason}
      disabledReason={action.disabledReason}
      wrap={!!action.disabledReason}
      onClick={() => {
        if (!action.disabled && !action.disabledReason) action.onClick()
      }}
    >
      {icon}
      {!compact && <ActionStatusText>{action.text ?? fallback}</ActionStatusText>}
    </IconButton>
  )
}
