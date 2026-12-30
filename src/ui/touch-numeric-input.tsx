import {
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type Ref,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Calculator, Keyboard } from 'lucide-react'
import { listenAppEvent } from '../app-windows/app-events'
import { ownerWindow } from '../app-windows/owner'
import { LengthKeypad, keypadEdit, type LengthKeypadKeyId } from './length-keypad'
import { OWN_PRESSES } from './lib/own-press'
import { isTouchPointer, useTouchPointer } from './lib/pointer-kind'
import { parseLength } from '../units/length'
import { parseDegrees } from '../units/angle'
import { numericEntryOwnership } from './numeric-entry-ownership'
import './touch-numeric-input.css'

/** The app event that closes an open touch numeric sheet (the editor's entry context changed). */
export const TOUCH_NUMERIC_CANCEL_EVENT = 'touch-numeric-cancel'

export type NumericKind = 'length' | 'angle' | 'number' | 'integer' | 'slope' | 'scale'
export interface TouchNumericProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>
  numericKind?: NumericKind
  numericUnit?: string
  numericGroup?: string
  allowExpression?: boolean
  /** Direct owner route for controls whose Enter is not their commit action. */
  onNumericCommit?: (text: string) => string | null | undefined | Promise<string | null | undefined>
  onNumericAdvance?: (text: string) => string | null | undefined
  onNumericCancel?: () => void
}

export function numericTextError(
  text: string,
  kind: NumericKind,
  min?: number | string,
  max?: number | string,
): string | null {
  if (kind === 'slope' || kind === 'scale') return null
  if (kind === 'length' || kind === 'angle') {
    if (!text.trim()) return null
    const result = kind === 'length' ? parseLength(text, 'mm') : parseDegrees(text)
    return result.ok ? null : result.error
  }
  if (!text.trim()) return null // Optional/mixed semantics belong to the field.
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim()))
    return 'Enter a valid number'
  const value = Number(text)
  if (!Number.isFinite(value)) return 'Enter a finite number'
  if (kind === 'integer' && !Number.isInteger(value)) return 'Enter a whole number'
  if (min !== undefined && value < Number(min)) return `Enter at least ${min}`
  if (max !== undefined && value > Number(max)) return `Enter at most ${max}`
  return null
}

/** The sheet's host is its window's body (no dialog around the field). */
const isBodyHost = (host: HTMLElement) => host === host.ownerDocument.body

