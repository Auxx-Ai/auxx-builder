/**
 * The worker of the `pdf.annotations` and `pdf.form-fields` jobs (`./annotations-job.ts`), started
 * by the job runner.
 */
import { serveJobs } from '../../jobs'
import { annotationsJob, formFieldsJob } from './annotations-job'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('annotations')

serveJobs({ 'pdf.annotations': annotationsJob, 'pdf.form-fields': formFieldsJob })
