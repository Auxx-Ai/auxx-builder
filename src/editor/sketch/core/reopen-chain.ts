/**
 * Reopening a just-closed Line (`chain`) sketch loop so Backspace or sketch Undo removes the
 * closing segment and returns to drawing from the last placed vertex instead of discarding the
 * whole loop.
 */
import type { SketchChain } from '../../../geometry/sketch'
import type { SketchVertex } from '../../../model/sketch'
import { reopenChainTool } from '../chain-tool'
import { initialGripEdit } from '../grip-edit'
import type { SketchToolOutput } from '../tool-types'
import type { SketchCoreMachine } from './machine'
import type { SketchCoreSession } from './session'

export interface LastClosedChain<S extends SketchCoreSession = SketchCoreSession> {
  chains: readonly SketchChain[]
  previousSession: S
  vertices: readonly SketchVertex[]
}

/** Whether `machine` holds a just-closed Line chain that Backspace or Undo can reopen. */
export function machineCanReopenLastClosedChain(machine: SketchCoreMachine): boolean {
  const saved = machine.lastClosedChain
  return (
    !!saved &&
    !!machine.session &&
    machine.session.chains === saved.chains &&
    machine.toolState?.tool === 'chain' &&
    !machine.toolState.axis &&
    machine.toolState.vertices.length === 0
  )
}

/**
 * Reopens a just-closed Line chain as an active open chain with its closing segment removed,
 * restoring the session before the close (`undoSession` if given, else the saved previous
 * session). Returns null when no just-closed chain is available to reopen.
 */
export function machineReopenLastClosedChain<S extends SketchCoreSession>(
  machine: SketchCoreMachine<S>,
  undoSession?: (session: S) => S,
): SketchCoreMachine<S> | null {
  if (!machineCanReopenLastClosedChain(machine)) return null
  const saved = machine.lastClosedChain!
  const pointer = machine.toolState?.tool === 'chain' ? machine.toolState.pointer : null
  const { lastClosedChain: _gone, ...rest } = machine
  return {
    ...rest,
    tool: 'chain',
    toolState: reopenChainTool(saved.vertices, pointer),
    grip: initialGripEdit(),
    session: undoSession ? undoSession(machine.session!) : saved.previousSession,
  }
}

export function withoutLastClosedChain<M extends SketchCoreMachine>(machine: M): M {
  if (!machine.lastClosedChain) return machine
  const { lastClosedChain: _gone, ...rest } = machine
  return rest as M
}

/**
 * Captures the just-closed chain snapshot when a non-axis Line (`chain`) tool closes a loop and
 * advances the session without error.
 */
export function captureLastClosedChain<S extends SketchCoreSession>(
  output: SketchToolOutput | undefined,
  previousSession: S | null,
  nextSession: S | null,
  regionError: string,
): LastClosedChain<S> | undefined {
  if (
    regionError ||
    output?.tool !== 'chain' ||
    !output.closed ||
    output.axis ||
    !previousSession ||
    !nextSession ||
    nextSession === previousSession
  )
    return undefined
  return {
    chains: nextSession.chains,
    previousSession,
    vertices: output.vertices.map((v) => ({ ...v })),
  }
}