/** Local text is isolated until Confirm; original handlers remain the sole command/validation owner. */
export function TouchNumericInput({
  numericKind,
  numericUnit,
  numericGroup,
  allowExpression,
  onNumericCommit,
  onNumericCancel,
  onNumericAdvance,
  ref,
  ...props
}: TouchNumericProps) {
  const [keyboardMode, setKeyboardMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const owner = useRef<{ release: () => boolean }>({ release: () => false })
  const touchMode = useTouchPointer()
  const source = useRef<HTMLInputElement | null>(null)
  const edit = useRef<HTMLInputElement>(null)
  const latest = useRef(props)
  latest.current = props
  const [session, setSession] = useState<{
    original: string
    text: string
    host: HTMLElement
    sourceValue: unknown
    /** The sheet's side on a wide window: away from the field it fills in. */
    side: 'left' | 'right'
  } | null>(null)
  /** The finger down on the field, until it lifts (opens the entry) or scrolls. */
  const pressed = useRef<number | null>(null)
  const attempted = useRef(false)
  const backdropPressed = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const kind = numericKind ?? (props.type === 'number' ? 'number' : undefined)
  useEffect(() => {
    if (!session) return
    edit.current?.focus({ preventScroll: true })
    edit.current?.select()
  }, [session?.original, session?.host])
  useEffect(() => {
    if (!session || isBodyHost(session.host)) return
    const win = ownerWindow(session.host)
    const update = () => setSession((current) => (current ? { ...current } : current))
    win.addEventListener('resize', update)
    win.visualViewport?.addEventListener('resize', update)
    return () => {
      win.removeEventListener('resize', update)
      win.visualViewport?.removeEventListener('resize', update)
    }
  }, [session?.host])
  const close = (cancel = true) => {
    if (busyRef.current) return
    numericEntryOwnership.release(owner.current)
    if (cancel) onNumericCancel?.()
    if (cancel && attempted.current && source.current) {
      const input = source.current
      latest.current.onKeyDown?.({
        key: 'Escape',
        shiftKey: false,
        nativeEvent: { isComposing: false },
        target: input,
        currentTarget: input,
        preventDefault() {},
        stopPropagation() {},
      } as unknown as KeyboardEvent<HTMLInputElement>)
    }
    attempted.current = false
    setSession(null)
    source.current?.focus({ preventScroll: true })
  }
  owner.current.release = () => {
    if (busyRef.current) return false
    close()
    return true
  }
  useEffect(() => {
    const current = owner.current
    return () => numericEntryOwnership.release(current)
  }, [])
  const open = (input: HTMLInputElement) => {
    if (!kind || props.disabled || props.readOnly) return
    if (!numericEntryOwnership.claim(owner.current)) return
    const host = input.closest<HTMLElement>('[role="dialog"]') ?? input.ownerDocument.body
    attempted.current = false
    backdropPressed.current = false
    setKeyboardMode(false)
    setError(null)
    // Freeze the existing draft context before moving focus; blur is suspended while the sheet lives.
    input.focus({ preventScroll: true })
    const at = input.getBoundingClientRect()
    setSession({
      side: at.left + at.width / 2 > ownerWindow(input).innerWidth / 2 ? 'left' : 'right',
      original: input.value,
      text: input.value,
      host,
      sourceValue: props.value ?? props.defaultValue,
    })
  }
  useEffect(() => {
    if (!session) return
    return listenAppEvent(TOUCH_NUMERIC_CANCEL_EVENT, () => close())
  }, [session])
  useEffect(() => {
    if (session && (props.disabled || (props.readOnly && !busyRef.current))) close()
  }, [props.disabled, props.readOnly])
  useEffect(() => {
    if (props.autoFocus && kind && isTouchPointer() && source.current) open(source.current)
  }, [])
  const confirm = async (next = false) => {
    if (busyRef.current) return
    if (
      session &&
      !attempted.current &&
      (props.value ?? props.defaultValue) !== session.sourceValue
    ) {
      close()
      return
    }
    if (!session || !source.current || !kind) return
    const input = source.current
    const invalid =
      allowExpression && session.text.trim().startsWith('=')
        ? null
        : numericTextError(session.text, kind, props.min, props.max)
    if (invalid) return setError(invalid)
    if (onNumericCommit || session.text !== session.original) {
      attempted.current = true
      let message: string | null | undefined
      const commitOwner = next && onNumericAdvance ? onNumericAdvance : onNumericCommit
      if (commitOwner) {
        let result: ReturnType<NonNullable<typeof onNumericCommit>>
        flushSync(() => {
          result = commitOwner(session.text)
        })
        if (result! instanceof Promise) {
          busyRef.current = true
          setBusy(true)
          try {
            message = await result
          } catch (failure) {
            message = failure instanceof Error ? failure.message : 'The value could not be applied'
          } finally {
            busyRef.current = false
            setBusy(false)
          }
        } else message = result!
      } else {
        // Supply the same change and Enter events as physical typing, allowing stateful handlers to rerender.
        flushSync(() => {
          input.value = session.text
          latest.current.onChange?.({
            target: input,
            currentTarget: input,
          } as ChangeEvent<HTMLInputElement>)
        })
        flushSync(() => {
          latest.current.onKeyDown?.({
            key: 'Enter',
            shiftKey: false,
            nativeEvent: { isComposing: false },
            target: input,
            currentTarget: input,
            preventDefault() {},
            stopPropagation() {},
          } as unknown as KeyboardEvent<HTMLInputElement>)
        })
        if (!latest.current.onKeyDown && latest.current.onBlur)
          flushSync(() =>
            latest.current.onBlur?.({
              target: input,
              currentTarget: input,
            } as import('react').FocusEvent<HTMLInputElement>),
          )
        if (input.getAttribute('aria-invalid') === 'true')
          message =
            input.closest('.field-panel-row, .action-bar-field')?.querySelector('[role="alert"]')
              ?.textContent ?? 'This value cannot be applied'
      }
      if (message) return setError(message)
    }
    close(false)
    if (next && onNumericAdvance && !numericGroup) {
      const win = ownerWindow(source.current)
      win.requestAnimationFrame(() =>
        source.current?.dispatchEvent(
          new win.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
        ),
      )
    }
    if (next && numericGroup) {
      const fields = Array.from(
        session.host.querySelectorAll<HTMLInputElement>('input[data-numeric-group]'),
      ).filter(
        (field) =>
          field.dataset.numericGroup === numericGroup &&
          !field.disabled &&
          field.dataset.numericEditable === 'true' &&
          field.getClientRects().length > 0,
      )
      const following = fields[fields.indexOf(input) + 1]
      if (following)
        following.dispatchEvent(
          new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
        )
    }
  }
  const key = (id: LengthKeypadKeyId) => {
    if (busyRef.current) return
    if (!session || !edit.current) return
    const input = edit.current
    const changed = keypadEdit(
      { text: session.text, start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 },
      id,
    )
    if (!changed) return
    flushSync(() => setSession({ ...session, text: changed.text }))
    input.setSelectionRange(changed.caret, changed.caret)
    setError(null)
  }
  return (
    <>
      <input
        {...props}
        ref={(node) => {
          source.current = node
          if (typeof ref === 'function') ref(node)
          else if (ref) ref.current = node
        }}
        readOnly={props.readOnly || (!!kind && touchMode)}
        data-numeric-editable={!props.readOnly}
        data-numeric-kind={kind}
        data-numeric-group={numericGroup}
        inputMode={kind && touchMode ? 'none' : props.inputMode}
        onPointerDown={(event) => {
          props.onPointerDown?.(event)
          if (
            !event.defaultPrevented &&
            kind &&
            (event.pointerType === 'touch' || (event.pointerType === 'pen' && isTouchPointer())) &&
            !props.disabled &&
            !props.readOnly
          ) {
            event.preventDefault()
            event.stopPropagation()
            // A finger that starts to scroll the fields here opens nothing: the browser then takes
            // the pointer (`pointercancel`) and no release follows. Next, below, has no finger.
            if (event.isTrusted) pressed.current = event.pointerId
            else open(event.currentTarget)
          }
        }}
        onPointerUp={(event) => {
          props.onPointerUp?.(event)
          if (pressed.current !== event.pointerId) return
          pressed.current = null
          open(event.currentTarget)
        }}
        onPointerCancel={(event) => {
          props.onPointerCancel?.(event)
          pressed.current = null
        }}
        onBlur={(event) => {
          if (!session) {
            props.onBlur?.(event)
          }
        }}
      />
      {session &&
        createPortal(
          <div
            {...OWN_PRESSES}
            className="touch-numeric-backdrop"
            data-touch-numeric-entry=""
            data-side={session.side}
            style={
              isBodyHost(session.host)
                ? undefined
                : {
                    // Dialog cards create a fixed-position containing block through their
                    // backdrop filter. Keep the sheet in the focus scope, but cover the viewport.
                    top: -session.host.getBoundingClientRect().top,
                    left: -session.host.getBoundingClientRect().left,
                    right: 'auto',
                    bottom: 'auto',
                    width: '100vw',
                    height: 'calc(100dvh - var(--keyboard-inset, 0px))',
                  }
            }
            onPointerDown={(event) => {
              backdropPressed.current = event.target === event.currentTarget
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              if (event.target === event.currentTarget && backdropPressed.current) close()
              backdropPressed.current = false
            }}
          >
            <section
              role="group"
              aria-label={`Enter ${props['aria-label'] ?? 'value'}`}
              className="touch-numeric-sheet"
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Escape') {
                  event.preventDefault()
                  close()
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  confirm()
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  if (numericGroup || onNumericAdvance) void confirm(true)
                }
              }}
            >
              <label className="touch-numeric-value">
                <span className="touch-numeric-name">
                  {props['aria-label'] ?? 'Value'}
                  {numericUnit ? ` (${numericUnit})` : ''}
                </span>
                <input
                  ref={edit}
                  aria-label={props['aria-label'] ?? 'Value'}
                  disabled={busy}
                  inputMode={keyboardMode ? 'text' : 'none'}
                  autoComplete="off"
                  value={session.text}
                  onChange={(event) => {
                    setSession({ ...session, text: event.target.value })
                    setError(null)
                  }}
                  aria-invalid={!!error}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              {!keyboardMode && (
                <LengthKeypad
                  kind={kind === 'length' || kind === 'slope' || kind === 'scale' ? kind : 'angle'}
                  onKey={key}
                  integer={kind === 'integer'}
                />
              )}
              <div
                className="touch-numeric-actions"
                aria-busy={busy}
                onMouseDown={(event) => event.preventDefault()}
              >
                <button type="button" disabled={busy} onClick={() => close()}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="touch-numeric-icon"
                  disabled={busy}
                  aria-label={keyboardMode ? 'Use keypad' : 'Use keyboard'}
                  onClick={() => {
                    setKeyboardMode(!keyboardMode)
                    ownerWindow(edit.current).requestAnimationFrame(() =>
                      edit.current?.focus({ preventScroll: true }),
                    )
                  }}
                >
                  {keyboardMode ? (
                    <Calculator size={18} aria-hidden="true" />
                  ) : (
                    <Keyboard size={18} aria-hidden="true" />
                  )}
                </button>
                {(numericGroup || onNumericAdvance) && (
                  <button type="button" disabled={busy} onClick={() => void confirm(true)}>
                    Next
                  </button>
                )}
                <button
                  type="button"
                  className="touch-numeric-confirm"
                  disabled={busy}
                  onClick={() => void confirm()}
                >
                  Confirm
                </button>
              </div>
            </section>
          </div>,
          session.host,
        )}
    </>
  )
}
