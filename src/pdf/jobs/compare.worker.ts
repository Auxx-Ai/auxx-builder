/** The worker of the `pdf.compare` job (`./compare.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { compareJob } from './compare'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('compare')

serveJobs({ 'pdf.compare': compareJob })
