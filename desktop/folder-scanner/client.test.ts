import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { createScannerClient, type ScannerProcess } from './client.ts'
import type { ScannerMessage, ScannerRequest } from './protocol.ts'

class FakeProcess extends EventEmitter implements ScannerProcess {
  readonly sent: ScannerRequest[] = []
  killed = false
  postMessage(message: ScannerRequest): void {
    this.sent.push(message)
  }
  kill(): boolean {
    this.killed = true
    return true
  }
  answer(message: ScannerMessage): void {
    this.emit('message', message)
  }
}

function setup() {
  let now = 0
  const processes: FakeProcess[] = []
  let check: (() => void) | null = null
  const client = createScannerClient({
    spawn: () => {
      const child = new FakeProcess()
      processes.push(child)
      return child
    },
    stallMs: 60_000,
    now: () => now,
    setInterval: (callback) => {
      check = callback
      return 1
    },
    clearInterval: () => {
      check = null
    },
  })
  return {
    client,
    processes,
    advance(ms: number) {
      now += ms
      check?.()
    },
    get watching() {
      return check !== null
    },
  }
}

const request = { root: '/x', includeSubfolders: true }

test('a scan goes to the process, started on first use, and its result comes back', async () => {
  const fake = setup()
  const { client, processes } = fake
  assert.equal(processes.length, 0)
  const scan = client.scan(request)
  assert.equal(processes.length, 1)
  assert.equal(fake.watching, true, 'silence is watched while a scan is in flight')
  const sent = processes[0]?.sent[0]
  assert.equal(sent?.type, 'scan')
  processes[0]?.answer({
    type: 'result',
    id: sent?.id ?? 0,
    result: { status: 'complete', files: [], at: 5 },
  })
  assert.deepEqual(await scan, { status: 'complete', files: [], at: 5 })
  assert.equal(fake.watching, false, 'and no longer after')
})

test('I2, PF10: a silent scan restarts the process; the others in flight are thrown away', async () => {
  const setupResult = setup()
  const { client, processes } = setupResult
  const slow = client.scan(request)
  setupResult.advance(30_000)
  const other = client.scan({ root: '/y', includeSubfolders: true })
  // The second scan reports progress; the first stays silent.
  const otherId = processes[0]?.sent[1]?.id ?? 0
  setupResult.advance(29_000)
  processes[0]?.answer({ type: 'progress', id: otherId, entries: 500 })
  setupResult.advance(1_000)
  assert.equal((await slow).status, 'unreachable')
  assert.deepEqual(await slow, { status: 'unreachable', code: 'STALLED', at: 60_000 })
  assert.deepEqual(await other, { status: 'partial', code: 'SCANNER_RESTART', at: 60_000 })
  assert.equal(processes[0]?.killed, true)
  assert.equal(client.restarts, 1)
  assert.equal(setupResult.watching, false)
  // The next scan starts a fresh process; late answers of the old one are ignored.
  const next = client.scan(request)
  assert.equal(processes.length, 2)
  processes[0]?.answer({
    type: 'result',
    id: processes[1]?.sent[0]?.id ?? 0,
    result: { status: 'complete', files: [], at: 1 },
  })
  processes[1]?.answer({
    type: 'result',
    id: processes[1]?.sent[0]?.id ?? 0,
    result: { status: 'complete', files: [], at: 2 },
  })
  assert.deepEqual(await next, { status: 'complete', files: [], at: 2 })
})

test('a process that ends answers its scans partial; dispose kills it', async () => {
  const { client, processes } = setup()
  const scan = client.scan(request)
  processes[0]?.emit('exit', 1)
  assert.equal((await scan).status, 'partial')
  const again = client.scan(request)
  assert.equal(processes.length, 2)
  client.dispose()
  assert.equal((await again).status, 'partial')
  assert.equal(processes[1]?.killed, true)
})
