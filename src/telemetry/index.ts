/**
 * App telemetry (`TEL`): import from `src/telemetry` only, never from its files. A leaf folder: it
 * imports nothing from the apps.
 */
export * from './api'
export * from './types'
export { createTelemetryStore } from './store'
export { buildLagReport, parseLagReport, serializeLagReport } from './report'
