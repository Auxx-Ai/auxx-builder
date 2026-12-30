/**
 * Refusals that name the next step: a tool refuses only when nothing could be done, and then says
 * what to do instead. Shared wordings of the refusals more than one kind's tools give.
 */

/**
 * The refusal of an `apply_batch` whose operation `index` (running `tool`) was refused with
 * `reason`: nothing was changed (all or nothing), and the next step.
 */
export const batchOperationRefusal = (index: number, tool: string, reason: string): string => {
  const said = reason.trim()
  const stop = /[.!?)]$/.test(said) ? '' : '.'
  return `Operation ${index} (${tool}): ${said}${stop} Nothing in the batch was changed: fix or leave out operation ${index}, then run apply_batch again (dryRun: true checks it first).`
}
