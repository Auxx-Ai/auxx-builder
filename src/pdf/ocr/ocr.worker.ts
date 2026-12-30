/** The worker of the `pdf.ocr` job (`./ocr-job.ts`), started by the job runner. */
import { serveJobs } from '../../jobs'
import { startWorkerTelemetry } from '../../telemetry'
import { OCR_JOB, ocrJob } from './ocr-job'

startWorkerTelemetry('pdf-ocr')

serveJobs({ [OCR_JOB]: ocrJob })
