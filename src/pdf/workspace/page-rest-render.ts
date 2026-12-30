/**
 * The one render owed after quiet page changes (`quietPageChange` answering `'until-rest'`): what is
 * not scoped to the page follows once the view stops, so a scroll across pages does not render the
 * whole app at each page boundary.
 */
export interface PageRestRender {
  /** A page changed without a render: one is owed when the view rests. */
  owe(): void
  /** The camera moved: an owed render waits for the view to rest. */
  moved(): void
  /** The app rendered anyway, or is going away: nothing is owed. */
  cancel(): void
}

export function createPageRestRender(render: () => void, restMs: number): PageRestRender {
  let timer: ReturnType<typeof setTimeout> | null = null
  const stop = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const wait = () => {
    stop()
    timer = setTimeout(() => {
      timer = null
      render()
    }, restMs)
  }
  return {
    owe: wait,
    moved: () => {
      if (timer !== null) wait()
    },
    cancel: stop,
  }
}
