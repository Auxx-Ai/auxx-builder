/**
 * The "@" picker of the Agent panel's composer (in-app agent plan): typing "@" (or the composer's @
 * button) lists the project's documents and the focused app's sheets, markups, conditions, records
 * or estimate lines; the words typed after "@" narrow it; ↑ ↓ move, Enter or Tab picks, Escape
 * closes. A pick writes "@Name " into the text and adds a mention chip.
 */
import { cn } from '../../ui/lib/utils'
import type { AgentMention, AgentMentionKind } from './context'

/** The "@" being typed before the caret: its position and the text after it; null: none. */
export function mentionQuery(text: string, caret: number): { at: number; query: string } | null {
  const before = text.slice(0, caret)
  const match = /(?:^|\s)@([^\s@]{0,40})$/.exec(before)
  if (!match) return null
  return { at: caret - match[1]!.length - 1, query: match[1]! }
}

/** The text after picking `label` for the "@" at `at` (up to `caret`), and the new caret. */
export function applyMention(
  text: string,
  at: number,
  caret: number,
  label: string,
): { text: string; caret: number } {
  const insert = `@${label} `
  return { text: text.slice(0, at) + insert + text.slice(caret), caret: at + insert.length }
}

const KIND_LABEL: Readonly<Record<AgentMentionKind, string>> = {
  document: 'Document',
  sheet: 'Sheet',
  view: 'View',
  markup: 'Markup',
  condition: 'Condition',
  record: 'Item',
  'estimate-line': 'Line',
}

export function AgentMentionPicker({
  candidates,
  active,
  onActiveChange,
  onPick,
}: {
  candidates: readonly AgentMention[]
  active: number
  onActiveChange: (index: number) => void
  onPick: (mention: AgentMention) => void
}) {
  return (
    <div
      role="listbox"
      aria-label="Mention"
      data-agent-mentions=""
      className="absolute right-2 bottom-full left-2 z-10 mb-1 max-h-64 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {candidates.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing matches</p>
      ) : (
        candidates.map((mention, index) => (
          <div
            key={`${mention.kind}:${mention.id}`}
            role="option"
            aria-selected={index === active}
            data-agent-mention={mention.kind}
            className={cn(
              'flex cursor-default items-baseline gap-2 rounded-sm px-2 py-1 text-sm',
              index === active && 'bg-accent text-accent-foreground',
            )}
            onPointerMove={() => onActiveChange(index)}
            // Keep the focus (and the caret) in the composer.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onPick(mention)}
          >
            <span className="min-w-0 flex-1 truncate">{mention.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {mention.detail ?? KIND_LABEL[mention.kind]}
            </span>
          </div>
        ))
      )}
    </div>
  )
}
