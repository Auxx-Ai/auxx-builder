/** The worker of the `pdf.snap-classes` job (`./snap-classes.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { snapClassesJob } from './snap-classes'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('snap-classes')

serveJobs({ 'pdf.snap-classes': snapClassesJob })
