/**
 * One line of the Keyboard page, on the Preferences row (`SettingsRow`): the command's name over
 * its caption (*Builder & PDF* on a linked row, KB2), the 💻 This device chip while it has keys on
 * this device only (KB12), the `OverrideDot` (filled once changed, ↺ resets the row), the shortcut
 * chips (`ShortcutEditor`), the 🔗 join on a split side and the ⋯ menu: Use different keys on this
 * device (Use account keys with an override), Reset to default, Set separately per app on a linked
 * row. A reserved row (KB6) has no controls. Keys not in effect are listed under the row (*Not
 * applied: ⌘⇧E is now Projects'*).
 */
import { Cloud, Laptop, Link2, RotateCcw, Split } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../../ui/components/button'
import { IconButton } from '../../../../ui/components/icon-button'
import { OverrideDot } from '../../../../ui/components/override-dot'
import { Popover, PopoverContent, PopoverTrigger } from '../../../../ui/components/popover'
import { RowMenu, type RowMenuEntry } from '../../../../ui/row-menu'
import { formatBinding } from '../../../actions/keys'
import {
  clearDeviceOverride,
  joinRow,
  type KeyboardRow,
  keyboardRow,
  resetRow,
  setDeviceOverride,
  splitRow,
} from '../../../keyboard/editing'
import { SettingsRow } from '../preference-row'
import { notAppliedText, rowCaption } from './model'
import { ShortcutEditor } from './shortcut-editor'
import type { KeyboardData } from './use-keyboard'

const CLOSE_DELAY_MS = 150

/** The 💻 This device chip of a keyboard row (KB12), naming the account's keys. */
function KeyboardDeviceChip({
  data,
  row,
  signedIn,
}: {
  data: KeyboardData
  row: KeyboardRow
  signedIn: boolean
}) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = () => {
    window.clearTimeout(timer.current)
    setOpen(true)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS)
  }
  const without = clearDeviceOverride(data.state, row.id)
  const base = keyboardRow(data.tables, without, row.id)?.desired ?? []
  const text = base.length ? base.map((binding) => formatBinding(binding)).join(', ') : 'none'
  const source = signedIn ? 'Your account' : 'Saved on this device'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-5 shrink-0 items-center gap-1 rounded-full border border-info/40 bg-info/10 px-1.5 text-[11px] font-medium text-info outline-none hover:bg-info/20 focus-visible:border-info"
          aria-label={`${row.label}: this device only. ${source}: ${text}`}
          data-testid={`keyboard-device-chip-${row.id}`}
          onPointerEnter={show}
          onPointerLeave={hide}
        >
          <Laptop className="size-3" aria-hidden />
          This device
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-64 gap-2 p-3"
        onPointerEnter={show}
        onPointerLeave={hide}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <p className="text-xs text-muted-foreground">
          Used on this device only. {source}: <span className="text-foreground">{text}</span>
        </p>
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => {
            setOpen(false)
            data.write(clearDeviceOverride(data.state, row.id))
          }}
        >
          {signedIn ? 'Use account keys' : 'Use saved keys'}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

export function KeyboardRowView({
  data,
  row,
  signedIn,
  caption,
}: {
  data: KeyboardData
  row: KeyboardRow
  signedIn: boolean
  /** In place of the row's own caption (the Overrides page names the page). */
  caption?: string
}) {
  const { tables, state, write } = data
  const reset = () => write(resetRow(tables, state, row.id))
  const command = row.command
  const entries: RowMenuEntry[] = [
    ...(row.overridden
      ? [
          {
            label: signedIn ? 'Use account keys' : 'Use saved keys',
            icon: <Cloud />,
            onSelect: () => write(clearDeviceOverride(state, row.id)),
          },
        ]
      : signedIn
        ? [
            {
              label: 'Use different keys on this device',
              icon: <Laptop />,
              onSelect: () => write(setDeviceOverride(tables, state, row.id)),
            },
          ]
        : []),
    {
      label: 'Reset to default',
      icon: <RotateCcw />,
      reason: row.changed || row.overridden ? undefined : 'Already the default',
      onSelect: reset,
    },
    ...(row.linked && command
      ? [
          {
            label: 'Set separately per app',
            icon: <Split />,
            onSelect: () => write(splitRow(tables, state, command)),
          },
        ]
      : []),
  ]
  const changed = row.changed || row.overridden
  return (
    <SettingsRow
      rowId={row.id}
      testId={`keyboard-row-${row.id}`}
      label={row.label}
      caption={caption ?? rowCaption(row)}
      description={
        row.notApplied.length > 0 ? (
          <span className="text-destructive" data-testid="keyboard-not-applied">
            Not applied: {row.notApplied.map((entry) => notAppliedText(entry, tables)).join('; ')}
          </span>
        ) : undefined
      }
      deviceChip={
        row.overridden ? <KeyboardDeviceChip data={data} row={row} signedIn={signedIn} /> : null
      }
      dot={
        row.reserved ? undefined : (
          <OverrideDot
            state={changed ? 'all' : 'none'}
            label={row.label}
            from="default"
            tooltip={changed ? 'Changed. Click to reset to the default.' : 'Default'}
            onReset={reset}
          />
        )
      }
      control={
        <div className="flex items-center gap-1">
          <ShortcutEditor data={data} row={row} />
          {row.split && command && (
            <IconButton
              size="icon-xs"
              label={`Use one ${row.label} for every app`}
              tooltip="Join: every app takes the Builder’s keys"
              data-testid={`keyboard-join-${row.id}`}
              onClick={() => write(joinRow(tables, state, command))}
            >
              <Link2 />
            </IconButton>
          )}
        </div>
      }
      menu={row.reserved ? undefined : <RowMenu label={`${row.label} actions`} entries={entries} />}
    />
  )
}
