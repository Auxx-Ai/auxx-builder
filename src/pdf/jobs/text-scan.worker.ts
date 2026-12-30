/** The worker of the `pdf.text-scan` job (`./text-scan.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { textScanJob } from './text-scan'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('text-scan')

serveJobs({ 'pdf.text-scan': textScanJob })
