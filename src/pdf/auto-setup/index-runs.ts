/**
 * Auto-setup's runs of the drawing index: the steps' background runs over the app's drawing index
 * service, each asked for once per key for the service's life (a page load), started as on open
 * (`auto`: only a drawing set, waiting while a PDF view moves).
 */
import type { DrawingIndexService } from '../drawing-index/service'
import type { AutoSetupIndexRuns } from './step'

/** The keys asked for per service. */
const asked = new WeakMap<DrawingIndexService, Set<string>>()

export function serviceIndexRuns(service: DrawingIndexService): AutoSetupIndexRuns {
  let keys = asked.get(service)
  if (!keys) asked.set(service, (keys = new Set()))
  const once = keys
  return {
    request(documentId, passes, key) {
      if (once.has(key)) return
      once.add(key)
      void service.request(documentId, { passes: [...passes], auto: true }).then(
        // Not readable yet (a PDF still being imported): the next recompute asks again.
        (status) => 'refusal' in status && once.delete(key),
        () => once.delete(key),
      )
    },
    state: (documentId) => service.status(documentId)?.state ?? null,
    subscribe: (listener) => service.subscribe(listener),
  }
}
