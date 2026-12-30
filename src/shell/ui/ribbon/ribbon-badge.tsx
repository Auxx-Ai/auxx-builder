import { Kbd, KbdGroup } from '../../../ui/components/kbd'
import { cn } from '../../../ui/lib/utils'
import { shortcutKey } from '../menu-labels'

/**
 * A ribbon button's chord drawn on the button: the action bar's key chip (`ActionBarButton`'s
 * `barKey`), in the button's own ink.
 */

/** What a button's badge shows of its `ToolbarItem.shortcut`. */
export interface RibbonBadgeKeys {
  /**
   * The keys of the first alternative (`CO or CC` shows `CO`), split on spaces as `ShortcutKeys`
   * splits them: `⌘/Ctrl` and `Alt` draw as the platform's modifier, the rest as written (`WA`,
   * `⌘Z`, `Ctrl+Z`).
   */
  parts: readonly string[]
  /**
   * A two-letter (or digit) chord in lowercase, the typed-chord highlight's hook: the canvas letter
   * keys mark the badges whose chord starts with what was typed.
   */
  chord?: string
}

/** The keys a button's badge shows, or null when the button has no chord. */
export function ribbonBadgeKeys(shortcut: string | undefined): RibbonBadgeKeys | null {
  const first = shortcut?.split(' or ')[0]?.trim()
  if (!first) return null
  const parts = first.split(' ').filter(Boolean)
  const chord =
    parts.length === 1 && /^[a-z0-9]{2}$/i.test(parts[0]) ? parts[0].toLowerCase() : undefined
  return chord ? { parts, chord } : { parts }
}

/**
 * The badge: `KbdGroup variant="inline" size="xs"`, a faint ring and monospaced letters in the
 * button's `currentColor`, so it follows pressed (blue), disabled (faded) and the amber contextual
 * body. A two-letter chord carries `data-badge-chord` and its first letter in `data-badge-lead`,
 * for the typed-chord rules in `ribbon.css`.
 */
export function RibbonBadge({ keys, className }: { keys: RibbonBadgeKeys; className?: string }) {
  const [first] = keys.parts
  return (
    <KbdGroup
      variant="inline"
      size="xs"
      aria-hidden
      data-ribbon-badge=""
      data-badge-chord={keys.chord}
      className={cn('shrink-0 tracking-wide [&_svg]:size-2.5!', className)}
    >
      {keys.chord ? (
        <Kbd>
          <span data-badge-lead="">{first[0]}</span>
          {first.slice(1)}
        </Kbd>
      ) : (
        keys.parts.map(shortcutKey)
      )}
    </KbdGroup>
  )
}
