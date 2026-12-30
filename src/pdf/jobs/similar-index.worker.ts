/** The worker of the `pdf.similar-index` job (`./similar-index.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { similarIndexJob } from './similar-index'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('similar-index')

serveJobs({ 'pdf.similar-index': similarIndexJob })
