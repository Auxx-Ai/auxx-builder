/**
 * The ref-stable command port. It replaces the forward references and the render-time ref bridges
 * of `foundation-editor.tsx`: code that needs `edit`, `undo` or another editor command declared
 * later takes `runtime.commands.edit` (one function for the runtime's whole life) and calls it at
 * event time; it runs the implementation the editor bound last.
 *
 * - `bind(partial)` installs the latest implementations, by name. The editor calls it on every
 *   render; a name set to `undefined` is unbound again.
 * - `commands.<name>(...)` calls the latest bound implementation and returns what it returns.
 *   The same function is returned for a name every time, so it can go into dependency lists and
 *   props without changing them.
 * - Calling a name nothing is bound to is a programming error: in development it throws an
 *   `UnboundCommandError` naming the command; in production it reports the error on the console
 *   and returns `undefined`, so a missed binding does not take the editor down.
 *
 * The command map type is the editor's: `createEditorRuntime<{ commands: FoundationCommands; … }>`.
 * The default, `EditorCommands`, names the core commands with argument types nothing can satisfy,
 * so a caller has to narrow the map before calling one.
 */
import { summarize } from './log'

/** Any command: its arguments are the editor's to name. */
export type CommandFn = (...args: never[]) => unknown

/** The commands every editor binds (narrowed by the editor's own command map). */
export interface EditorCommands {
  edit: CommandFn
  prepare: CommandFn
  commit: CommandFn
  undo: CommandFn
  redo: CommandFn
  editFamilySourceAsync: CommandFn
  navigateFamilyWorkspace: CommandFn
}

/** The function names of `C`. */
export type CommandName<C> = {
  [K in keyof C]-?: C[K] extends CommandFn ? K & string : never
}[keyof C]

/** Implementations for some of `C`'s commands (`undefined` unbinds one). */
export type CommandBindings<C> = { [K in CommandName<C>]?: C[K] | undefined }

export interface CommandPortControls<C> {
  /** Installs the latest implementations; names not given keep theirs. */
  bind(implementations: CommandBindings<C>): void
  /** Whether an implementation is bound to `name`. */
  isBound(name: CommandName<C>): boolean
  /** Unbinds every command (the runtime's `dispose`). */
  unbindAll(): void
}

/** `C`'s commands, each one stable, plus `bind`. */
export type CommandPort<C> = { readonly [K in CommandName<C>]-?: NonNullable<C[K]> } & {
  readonly bind: CommandPortControls<C>['bind']
  readonly isBound: CommandPortControls<C>['isBound']
  readonly unbindAll: CommandPortControls<C>['unbindAll']
}

/** A command called before the editor bound it (development builds). */
export class UnboundCommandError extends Error {
  constructor(readonly command: string) {
    super(`Editor command "${command}" was called before the editor bound it (commands.bind).`)
    this.name = 'UnboundCommandError'
  }
}

export interface CommandPortOptions {
  /** Development: an unbound call throws (default false: it is reported and returns undefined). */
  dev?: boolean
  /** Told of every call, with a summary of its result (the event log). */
  onCall?: (name: string, result: string) => void
}

const CONTROLS = new Set(['bind', 'isBound', 'unbindAll'])
/** Names a proxy must not answer with a command: promise checks, serializers, inspectors. */
const NOT_COMMANDS = new Set(['then', 'toJSON', 'constructor', '$$typeof', 'asymmetricMatch'])

export function createCommandPort<C extends object = EditorCommands>({
  dev = false,
  onCall,
}: CommandPortOptions = {}): CommandPort<C> {
  const bound = new Map<string, (...args: unknown[]) => unknown>()
  const stable = new Map<string, (...args: unknown[]) => unknown>()
  const call = (name: string, args: unknown[]) => {
    const implementation = bound.get(name)
    if (!implementation) {
      const error = new UnboundCommandError(name)
      onCall?.(name, summarize(error))
      if (dev) throw error
      console.error(error)
      return undefined
    }
    if (!onCall) return implementation(...args)
    let result: unknown
    try {
      result = implementation(...args)
    } catch (error) {
      onCall(name, `threw ${summarize(error)}`)
      throw error
    }
    onCall(name, summarize(result))
    return result
  }
  const controls: CommandPortControls<C> = {
    bind(implementations) {
      for (const [name, implementation] of Object.entries(implementations)) {
        if (typeof implementation === 'function')
          bound.set(name, implementation as (...args: unknown[]) => unknown)
        else bound.delete(name)
      }
    },
    isBound: (name) => bound.has(name),
    unbindAll: () => bound.clear(),
  }
  return new Proxy(Object.freeze({ ...controls }), {
    get(target, property) {
      if (typeof property !== 'string') return undefined
      if (CONTROLS.has(property)) return target[property as keyof typeof target]
      if (NOT_COMMANDS.has(property)) return undefined
      let command = stable.get(property)
      if (!command) {
        command = (...args: unknown[]) => call(property, args)
        stable.set(property, command)
      }
      return command
    },
  }) as unknown as CommandPort<C>
}
