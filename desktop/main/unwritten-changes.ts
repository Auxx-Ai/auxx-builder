/**
 * Whether any open file has changes not yet written to it (desktop app plan, D5 and D8). The
 * updater asks this before Restart to update and refuses while the answer is yes.
 *
 * Contract for DT-3 (documents as files): whatever knows about unwritten changes registers a source
 * in the main process, typically the file writer (working copy newer than the file) and, if it
 * needs one, a query to the renderer over IPC. A source answers `true` while at least one of its
 * files has unwritten changes; it may be asynchronous. A source that throws or rejects counts as
 * `true` (the safe answer). With no source registered (the library lives in the renderer's storage,
 * written within half a second), the answer is `false`.
 */
export type UnwrittenChangesSource = () => boolean | Promise<boolean>

const sources = new Map<string, UnwrittenChangesSource>()

/** Registers `source` under `name` (replacing one of the same name); returns the unregister. */
export function registerUnwrittenChangesSource(
  name: string,
  source: UnwrittenChangesSource,
): () => void {
  sources.set(name, source)
  return () => {
    if (sources.get(name) === source) sources.delete(name)
  }
}

/** True when any registered source reports unwritten changes, or fails to answer. */
export async function hasUnwrittenChanges(): Promise<boolean> {
  const answers = await Promise.all(
    [...sources.values()].map(async (source) => {
      try {
        return Boolean(await source())
      } catch {
        return true
      }
    }),
  )
  return answers.some(Boolean)
}
