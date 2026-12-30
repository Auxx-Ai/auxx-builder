/** The worker of the `pdf.index-passes` job (`./page-passes.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { pagePassesJob } from './page-passes'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('page-passes')

serveJobs({ 'pdf.index-passes': pagePassesJob })
