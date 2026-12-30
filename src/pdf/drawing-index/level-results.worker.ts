/** The one worker of the level results (`./level-results.ts`, LR17), started by its client. */
import { serveJobs } from '../../jobs'
import { browserDrawingIndexStore } from '../../persistence/drawing-index-store'
import { createLevelEngine, LEVEL_RESULTS_JOB } from './level-results'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('level-results')

const engine = createLevelEngine(browserDrawingIndexStore)

serveJobs({ [LEVEL_RESULTS_JOB]: (input) => engine.handle(input) })
