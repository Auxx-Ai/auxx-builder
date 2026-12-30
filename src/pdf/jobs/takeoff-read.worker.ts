/** The worker of the `pdf.import-takeoff-read` job (`./takeoff-read.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { takeoffReadJob } from './takeoff-read'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('takeoff-read')

serveJobs({ 'pdf.import-takeoff-read': takeoffReadJob })
