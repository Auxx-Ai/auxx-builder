/**
 * React's view of the PDF app runtime: the only folder under `src/pdf/app/runtime/` (with the
 * features' `use-*.ts` hooks) that imports React. It reuses the editor's bindings (`useEditor`,
 * `EditorRuntimeProvider`): the provider below also provides the runtime to them, so shared pieces
 * that call `useEditorRuntime()` find it.
 */
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react'
import type { StoreNode } from '../../../../runtime/core/store'
import { EditorRuntimeProvider, useEditor } from '../../../../runtime/react/use-editor'
import { createPdfAppRuntime, type PdfAppRuntime, type PdfAppRuntimeOptions } from '../core'

const PdfAppRuntimeContext = createContext<PdfAppRuntime | null>(null)

/** Makes `runtime` the one `usePdfAppRuntime` (and the editor's `useEditorRuntime`) return below it. */
export function PdfAppRuntimeProvider({
  runtime,
  children,
}: {
  runtime: PdfAppRuntime
  children?: ReactNode
}) {
  return createElement(
    PdfAppRuntimeContext.Provider,
    { value: runtime },
    createElement(EditorRuntimeProvider, { runtime }, children),
  )
}

/** The runtime of the nearest `PdfAppRuntimeProvider`; throws outside one. */
export function usePdfAppRuntime(): PdfAppRuntime {
  const runtime = useContext(PdfAppRuntimeContext)
  if (!runtime) throw new Error('usePdfAppRuntime is used outside a PdfAppRuntimeProvider.')
  return runtime
}

/**
 * One PDF app runtime for the component's whole mount: created on the first render (`options` are
 * read then only), attached on mount (`window.pdfApp` in development) and disposed on unmount.
 */
export function usePdfAppRuntimeInstance(options?: PdfAppRuntimeOptions): PdfAppRuntime {
  const [runtime] = useState(() => createPdfAppRuntime(options))
  useEffect(() => runtime.attach(), [runtime])
  return runtime
}

/**
 * The value of the node `pick` returns from the provided runtime (`pick` must return the same node
 * on every render, as a cell or `tabCell.activeNode` is); the component re-renders when it changes.
 */
export function usePdfApp<V>(pick: (runtime: PdfAppRuntime) => StoreNode<V>): V
/** `selector` of that value; the component re-renders when the selected part changes (`Object.is`). */
export function usePdfApp<V, S>(
  pick: (runtime: PdfAppRuntime) => StoreNode<V>,
  selector: (value: V) => S,
): S
export function usePdfApp<V, S>(
  pick: (runtime: PdfAppRuntime) => StoreNode<V>,
  selector?: (value: V) => S,
): V | S {
  const node = pick(usePdfAppRuntime())
  // One hook call either way, so the overloads keep the hook order.
  return useEditor(node, selector ?? (identity as (value: V) => S))
}

const identity = <V>(value: V): V => value
