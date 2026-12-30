/**
 * Counters of what the PDF parts hold now (open pdf.js documents, drawing workers and their files,
 * page tiles, sheet readers, the index queue), read together by `globalThis.__auxxPerfStats()`.
 * For the memory benchmarks (`tests/benchmark/project-sheets-memory.spec.ts`) and measurements in a
 * real browser: nothing in the app reads them. Each part registers a probe once, when it is first
 * made; a probe that throws reports its error instead of a value.
 */

type Probe = () => unknown

const probes = new Map<string, Probe>()

/** Registers (or replaces) the probe `name`; the global reader is installed on first use. */
export function registerPerfProbe(name: string, read: Probe): void {
  probes.set(name, read)
  const scope = globalThis as { __auxxPerfStats?: () => Record<string, unknown> }
  scope.__auxxPerfStats ??= readPerfProbes
}

/** Every probe's value now, by name. */
export function readPerfProbes(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, read] of probes) {
    try {
      out[name] = read()
    } catch (error) {
      out[name] = `error: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  return out
}

/** A counter of things open now and opened so far (`open` / `close` pairs). */
export function perfCounter(name: string): { open(): void; close(): void } {
  let open = 0
  let total = 0
  registerPerfProbe(name, () => ({ open, total }))
  return {
    open() {
      open++
      total++
    },
    close() {
      open--
    },
  }
}
