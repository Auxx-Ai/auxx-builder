/** One in-flight hidden-drawing sheet read per mounted sweeper. */
export function createHiddenDrawingSweepRunner() {
  let running = false
  return {
    get running() {
      return running
    },
    async run<T>(read: () => Promise<T>, accept: (value: T | null) => void, done: () => void) {
      if (running) return false
      running = true
      try {
        let result: T | null
        try {
          result = await read()
        } catch {
          result = null
        }
        accept(result)
      } finally {
        running = false
        done()
      }
      return true
    },
  }
}
