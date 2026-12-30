import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { commandFilter } from '../../shell/command-line/rank'
import { liveActionState, useLiveActionState } from '../../shell/actions/live-disabled'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '../../ui/components/command'
import { CommandPlace } from '../../shell/ui/application-menu'
import { type SearchPlace, searchPlaceKeywords } from '../../shell/ui/ribbon/ribbon-reveal'
import { useDeviceLayout } from '../../ui/lib/device-layout'
import { seedFind } from '../tools/text'
import { PDF_MENUS, type PdfMenuCommand } from './actions'

/**
 * The command search's content (⌘/Ctrl K): every menu command by menu, searchable. The design
 * app's `InsertCommand` also lists insertable items; the PDF app has none in PDF-1.
 */
export function PdfCommandPalette({
  actions,
  invoke,
  place,
  initialText = '',
}: {
  actions: readonly PdfMenuCommand[]
  invoke: (action: PdfMenuCommand) => void
  /** The command's ribbon place (`CommandPaletteRenderArgs.place`). */
  place?: (action: PdfMenuCommand) => SearchPlace | undefined
  /** The text the search opens with (`CommandPaletteRenderArgs.initialText`). */
  initialText?: string
}) {
  const [query, setQuery] = useState(initialText)
  // The ranking shared with the command line at the cursor (R4); rows list their label first.
  const filter = useMemo(() => commandFilter(), [])
  // A phone and a tablet have no ⌘F: their one search button leads to the pages' text too.
  const handheld = useDeviceLayout() !== 'desktop'
  const find = handheld ? actions.find((action) => action.id === 'find') : undefined
  const typed = query.trim()
  return (
    <Command loop filter={filter}>
      <CommandInput
        placeholder="Search commands…"
        aria-label="Search commands"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>No command found</CommandEmpty>
        {PDF_MENUS.map((menu) => {
          const items = actions.filter((action) => action.menu === menu)
          return items.length ? (
            <CommandGroup key={menu} heading={menu}>
              {items.map((action) => (
                <LiveCommandItem
                  key={action.id}
                  action={action}
                  menu={menu}
                  invoke={invoke}
                  place={place}
                />
              ))}
            </CommandGroup>
          ) : null
        })}
        {find && typed && (
          <CommandGroup heading="Document" forceMount>
            <CommandItem
              forceMount
              value="find-in-document"
              onSelect={() => {
                seedFind(typed)
                invoke(find)
              }}
            >
              <Search aria-hidden />
              <span className="min-w-0 truncate">{`Find “${typed}” in the document`}</span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )
}

function LiveCommandItem({
  action: value,
  menu,
  invoke,
  place,
}: {
  action: PdfMenuCommand
  menu: string
  invoke: (action: PdfMenuCommand) => void
  place?: (action: PdfMenuCommand) => SearchPlace | undefined
}) {
  const action = useLiveActionState(value)
  return (
    <CommandItem
      value={`${menu} ${action.label}`}
      keywords={[action.label, menu, ...searchPlaceKeywords(place?.(action))]}
      disabled={action.disabled}
      onSelect={() => {
        const current = liveActionState(action)
        if (!current.disabled) invoke(current)
      }}
    >
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
      <CommandPlace place={place?.(action)} className="max-w-48 shrink-0" />
      {action.disabledReason && (
        <span className="truncate text-xs text-muted-foreground">{action.disabledReason}</span>
      )}
      {action.shortcut && <CommandShortcut>{action.shortcut}</CommandShortcut>}
    </CommandItem>
  )
}
