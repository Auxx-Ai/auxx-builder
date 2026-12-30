/**
 * One pdf.js worker for every document opened here.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { resetSharedPdfWorker, sharedPdfWorker } from './index'

class FakeWorker {
  static started = 0
  destroyed = false
  constructor(readonly params: { verbosity?: number }) {
    FakeWorker.started += 1
  }
}

afterEach(() => {
  resetSharedPdfWorker()
  FakeWorker.started = 0
})

describe('shared pdf.js worker', () => {
  it('starts one worker for every document', () => {
    const first = sharedPdfWorker({ PDFWorker: FakeWorker }, 1, true)
    const second = sharedPdfWorker({ PDFWorker: FakeWorker }, 1, true)
    expect(first).toBeInstanceOf(FakeWorker)
    expect(second).toBe(first)
    expect(FakeWorker.started).toBe(1)
    expect(first?.params).toEqual({ verbosity: 1 })
  })

  it('starts it again once destroyed', () => {
    const first = sharedPdfWorker({ PDFWorker: FakeWorker }, 1, true)!
    first.destroyed = true
    const next = sharedPdfWorker({ PDFWorker: FakeWorker }, 1, true)
    expect(next).not.toBe(first)
    expect(FakeWorker.started).toBe(2)
  })

  it('leaves the worker to pdf.js where no worker can start', () => {
    expect(sharedPdfWorker({ PDFWorker: FakeWorker }, 1, false)).toBeUndefined()
    expect(FakeWorker.started).toBe(0)
  })
})
