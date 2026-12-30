/**
 * A command's shortcut chips with recording, shared by the Keyboard page's rows and the Customize
 * shortcut… popover:
 *
 * - each shortcut is a chip (`Kbd`): a click records a replacement, its × removes it, **+**
 *   records another (KB3); chips drag to reorder (the first is the one menus show);
 * - while recording the field reads *Type a shortcut…* (the letters typed so far once typing):
 *   Escape cancels, Backspace clears what was typed (with nothing typed it removes the chip being
 *   replaced), two letters within the chord window make a chord (`recorder.ts`), a click elsewhere
 *   cancels;
 * - a refused key shows its reason under the chips and keeps listening; a clash (KB4) shows
 *   *MV is Move's* in red with **Replace** and **Cancel**;
 * - a reserved row (KB6) shows its chips greyed with a 🔒 and no controls;
 * - a mode binding's chip carries its mode in small type (*⌘G in search mode*): it shares its key
 *   with an ordinary binding without a clash, and recording on it keeps the mode.
 *
 * One editor records at a time: starting one stops the others.
 */
import { Lock, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { isNode } from '../../../../app-windows/dom-guards'
import { dispatchAppEvent } from '../../../../app-windows/app-events'
import { listenAppWindows } from '../../../../app-windows/listen'
import { useAppEventListener } from '../../../../app-windows/use-app-event-listener'
import { INTERACTION_DEFAULTS } from '../../../../config/editor-policy'
import { Button } from '../../../../ui/components/button'
import { Kbd } from '../../../../ui/components/kbd'
import { cn } from '../../../../ui/lib/utils'
import {
  bindingId,
  bindingMode,
  formatBinding,
  isChord,
  isLetterKey,
  KEY_MODE_NOTES,
  type KeyBinding,
  sameBinding,
} from '../../../actions/keys'
import {
  type KeyboardRow,
  recordBinding,
  removeBinding,
  reorderBindings,
  replaceClash,
} from '../../../keyboard/editing'
import { clashText, refusalText } from './model'
import { createShortcutRecorder } from './recorder'
import type { KeyboardData } from './use-keyboard'

/** The window event an editor sends when it starts recording, so the others stop. */
const RECORDING_EVENT = 'auxx-keyboard-recording'

type Problem =
  | { kind: 'refused'; text: string }
  | { kind: 'clash'; binding: KeyBinding; ownerLabel: string; index: number | 'append' }
  | { kind: 'note'; text: string }

/**
 * A recorded single letter that starts another command's chord in a scope the row shares (Orbit's
 * `O` and Offset's `OF`): allowed, with a note that it waits (`chordWaitMs`).
 */
function waitNote(rows: readonly KeyboardRow[], row: KeyboardRow, binding: KeyBinding) {
  if (!isLetterKey(binding)) return undefined
  const letter = binding.key
  const starts = rows.some(
    (other) =>
      other.id !== row.id &&
      other.apps.some((app) => row.apps.includes(app)) &&
      other.bindings.some((held) => isChord(held) && held.chord.startsWith(letter)),
  )
  return starts
    ? `${letter.toUpperCase()} starts other shortcuts too, so it waits a moment before it runs.`
    : undefined
}

export function ShortcutEditor({
  data,
  row,
  className,
}: {
  data: KeyboardData
  row: KeyboardRow
  className?: string
}) {
  const editorId = useId()
  const latest = useRef({ data, row })
  latest.current = { data, row }
  const [recording, setRecording] = useState<number | 'append' | null>(null)
  const [pending, setPending] = useState('')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const chips = row.desired

  const stop = useCallback(() => {
    setRecording(null)
    setPending('')
  }, [])

  const commit = useCallback(
    (index: number | 'append', binding: KeyBinding) => {
      const { data: current, row: currentRow } = latest.current
      const result = recordBinding(current.tables, current.state, currentRow.id, index, binding)
      if (result.status === 'ok') {
        current.write(result.state)
        const note = waitNote(current.rows, currentRow, binding)
        setProblem(note ? { kind: 'note', text: note } : null)
        stop()
        return
      }
      if (result.status === 'clash') {
        setProblem({ kind: 'clash', binding, ownerLabel: result.ownerLabel, index })
        stop()
        return
      }
      setProblem({ kind: 'refused', text: refusalText(result, binding) })
    },
    [stop],
  )

  // Another editor started recording, in any app window: this one stops.
  useAppEventListener(RECORDING_EVENT, (event) => {
    if ((event as CustomEvent<string>).detail !== editorId) stop()
  })

  // While recording: every key goes to the recorder (before the dialog's Escape and the apps'
  // shortcuts); a press outside the editor cancels.
  useEffect(() => {
    if (recording === null) return
    const index = recording
    const recorder = createShortcutRecorder({
      windowMs: INTERACTION_DEFAULTS.chordWindowMs,
      onPending: setPending,
      onCommit: (binding) => commit(index, binding),
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      const typed = recorder.pending()
      const press = recorder.press(event)
      if (press === 'cancel') {
        setProblem(null)
        stop()
      } else if (press === 'clear') {
        setProblem(null)
        if (!typed && typeof index === 'number') {
          const { data: current, row: currentRow } = latest.current
          current.write(removeBinding(current.tables, current.state, currentRow.id, index))
          stop()
        }
      } else if (press === 'pending') setProblem(null)
    }
    const onPointer = (event: PointerEvent) => {
      if (box.current && isNode(event.target) && box.current.contains(event.target)) return
      stop()
    }
    // Every app window: a key or press in another window must not reach its shortcuts either.
    const listeners = [
      listenAppWindows('window', 'keydown', onKey, true),
      listenAppWindows('window', 'pointerdown', onPointer, true),
    ]
    return () => {
      recorder.dispose()
      for (const unlisten of listeners) unlisten()
    }
  }, [recording, commit, stop])

  const start = (index: number | 'append') => {
    dispatchAppEvent(new CustomEvent(RECORDING_EVENT, { detail: editorId }))
    setProblem(null)
    setPending('')
    setRecording(index)
  }
  const remove = (index: number) => {
    setProblem(null)
    data.write(removeBinding(data.tables, data.state, row.id, index))
  }
  const replace = () => {
    if (problem?.kind !== 'clash') return
    const result = replaceClash(data.tables, data.state, row.id, problem.index, problem.binding)
    if (result.status === 'ok') {
      data.write(result.state)
      setProblem(null)
    } else if (result.status !== 'clash')
      setProblem({ kind: 'refused', text: refusalText(result, problem.binding) })
  }

  if (row.reserved)
    return (
      <div
        className={cn('flex flex-wrap items-center justify-end gap-1', className)}
        data-keyboard-chips={row.id}
        data-reserved=""
      >
        <Lock className="size-3.5 text-muted-foreground" aria-label="Reserved" role="img" />
        {row.bindings.map((binding) => (
          <Kbd key={bindingId(binding)} variant="outline" className="opacity-60">
            {formatBinding(binding)}
            <ModeNote binding={binding} />
          </Kbd>
        ))}
      </div>
    )

  const listening = (
    <span
      className="flex h-5 items-center rounded-sm bg-info/10 px-1.5 text-xs text-info ring-1 ring-info"
      aria-live="polite"
      data-testid="keyboard-recording"
    >
      {pending || 'Type a shortcut…'}
    </span>
  )
  const notApplied = (binding: KeyBinding) =>
    row.notApplied.some((entry) => sameBinding(entry.binding, binding))
  return (
    <div ref={box} className={cn('flex flex-col items-end gap-1', className)}>
      <div className="flex flex-wrap items-center justify-end gap-1" data-keyboard-chips={row.id}>
        {chips.map((binding, index) =>
          recording === index ? (
            <span key="recording">{listening}</span>
          ) : (
            <span
              key={bindingId(binding)}
              draggable={chips.length > 1}
              onDragStart={(event) => {
                setDragFrom(index)
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', String(index))
              }}
              onDragOver={(event) => {
                if (dragFrom !== null) event.preventDefault()
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (dragFrom !== null && dragFrom !== index)
                  data.write(reorderBindings(data.tables, data.state, row.id, dragFrom, index))
                setDragFrom(null)
              }}
              onDragEnd={() => setDragFrom(null)}
              className={cn(
                'group/chip flex h-5 items-center rounded-sm ring-1 ring-ring/50 hover:ring-ring',
                notApplied(binding) && 'line-through opacity-60',
                dragFrom === index && 'opacity-40',
              )}
              data-keyboard-chip={formatBinding(binding)}
            >
              <button
                type="button"
                className="flex h-full items-center px-1 font-sans text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                aria-label={`Change ${chipName(binding)} for ${row.label}`}
                onClick={() => start(index)}
              >
                {formatBinding(binding)}
                <ModeNote binding={binding} />
              </button>
              <button
                type="button"
                className="flex h-full items-center pr-0.5 text-muted-foreground opacity-0 outline-none group-hover/chip:opacity-100 hover:text-foreground focus-visible:opacity-100"
                aria-label={`Remove ${chipName(binding)} from ${row.label}`}
                onClick={() => remove(index)}
              >
                <X className="size-3" />
              </button>
            </span>
          ),
        )}
        {recording === 'append' ? (
          listening
        ) : (
          <button
            type="button"
            className="flex size-5 items-center justify-center rounded-sm text-muted-foreground ring-1 ring-ring/30 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={`Add a shortcut for ${row.label}`}
            onClick={() => start('append')}
          >
            <Plus className="size-3" />
          </button>
        )}
      </div>
      {problem?.kind === 'refused' && (
        <p className="text-xs text-muted-foreground" data-testid="keyboard-refusal" role="status">
          {problem.text}
        </p>
      )}
      {problem?.kind === 'note' && (
        <p className="text-xs text-muted-foreground" data-testid="keyboard-note" role="status">
          {problem.text}
        </p>
      )}
      {problem?.kind === 'clash' && (
        <div className="flex items-center gap-2" data-testid="keyboard-clash" role="alert">
          <span className="text-xs text-destructive">
            {clashText(problem.binding, problem.ownerLabel)}
          </span>
          <Button size="xs" variant="destructive" onClick={replace}>
            Replace
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setProblem(null)}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  )
}

/** A chip's name: the key, and its mode for a mode binding (`⌘G in search mode`, FN15). */
const chipName = (binding: KeyBinding) => {
  const mode = bindingMode(binding)
  return mode ? `${formatBinding(binding)} ${KEY_MODE_NOTES[mode]}` : formatBinding(binding)
}

/** The small *in search mode* after a mode binding's key. */
function ModeNote({ binding }: { binding: KeyBinding }) {
  const mode = bindingMode(binding)
  if (!mode) return null
  return (
    <span className="ml-1 font-normal text-[10px] text-muted-foreground" data-key-mode={mode}>
      {KEY_MODE_NOTES[mode]}
    </span>
  )
}
