/** The worker of the `pdf.detect-rooms` job (`./detect-rooms.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { detectRoomsJob } from './detect-rooms'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('detect-rooms')

serveJobs({ 'pdf.detect-rooms': detectRoomsJob })
