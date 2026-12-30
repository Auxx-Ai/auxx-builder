/**
 * The badge text field: literal text with badges in it, on the formula field's badge core. The host
 * gives the badges their meaning: `items` for the picker (grouped, with a sample value as the
 * secondary text) and `describe` for how a badge in the text looks (its name and kind, or unknown
 * with the reason, drawn destructive). `[`, Ctrl+Space or the Insert button open the picker
 * (`BadgePicker`, as the formula field's).
 *
 * Saving as the Builder's text fields did: `onChange` with every edit; `onCommit` on ⌘/Ctrl+Enter
 * (Enter when single-line) and when the focus leaves the field (its picker and the host's
 * `selectedBar` count as inside); Escape is `onCancel`.
 *
 * Design-free: it imports `src/ui` only. ProseMirror loads with `text-badge-editor.ts` at the
 * first field shown (a dynamic import); `preloadTextBadgeEditor` starts the load early.
 */
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Plus } from 'lucide-react'
import { createPortal } from 'react-dom'
import { isElement, isNode } from '../../app-windows/dom-guards'
import { Button } from '../components/button'
import { cn } from '../lib/utils'
import type { PickerReport } from './badge-core'
import { BadgePicker, useBadgePickerKeys } from './badge-picker'
import { FormulaBadge } from './formula-badge'
import type { FormulaTokenKind } from './formula-field-model'
import {
  type BadgeTextItem,
  type BadgeTextSegment,
  badgeTextGroups,
  badgeTextPlain,
} from './text-badge-model'
import type { TextBadge, TextBadgeEditorHandle, TextBadgeView } from './text-badge-editor'

export type { BadgeTextItem, BadgeTextSegment } from './text-badge-model'
export type { TextBadge } from './text-badge-editor'

const isEmpty = (segments: readonly BadgeTextSegment[]) =>
  segments.every((segment) => segment.kind === 'text' && !segment.text)

let loading: Promise<typeof import('./text-badge-editor')> | null = null

/** Starts loading the editor (ProseMirror) if it has not; resolves with its module. */
export function preloadTextBadgeEditor(): Promise<typeof import('./text-badge-editor')> {
  loading ??= import('./text-badge-editor').catch((error) => {
    loading = null
    throw error
  })
  return loading
}

/** How a badge in the text looks. */
export interface BadgeTextLook {
  name: string
  kind?: FormulaTokenKind
  /** Why the badge names nothing (shows it destructive, with this as the tooltip). */
  unknown?: string
  title?: string
}

/** What the host's bar for the selected badge may do. */
export interface SelectedBadge extends TextBadge {
  replace(badge: TextBadge): void
  remove(): void
}

export interface BadgeTextFieldProps {
  value: readonly BadgeTextSegment[]
  items: readonly BadgeTextItem[]
  describe(badge: TextBadge): BadgeTextLook
  /** Whether a pasted badge's key is one the host accepts (else it pastes as its label). */
  validBadge?(key: string): boolean
  onChange(segments: BadgeTextSegment[]): void
  onCommit?(segments: BadgeTextSegment[]): void
  onCancel?(): void
  label: string
  /** The Insert button's text (none: no button). */
  insertLabel?: string
  /** The picker list's accessible name. */
  pickerLabel?: string
  disabled?: boolean
  autoFocus?: boolean
  /** With `autoFocus`: the whole text selected, to type over it. */
  selectAll?: boolean
  /** Shown while the field is empty ("Mixed"). */
  placeholder?: string
  /** `inside`: the Insert button as a small + at the box's lower right; `below` (default): text. */
  insertPlacement?: 'below' | 'inside'
  singleLine?: boolean
  /** The look of the text box (the canvas editor sets the note's font, size and frame). */
  style?: CSSProperties
  /** More attributes of the editable element (`data-…`). */
  attributes?: Record<string, string>
  /** A bar under the field for the selected badge (formatting, Remove). */
  selectedBar?(badge: SelectedBadge): ReactNode
}

