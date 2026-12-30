import { describe, expect, it, vi } from 'vitest'
import { createCommandPort, UnboundCommandError } from './commands'

interface TestCommands {
  edit: (value: number) => string | null
  undo: (redo?: boolean) => void
}

describe('command port', () => {
  it('keeps one function per command, which calls the latest binding', () => {
    const commands = createCommandPort<TestCommands>({ dev: true })
    const edit = commands.edit
    commands.bind({ edit: (value) => `first ${value}` })
    commands.bind({ edit: (value) => `second ${value}`, undo: () => {} })
    expect(commands.edit).toBe(edit)
    expect(edit(1)).toBe('second 1')
  })

  it('keeps the bindings not named by a later bind, and unbinds one set to undefined', () => {
    const commands = createCommandPort<TestCommands>({ dev: true })
    commands.bind({ edit: () => null, undo: () => {} })
    commands.bind({ edit: undefined })
    expect(commands.isBound('undo')).toBe(true)
    expect(commands.isBound('edit')).toBe(false)
  })

  it('throws naming the command when an unbound one is called in development', () => {
    const commands = createCommandPort<TestCommands>({ dev: true })
    expect(() => commands.undo()).toThrow(UnboundCommandError)
    expect(() => commands.undo()).toThrow(/undo/)
  })

  it('reports an unbound call and returns undefined in production', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const commands = createCommandPort<TestCommands>({ dev: false })
    expect(commands.edit(1)).toBeUndefined()
    expect(report.mock.calls[0]?.[0]).toBeInstanceOf(UnboundCommandError)
  })

  it('tells onCall of each call with a summary of its result', () => {
    const calls: [string, string][] = []
    const commands = createCommandPort<TestCommands>({
      dev: true,
      onCall: (name, result) => calls.push([name, result]),
    })
    commands.bind({ edit: () => null })
    commands.edit(1)
    expect(calls).toEqual([['edit', 'null']])
  })

  it('is not mistaken for a promise', async () => {
    const commands = createCommandPort<TestCommands>({ dev: true })
    await expect(Promise.resolve(commands)).resolves.toBe(commands)
  })
})
