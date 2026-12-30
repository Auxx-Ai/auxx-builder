/**
 * React's view of the editor runtime: the only folder under `editor-runtime/` that imports React. A
 * component reads a cell or derived value with `useEditor(node)`, or a part of it with
 * `useEditor(node, selector)`, and re-renders only when what it reads changes.
 */
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  createEditorRuntime,
  type DefaultRuntimeTypes,
  type EditorRuntime,
  type EditorRuntimeOptions,
  type EditorRuntimeTypes,
} from '../core/runtime'
import { bru } from '../../config/bru-profile'
import { type StoreNode, subscribeNode } from '../core/store'

const RuntimeContext = createContext<EditorRuntime<EditorRuntimeTypes> | null>(null)

/**
 * Makes `runtime` the one `useEditorRuntime` returns below it. Any runtime fits, whatever its
 * types; `useEditorRuntime<T>()` names them again.
 */
export function EditorRuntimeProvider({
  runtime,
  children,
}: {
  runtime: Pick<EditorRuntime<EditorRuntimeTypes>, 'store' | 'attach' | 'dispose'>
  children?: ReactNode
}) {
  return createElement(
    RuntimeContext.Provider,
    { value: runtime as EditorRuntime<EditorRuntimeTypes> },
    children,
  )
}

/** The runtime of the nearest `EditorRuntimeProvider`; throws outside one. */
export function useEditorRuntime<
  T extends EditorRuntimeTypes = DefaultRuntimeTypes,
>(): EditorRuntime<T> {
  const runtime = useContext(RuntimeContext)
  if (!runtime) throw new Error('useEditorRuntime is used outside an EditorRuntimeProvider.')
  return runtime as unknown as EditorRuntime<T>
}

/**
 * One runtime for the component's whole mount: created on the first render (`options` are read
 * then only), attached on mount (`window.editor` in development) and disposed on unmount.
 */
export function useEditorRuntimeInstance<T extends EditorRuntimeTypes = DefaultRuntimeTypes>(
  options?: EditorRuntimeOptions,
): EditorRuntime<T> {
  const [runtime] = useState(() => createEditorRuntime<T>(options))
  useEffect(() => runtime.attach(), [runtime])
  return runtime
}

/** The value of `node`; the component re-renders when it changes. */
export function useEditor<V>(node: StoreNode<V>): V
/**
 * `selector` of the value of `node`; the component re-renders when the selected part changes
 * (`Object.is`). `selector` runs again only when the node's value changes, so it may build a new
 * object from it.
 */
export function useEditor<V, S>(node: StoreNode<V>, selector: (value: V) => S): S
export function useEditor<V, S>(node: StoreNode<V>, selector?: (value: V) => S): V | S {
  if (bru) bru.activity(node.name).renders++
  const subscribe = useCallback((listener: () => void) => subscribeNode(node, listener), [node])
  // The last value read and what the selector made of it.
  const memo = useRef<{ selector: (value: V) => S; input: V; output: S } | null>(null)
  const snapshot = () => {
    const value = node.get()
    if (!selector) return value
    const last = memo.current
    if (last && last.selector === selector && Object.is(last.input, value)) return last.output
    const output = selector(value)
    if (bru) {
      const row = bru.activity(node.name)
      row.calls++
      if (last && !Object.is(last.output, output)) row.changes++
    }
    memo.current = { selector, input: value, output }
    return output
  }
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
