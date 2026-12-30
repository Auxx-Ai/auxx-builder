/** The worker of the `pdf.visual-search` job (`./search-job.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { visualSearchJob } from './search-job'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('search-job')

serveJobs({ 'pdf.visual-search': visualSearchJob })
