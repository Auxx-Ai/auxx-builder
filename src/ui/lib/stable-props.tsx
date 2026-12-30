/**
 * Props that keep their identity across a parent's renders when their content is the same, for
 * panels the editor renders again on every selection change though nothing they show changed
 * (the Views tree of a design with many levels). `withStableProps(Component)` renders `Component`
 * memoized on these props:
 *
 * - a function prop becomes a delegate calling the latest render's function (the same object from
 *   render to render), so a skipped render keeps handlers that behave as if it had rendered;
 * - an array or plain object prop is the previous one while its entries are the same (by
 *   identity, one level deep);
 * - anything else keeps its identity.
 *
 * Only for components whose function props are called from event handlers (or passed on as such):
 * a delegate hides a change of the function, so a function whose result is drawn during render
 * must be wrapped as a value the component compares instead.
 */
import {
  type ComponentType,
  memo,
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useRef,
} from 'react'

/** Keep a control's event callback stable without publishing an interrupted transition's handler. */
export function useCommittedHandler<Args extends unknown[]>(handler: (...args: Args) => void) {
  const current = useRef(handler)
  useLayoutEffect(() => {
    current.current = handler
  }, [handler])
  return useCallback((...args: Args) => current.current(...args), [])
}

type Callback = (...args: unknown[]) => unknown

const TARGET = Symbol('delegate target')

type Delegate = Callback & { [TARGET]: Callback }

function delegateOf(previous: unknown, fn: Callback): Delegate {
  if (typeof previous === 'function' && TARGET in previous) {
    ;(previous as Delegate)[TARGET] = fn
    return previous as Delegate
  }
  const delegate = function (this: unknown, ...args: unknown[]) {
    return delegate[TARGET].apply(this, args)
  } as Delegate
  delegate[TARGET] = fn
  return delegate
}

function plain(value: unknown): value is Record<string, unknown> | unknown[] {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return true
  if ('$$typeof' in value) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Same entries by identity (arrays: same length and items; objects: same keys and values). */
function shallowEqual(a: unknown, b: unknown): boolean {
  if (!plain(a) || !plain(b) || Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((item, index) => Object.is(item, other[index]))
  }
  const before = a as Record<string, unknown>,
    after = b as Record<string, unknown>
  const keys = Object.keys(before)
  return (
    keys.length === Object.keys(after).length &&
    keys.every((key) => key in after && Object.is(before[key], after[key]))
  )
}

/**
 * `next` with the identities of `previous` where the content is the same (see the module comment),
 * and `previous` itself when every prop is. Exported for tests.
 */
export function stableProps<P extends object>(previous: P | null, next: P): P {
  const before = (previous ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  let same = previous !== null && Object.keys(before).length === Object.keys(next).length
  for (const [key, value] of Object.entries(next)) {
    const kept = before[key]
    const stable =
      typeof value === 'function'
        ? delegateOf(kept, value as Callback)
        : !Object.is(kept, value) && shallowEqual(kept, value)
          ? kept
          : value
    if (!(key in before) || !Object.is(stable, kept)) same = false
    out[key] = stable
  }
  return same ? (previous as P) : (out as P)
}

/** `props` with stable identities between renders (`stableProps`). */
export function useStableProps<P extends object>(props: P): P {
  const previous = useRef<P | null>(null)
  const stable = stableProps(previous.current, props)
  previous.current = stable
  return stable
}

/** `Component`, rendered again only when its props change in content (`stableProps`). */
export function withStableProps<P extends object>(Component: ComponentType<P>): ComponentType<P> {
  const Memoized = memo(Component) as unknown as ComponentType<P>
  function Stable(props: P) {
    const stable = useStableProps(props)
    return <Memoized {...stable} />
  }
  Stable.displayName = `Stable(${Component.displayName ?? Component.name})`
  return Stable
}

const designIdOf = (document: unknown): unknown =>
  typeof document === 'object' && document !== null && 'designId' in document
    ? (document as { designId?: unknown }).designId
    : undefined

/**
 * Whether `withDeferredDocument` should keep drawing `drawn` while React catches up on a new
 * `document` prop: only for in-place commits of the same design (`designId` unchanged), never
 * when switching to a different design (e.g. New design from template, Open, Import).
 */
export function shouldDeferDocument<P extends { document: unknown }>(
  deferredDocument: unknown,
  currentDocument: unknown,
  drawn: P,
): boolean {
  if (deferredDocument === currentDocument || drawn.document !== deferredDocument) return false
  const prevId = designIdOf(deferredDocument)
  const nextId = designIdOf(currentDocument)
  if (prevId !== undefined && nextId !== undefined && prevId !== nextId) return false
  return true
}

/**
 * `withStableProps(Component)` for a panel that lists a document (its `document` prop): a new
 * document (a commit, Undo, Redo) is drawn in the background, after the browser has painted the
 * edit, while the panel keeps the props it drew last; React draws it again with the new document in
 * an interruptible render. Switching to a different design (`designId` changed) draws at once so
 * the sidebar never shows the previous design's tree. Other prop changes (the selection, an open
 * section) are drawn at once. Its handlers are the latest render's either way (`stableProps`'s
 * delegates), so a click on a row in that frame acts on the current design.
 */
export function withDeferredDocument<P extends { document: unknown }>(
  Component: ComponentType<P>,
): ComponentType<P> {
  const Memoized = memo(Component) as unknown as ComponentType<P>
  function Deferred(props: P) {
    const stable = useStableProps(props)
    const document = useDeferredValue(stable.document)
    const drawn = useRef<P>(stable)
    const behind = shouldDeferDocument(document, stable.document, drawn.current)
    const shown = behind ? drawn.current : stable
    useLayoutEffect(() => {
      drawn.current = shown
    })
    return <Memoized {...shown} />
  }
  Deferred.displayName = `Deferred(${Component.displayName ?? Component.name})`
  return Deferred
}
