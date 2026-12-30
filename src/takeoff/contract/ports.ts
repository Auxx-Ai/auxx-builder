/**
 * Where the reader and the write port are found. The PDF side lends them (`src/ui` and the
 * Estimator app ask), as the router lends the estimate link, loaded on first use so a route that
 * never asks loads no PDF code. The two `NO_` objects are what asking answers where nothing is
 * lent (a target without the PDF app).
 */
import type { TakeoffReader, TakeoffSummary } from './reader'
import type { TakeoffRefusal, TakeoffWritePort } from './write-port'

export interface TakeoffPorts {
  reader: TakeoffReader
  writes: TakeoffWritePort
}

/** The refusal where no port is lent. */
export const NO_TAKEOFF_PORT: TakeoffRefusal = {
  code: 'unavailable',
  message: 'The takeoff cannot be edited here.',
}

const emptySummary = (projectId: string): TakeoffSummary => ({
  projectId,
  revision: '',
  scopes: [],
  elements: [],
  tables: [],
  bids: [],
  coverage: { complete: true, sheets: 0, covered: 0 },
})

/** Reads as a project with no rows. */
export const NO_TAKEOFF_READER: TakeoffReader = {
  summary: async (projectId) => emptySummary(projectId),
  elementRows: async ({ elementId }) => ({
    status: 'rows',
    elementId,
    revision: '',
    rows: [],
    coverage: { complete: true, sheets: 0, covered: 0 },
  }),
  rowBids: async ({ bidId }) => ({ bidId, revision: '', rows: [], unjoinedPasses: 0 }),
  subscribe: () => () => {},
}

/** Refuses every write. */
export const NO_TAKEOFF_WRITES: TakeoffWritePort = {
  writeTakeoffValue: async () => ({ ok: false, refusal: NO_TAKEOFF_PORT }),
  writeTakeoffValues: async () => ({ status: 'refused', steps: [] }),
  undoTakeoffWrite: async () => ({ ok: false, refusal: NO_TAKEOFF_PORT }),
  redoTakeoffWrite: async () => ({ ok: false, refusal: NO_TAKEOFF_PORT }),
}

let loader: (() => Promise<TakeoffPorts>) | null = null
let loaded: Promise<TakeoffPorts> | null = null

/** Lends the ports' loader; returns the unregistration. The latest lent answers. */
export function lendTakeoffPorts(load: () => Promise<TakeoffPorts>): () => void {
  loader = load
  loaded = null
  return () => {
    if (loader !== load) return
    loader = null
    loaded = null
  }
}

/** The lent ports, loaded on first use, else the `NO_` ones. */
export async function takeoffPorts(): Promise<TakeoffPorts> {
  if (!loader) return { reader: NO_TAKEOFF_READER, writes: NO_TAKEOFF_WRITES }
  loaded ??= loader().catch((error: unknown) => {
    loaded = null
    throw error
  })
  return loaded
}
