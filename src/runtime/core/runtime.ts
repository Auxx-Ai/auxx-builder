/**
 * The editor runtime: one per open editor, plain TypeScript, no React. It owns the store and the
 * core slices; React reads them through `../react/` (`useEditor`) and calls their commands.
 *
 * Slices, created in dependency order (no slice reads one created after it):
 * - `feedback`: the viewport message, the gesture error and the constraint notice;
 * - `panels`: the open surface, the Properties panel and its tab, and the inspector helpers;
 * - `selection`: what `useEditorSelection` holds, with React-style setters and the guard;
 * - `commands`: the ref-stable command port (`commands.ts`);
 * - `registries`: cancel, activity, commit guards, amend steps, handler gates (`registries.ts`);
 * - `log`: the event log of cell writes and command calls (`debug()`), on in development.
 *
 * `attach()` exposes the runtime on a global in development, `window.editor` unless `globalName`
 * names another (the PDF app's is `window.pdfApp`, so both can be inspected at once); each global
 * holds the last runtime attached to it. `dispose()` takes it off again. Both may be called repeatedly, so React's development
 * double effects attach, dispose and attach again; state, bindings and the log are kept (nothing
 * renders between those effects to bind the commands again).
 */
import { createCommandPort, type CommandPort, type EditorCommands } from './commands'
import { createFeedback, type FeedbackSlice } from './feedback'
import { createEventLog, DEFAULT_LOG_CAPACITY, type EditorEventLog } from './log'
import { createPanelsState, inspectorCommands, type PanelsSlice } from './panels'
import { createRegistries, type EditorRegistries } from './registries'
import { createSelection, type SelectionSlice } from './selection'
import { createStore, type Store } from './store'

/** The editor's own types for the runtime: its command map and the payloads of the core cells. */
export interface EditorRuntimeTypes {
  commands: object
  surface: unknown
  constraintNotice: unknown
  /** What commit guards and amend steps take (the editor's candidate document). */
  candidate: unknown
  /** Where the handler gates apply (action handlers, toolbar buttons …). */
  gateSurface: string
}

export interface DefaultRuntimeTypes extends EditorRuntimeTypes {
  commands: EditorCommands
  surface: unknown
  constraintNotice: unknown
  candidate: unknown
  gateSurface: string
}

export interface EditorRuntimeOptions {
  /** Development behaviour: unbound commands throw, log on, `window.editor` (default the build's). */
  dev?: boolean
  /** The event log: on or off (default `dev`), or its capacity (default 500) and state. */
  log?: boolean | { enabled?: boolean; capacity?: number }
  /** Whether `attach()` sets the global (default `dev`). */
  expose?: boolean
  /** The global `attach()` sets: `window[globalName]` (default `'editor'`). */
  globalName?: string
  /** The log's clock (default `performance.now`). */
  now?: () => number
}

export interface EditorRuntime<T extends EditorRuntimeTypes = DefaultRuntimeTypes> {
  readonly store: Store
  readonly feedback: FeedbackSlice<T['constraintNotice']>
  readonly panels: PanelsSlice<T['surface']>
  readonly selection: SelectionSlice
  readonly commands: CommandPort<T['commands']>
  readonly registries: EditorRegistries<T['candidate'], T['gateSurface']>
  /** The event log (`entries()`, `clear()`, `enabled`). */
  debug(): EditorEventLog
  /** Exposes the runtime on `window[globalName]` when `expose` is on; returns `dispose`. */
  attach(): () => void
  /** Takes the runtime off its global; idempotent. */
  dispose(): void
}

/** The globals runtimes are exposed on in development (`window.editor`, `window.pdfApp` …). */
type RuntimeWindow = Record<string, unknown>

export const DEFAULT_RUNTIME_GLOBAL = 'editor'

function isDevBuild(): boolean {
  return import.meta.env?.DEV === true
}

export function createEditorRuntime<T extends EditorRuntimeTypes = DefaultRuntimeTypes>(
  options: EditorRuntimeOptions = {},
): EditorRuntime<T> {
  const dev = options.dev ?? isDevBuild()
  const logOptions = typeof options.log === 'object' ? options.log : { enabled: options.log }
  const log = createEventLog({
    capacity: logOptions.capacity ?? DEFAULT_LOG_CAPACITY,
    enabled: logOptions.enabled ?? dev,
    ...(options.now ? { now: options.now } : {}),
  })
  const expose = options.expose ?? dev
  const globalName = options.globalName ?? DEFAULT_RUNTIME_GLOBAL

  const store = createStore()
  store.onWrite = (cell, previous) => log.write(cell.name, previous, cell.get())

  const feedback = createFeedback<T['constraintNotice']>(store)
  const panelsState = createPanelsState<T['surface']>(store)
  const selection = createSelection(store, { setPropertyTab: panelsState.setPropertyTab })
  const panels: PanelsSlice<T['surface']> = {
    ...panelsState,
    ...inspectorCommands(store, panelsState, selection),
  }
  const commands = createCommandPort<T['commands']>({
    dev,
    onCall: (name, result) => log.command(name, result),
  })
  const registries = createRegistries<T['candidate'], T['gateSurface']>({ dev })

  let attachedWindow: RuntimeWindow | null = null
  const runtime: EditorRuntime<T> = {
    store,
    feedback,
    panels,
    selection,
    commands,
    registries,
    debug: () => log,
    attach() {
      if (expose && typeof window !== 'undefined') {
        attachedWindow = window as unknown as RuntimeWindow
        attachedWindow[globalName] = runtime
      }
      return runtime.dispose
    },
    dispose() {
      if (attachedWindow?.[globalName] === runtime) delete attachedWindow[globalName]
      attachedWindow = null
    },
  }
  return runtime
}
