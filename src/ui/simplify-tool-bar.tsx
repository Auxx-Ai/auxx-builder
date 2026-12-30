/**
 * The short bar of Simplify's special tools, one for both apps and all four tools with a value: it
 * takes the action bar's place, as a modify tool's does. The title is the tool's; the description
 * says what Apply does ("Straightens 2 steps, removes 3 of 21 nodes · Area −106 SF · Perimeter
 * −19′-4″", a change in red); the options row holds the value field and the kept note; Cancel (Esc)
 * and Apply (↵) end it. Layout and input only: the caller holds the tool and its value, computes
 * the plan and draws the preview.
 *
 * The keys: the field takes the focus when the bar opens, and Esc and Enter there cancel and apply
 * (the apps' own key handlers leave a focused field alone). With the focus elsewhere, a capture
 * listener on the window takes them first where no earlier handler did.
 */
import { useEffect, useRef, useState } from 'react'
import { ownerWindow } from '../app-windows/owner'
import {
  SIMPLIFY_TOOLS,
  type SimplifyToolKey,
  type SimplifyToolSummary,
  simplifyToolWords,
} from '../editor/sketch/core/simplify-meta'
import type { ActionBarSplitMenuEntry } from '../shell/ui/action-bar-split-button'
import { ActionBarField } from '../shell/ui/action-bar-field'
import { EditorActionStatus } from '../shell/ui/editor-action-status'

/** A field, or a control that takes Enter itself: the window listener leaves its keys alone. */
const ownsKey = (target: EventTarget | null) => {
  const el = target as { closest?: (selector: string) => unknown; isContentEditable?: boolean }
  return (
    !!el?.isContentEditable ||
    (typeof el?.closest === 'function' &&
      !!el.closest('input, textarea, select, button, [role="menuitem"], [role="dialog"]'))
  )
}

/** The value field: the value as the app writes it, and its reading of typed text. */
export interface SimplifyToolValueField {
  /** The current value as text ("3′-0″", "2°"). */
  text: string
  /** Typed text to the value in the caller's units; null when it does not read. */
  parse(text: string): number | null
}

export interface SimplifyToolBarProps {
  tool: SimplifyToolKey
  summary: SimplifyToolSummary
  field: SimplifyToolValueField
  /** A typed value that reads (positive): the preview follows it. */
  onValue(value: number): void
  onCancel(): void
  onApply(): void
}

/** The ▾ menu's special tools after the safe Simplify (G7), each running `open(tool)`. */
export function simplifyToolMenuEntries(
  open: (tool: SimplifyToolKey) => void,
  disabledReason: string | null = null,
): ActionBarSplitMenuEntry[] {
  return SIMPLIFY_TOOLS.map((tool, index) => ({
    id: `simplify-${tool.id}`,
    label: tool.label,
    description: tool.description,
    ...(index === 0 ? { separator: true } : {}),
    disabledReason,
    run: () => open(tool.id),
  }))
}

export function SimplifyToolBar({
  tool,
  summary,
  field,
  onValue,
  onCancel,
  onApply,
}: SimplifyToolBarProps) {
  const words = simplifyToolWords(tool)
  const [draft, setDraft] = useState(field.text)
  const parsed = field.parse(draft)
  const invalid = parsed === null || !(parsed > 0)
  const input = useRef<HTMLInputElement>(null)
  // The field takes the focus, its text selected, when the bar opens.
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const apply = () => {
    if (summary.count) onApply()
  }
  const ends = useRef({ apply, onCancel })
  ends.current = { apply, onCancel }
  useEffect(() => {
    const view = ownerWindow(input.current)
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Enter') return
      if (event.defaultPrevented || ownsKey(event.target)) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') ends.current.onCancel()
      else ends.current.apply()
    }
    view.addEventListener('keydown', key, true)
    return () => view.removeEventListener('keydown', key, true)
  }, [])
  return (
    <EditorActionStatus
      aria-label={words.title}
      className="simplify-tool-status"
      rootProps={{ 'data-simplify-tool': tool } as never}
      title={words.title}
      description={
        <span data-simplify-tool-summary>
          {summary.lead}
          {summary.parts.map((part) => (
            <span
              key={part.text}
              className={part.changed ? 'text-red-600 dark:text-red-400' : undefined}
              data-simplify-change={part.changed ? 'changed' : 'unchanged'}
            >
              {' · '}
              {part.text}
            </span>
          ))}
        </span>
      }
      options={
        <div className="editor-action-status-group" role="group" aria-label={words.title}>
          <ActionBarField label={words.valueLabel}>
            <input
              ref={input}
              className="h-6 w-24 rounded-md border bg-background px-1.5 text-xs tabular-nums aria-invalid:border-destructive"
              aria-label={words.valueLabel ?? words.title}
              aria-invalid={invalid || undefined}
              data-simplify-tool-value
              value={draft}
              onChange={(event) => {
                const text = event.target.value
                setDraft(text)
                const value = field.parse(text)
                if (value !== null && value > 0) onValue(value)
              }}
              onBlur={() => {
                if (!invalid) setDraft(field.text)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  onCancel()
                } else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                  event.preventDefault()
                  event.stopPropagation()
                  apply()
                }
              }}
            />
          </ActionBarField>
          {summary.kept && (
            <span
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
              data-simplify-kept-note
            >
              <span aria-hidden className="size-2 rounded-full bg-amber-500" />
              {summary.kept}
            </span>
          )}
        </div>
      }
      cancel={{ label: `Cancel ${words.title.toLowerCase()}`, text: 'Cancel', onClick: onCancel }}
      accept={{
        label: `Apply ${words.title.toLowerCase()}`,
        text: 'Apply',
        onClick: apply,
        ...(summary.count ? {} : { disabledReason: 'Nothing to change at this value' }),
      }}
    />
  )
}

/** Square corners' field: degrees ("2°"), the value in radians. */
export function simplifyAngleField(radians: number): SimplifyToolValueField {
  return {
    text: `${Number(((radians * 180) / Math.PI).toFixed(2))}°`,
    parse: (text) => {
      const degrees = Number(text.trim().replace(/°$/, '').trim())
      return text.trim() && Number.isFinite(degrees) ? (degrees * Math.PI) / 180 : null
    },
  }
}
