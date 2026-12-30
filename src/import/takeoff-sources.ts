/**
 * The takeoff sources (`produces: 'takeoff'`), for the PDF app's Open and the file drop. They write
 * the vendor-free takeoff package (`takeoff-package.ts`), which the PDF app builds. Kept apart from
 * `registry.ts` so the Estimator's cost data list (and the headless Worker bundles that reach it)
 * never bundle a takeoff reader.
 */
import type { ImportSourceEntry } from './registry'
import type { TakeoffPackage } from './takeoff-package'

export const TAKEOFF_SOURCES: readonly ImportSourceEntry<TakeoffPackage>[] = [
  {
    id: 'ost',
    vendor: 'On-Screen Takeoff',
    label: 'On-Screen Takeoff project (.mdb)',
    extensions: ['.mdb'],
    produces: 'takeoff',
    loadDetect: async () => (await import('./sources/ost/detect')).detect,
    load: async () => (await import('./sources/ost/index')).source,
  },
]
