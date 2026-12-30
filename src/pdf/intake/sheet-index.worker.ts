/** The worker of the `pdf.sheet-index` job (`./sheet-index-job.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { sheetIndexJob } from './sheet-index-job'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('sheet-index')

serveJobs({ 'pdf.sheet-index': sheetIndexJob })
