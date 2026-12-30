/** The worker of the `pdf.overlay` job (`./overlay-job.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { overlayJob } from './overlay-job'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('overlay')

serveJobs({ 'pdf.overlay': overlayJob })