export function BadgeTextField(props: BadgeTextFieldProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<TextBadgeEditorHandle | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [ready, setReady] = useState(false)
  const [badges, setBadges] = useState<readonly TextBadgeView[]>([])
  const [picker, setPicker] = useState<PickerReport | null>(null)
  const closed = useRef(false)
  const [empty, setEmpty] = useState(() => isEmpty(props.value))
  const canPick = props.items.length > 0 && !props.disabled

  const commit = () => {
    const handle = handleRef.current
    if (handle && !closed.current) latest.current.onCommit?.(handle.segments())
  }

  useLayoutEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    closed.current = false
    // This run's own flag: `closed` is false again after StrictMode's remount, and two runs waiting
    // on the load would each put an editor in the field.
    let cancelled = false
    void preloadTextBadgeEditor().then((module) => {
      if (cancelled) return
      const now = latest.current
      handleRef.current = module.createTextBadgeEditor({
        mount,
        segments: now.value,
        label: now.label,
        disabled: now.disabled,
        singleLine: now.singleLine,
        autoFocus: now.autoFocus,
        selectAll: now.selectAll,
        picker: now.items.length > 0 && !now.disabled,
        attributes: now.attributes,
        validBadge: (key) => latest.current.validBadge?.(key) ?? true,
        onChange: (segments) => {
          setEmpty(isEmpty(segments))
          latest.current.onChange(segments)
        },
        onEnter: () => {
          commit()
          return true
        },
        onEscape: () => {
          if (!latest.current.onCancel) return false
          latest.current.onCancel()
          return true
        },
        onPicker: (report) => {
          setPicker(report)
          setActiveRef.current(0)
        },
        onPickerKey: (key) => pickerKeyRef.current(key),
        onBadges: setBadges,
      })
      setReady(true)
    })
    return () => {
      cancelled = true
      closed.current = true
      handleRef.current?.destroy()
      handleRef.current = null
    }
    // The editor lives as long as the field; its callbacks read `latest`.
  }, [])

  // The value changed outside (a host's reset, an undo): the editor follows.
  const valueKey = JSON.stringify(props.value)
  useEffect(() => {
    handleRef.current?.setSegments(props.value)
    if (handleRef.current) setEmpty(isEmpty(handleRef.current.segments()))
  }, [valueKey, ready])

  useEffect(() => {
    handleRef.current?.update({
      disabled: props.disabled,
      label: props.label,
      picker: canPick,
      singleLine: props.singleLine,
    })
  }, [props.disabled, props.label, canPick, props.singleLine, ready])

  // --- The picker ---
  const groups = useMemo(
    () => (picker ? badgeTextGroups(props.items, picker.query) : []),
    [picker, props.items],
  )
  const rows = useMemo(() => groups.flatMap((group) => group.items), [groups])
  const choose = (index: number) => {
    const item = rows[index]
    if (item) handleRef.current?.insert([{ kind: 'badge', key: item.key, label: item.label }])
  }
  const keys = useBadgePickerKeys(rows.length, choose)
  const pickerKeyRef = useRef(keys.onKey)
  pickerKeyRef.current = keys.onKey
  const setActiveRef = useRef(keys.setActive)
  setActiveRef.current = keys.setActive

  const badgeOf = (badge: TextBadgeView) => {
    const look = props.describe(badge)
    return (
      <FormulaBadge
        name={look.name}
        kind={look.kind}
        unknown={look.unknown}
        title={look.title}
        selected={badge.selected}
      />
    )
  }
  const selected = badges.find((badge) => badge.selected)
  const inside = props.insertPlacement === 'inside'
  const togglePicker = () => {
    const handle = handleRef.current
    if (!handle) return
    if (picker) handle.closePicker()
    else handle.openPicker()
  }

  return (
    <div
      ref={rootRef}
      className="relative flex flex-col gap-1"
      onKeyDown={(event) => event.stopPropagation()}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (isNode(next) && rootRef.current?.contains(next)) return
        if (isElement(next) && next.closest('[data-formula-picker]')) return
        const mount = mountRef.current
        if (!mount?.isConnected || mount.closest('[data-overlay-closed]')) return
        commit()
      }}
    >
      <div
        className={cn(
          'relative min-h-8 rounded border p-1 focus-within:border-info',
          inside && 'pe-7',
          props.disabled && 'opacity-60',
        )}
        style={props.style}
      >
        <div ref={mountRef} />
        {!ready && (
          <div aria-hidden className="min-h-[1.25rem] whitespace-pre-wrap text-muted-foreground">
            {badgeTextPlain(props.value)}
          </div>
        )}
        {props.placeholder && empty && ready && (
          <div
            aria-hidden
            data-slot="badge-text-placeholder"
            className="pointer-events-none absolute inset-x-1 top-1 truncate text-muted-foreground"
          >
            {props.placeholder}
          </div>
        )}
        {props.insertLabel && inside && (
          <Button
            aria-label={props.insertLabel}
            title={props.insertLabel}
            size="icon-xs"
            variant="ghost"
            className="absolute end-0.5 bottom-0.5"
            disabled={!canPick}
            onMouseDown={(event) => event.preventDefault()}
            onClick={togglePicker}
          >
            <Plus aria-hidden="true" />
          </Button>
        )}
      </div>
      {props.insertLabel && !inside && (
        <Button
          aria-label={props.insertLabel}
          size="sm"
          variant="ghost"
          disabled={!canPick}
          onMouseDown={(event) => event.preventDefault()}
          onClick={togglePicker}
        >
          {props.insertLabel}
        </Button>
      )}
      <BadgePicker
        open={!!picker}
        rect={picker?.rect ?? null}
        groups={groups.map((group) => ({
          heading: group.heading,
          rows: group.items.map((item) => ({
            value: item.key,
            content: (
              <>
                <FormulaBadge name={item.label} kind={item.kind} />
                <span className="flex-1" />
                {item.sample && (
                  <span className="min-w-0 shrink truncate text-[11px] text-muted-foreground">
                    {item.sample}
                  </span>
                )}
              </>
            ),
          })),
        }))}
        activeIndex={keys.activeIndex}
        onActiveChange={keys.setActive}
        onChoose={choose}
        onClose={() => handleRef.current?.closePicker()}
        label={props.pickerLabel ?? `${props.label}: insert`}
        empty={picker?.query ? `Nothing matches “${picker.query}”` : 'Nothing to insert'}
        mountRef={mountRef}
      />
      {selected &&
        props.selectedBar?.({
          key: selected.key,
          label: selected.label,
          replace: (badge) => handleRef.current?.replaceBadge(selected.id, badge),
          remove: () => handleRef.current?.removeBadge(selected.id),
        })}
      {badges.map((badge) => createPortal(badgeOf(badge), badge.dom, badge.id))}
    </div>
  )
}
