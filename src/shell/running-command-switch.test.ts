import { describe, expect, it, vi } from 'vitest'
import { dismissedChoice, settleRunningCommand, waitUntil } from './running-command-switch'

const command = (finished: boolean | Promise<boolean> = true) => ({
  finish: vi.fn(() => finished),
  cancel: vi.fn(),
})

describe('settleRunningCommand', () => {
  it('lets the switch go on without asking when nothing runs', async () => {
    const ask = vi.fn()
    expect(await settleRunningCommand(null, ask)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('stays on Stay and touches nothing', async () => {
    const running = command()
    expect(await settleRunningCommand(running, async () => 'stay')).toBe(false)
    expect(running.finish).not.toHaveBeenCalled()
    expect(running.cancel).not.toHaveBeenCalled()
  })

  it('cancels on Cancel and goes on', async () => {
    const running = command()
    expect(await settleRunningCommand(running, async () => 'cancel')).toBe(true)
    expect(running.cancel).toHaveBeenCalledOnce()
  })

  it('finishes on Finish, and stays (keeping the command) when Finish is refused', async () => {
    expect(await settleRunningCommand(command(Promise.resolve(true)), async () => 'finish')).toBe(
      true,
    )
    const refused = command(false)
    const onRefused = vi.fn()
    expect(await settleRunningCommand(refused, async () => 'finish', onRefused)).toBe(false)
    expect(refused.cancel).not.toHaveBeenCalled()
    expect(onRefused).toHaveBeenCalledOnce()
    const throwing = { finish: () => Promise.reject(new Error('x')), cancel: vi.fn() }
    expect(await settleRunningCommand(throwing, async () => 'finish')).toBe(false)
  })
})

describe('settleRunningCommand in a forced switch (WS7, WS16)', () => {
  it('never stays: Stay cancels, and a refused Finish cancels the command', async () => {
    const stayed = command()
    expect(await settleRunningCommand(stayed, async () => 'stay', undefined, true)).toBe(true)
    expect(stayed.cancel).toHaveBeenCalledOnce()
    const refused = command(false)
    const onRefused = vi.fn()
    expect(await settleRunningCommand(refused, async () => 'finish', onRefused, true)).toBe(true)
    expect(onRefused).toHaveBeenCalledOnce()
    expect(refused.cancel).toHaveBeenCalledOnce()
    const finished = command(true)
    expect(await settleRunningCommand(finished, async () => 'finish', undefined, true)).toBe(true)
    expect(finished.cancel).not.toHaveBeenCalled()
  })

  it('answers a dismissed question with Cancel when forced, else Stay', () => {
    expect(dismissedChoice(true)).toBe('cancel')
    expect(dismissedChoice(false)).toBe('stay')
  })
})

describe('waitUntil', () => {
  it('resolves once the check holds, or false after the timeout', async () => {
    let done = false
    setTimeout(() => {
      done = true
    }, 5)
    expect(await waitUntil(() => done, { stepMs: 1, timeoutMs: 500 })).toBe(true)
    expect(await waitUntil(() => false, { stepMs: 1, timeoutMs: 10 })).toBe(false)
  })
})
