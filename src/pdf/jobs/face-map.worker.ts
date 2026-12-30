/** The worker of the `pdf.face-map` job (`./face-map.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { faceMapJob } from './face-map'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('face-map')

serveJobs({ 'pdf.face-map': faceMapJob })
