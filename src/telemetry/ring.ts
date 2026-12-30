/**
 * The recorder's storage: a span ring in preallocated typed arrays, so recording a span writes
 * numbers into slots and allocates nothing, and a small time-pruned list for the rarer records
 * (interactions, frames, long frames, inputs). Both keep `RING_WINDOW_MS` by time.
 */
import { RING_WINDOW_MS, type SpanRecord } from './types'

/** Slots allocated up front; the ring doubles only while its oldest span is still in the window. */
const INITIAL_SPANS = 4096
/** Past this the oldest span is overwritten even when it is younger than the window. */
const MAX_SPANS = 1 << 18

export class SpanRing {
  private capacity: number
  private ids: Int32Array
  private parents: Int32Array
  private interactions: Int32Array
  private starts: Float64Array
  private durations: Float64Array
  private names: string[]
  private threads: string[]
  /** Index of the oldest kept span. */
  private head = 0
  private size = 0
  /** Spans written since the ring was made; the sequence number of the next write. */
  written = 0

  constructor(
    initial = INITIAL_SPANS,
    private readonly max = MAX_SPANS,
    private readonly windowMs = RING_WINDOW_MS,
  ) {
    this.capacity = initial
    this.ids = new Int32Array(initial)
    this.parents = new Int32Array(initial)
    this.interactions = new Int32Array(initial)
    this.starts = new Float64Array(initial)
    this.durations = new Float64Array(initial)
    this.names = new Array<string>(initial).fill('')
    this.threads = new Array<string>(initial).fill('')
  }

  get length(): number {
    return this.size
  }

  write(
    id: number,
    name: string,
    start: number,
    duration: number,
    parent: number,
    interaction: number,
    thread: string,
    now: number,
  ): void {
    this.evict(now)
    if (this.size === this.capacity) {
      if (this.capacity < this.max) this.grow()
      else {
        this.head = (this.head + 1) % this.capacity
        this.size--
      }
    }
    const i = (this.head + this.size) % this.capacity
    this.ids[i] = id
    this.names[i] = name
    this.starts[i] = start
    this.durations[i] = duration
    this.parents[i] = parent
    this.interactions[i] = interaction
    this.threads[i] = thread
    this.size++
    this.written++
  }

  /** The kept spans that ended within the window before `now`, oldest written first. */
  records(now: number, keep?: (span: SpanRecord) => boolean): SpanRecord[] {
    return this.collect(0, now, keep)
  }

  /** The spans written since sequence number `seq` (`written` at an earlier read). */
  since(seq: number, now: number): SpanRecord[] {
    const skip = Math.max(0, this.size - (this.written - seq))
    return this.collect(skip, now)
  }

  private collect(skip: number, now: number, keep?: (span: SpanRecord) => boolean): SpanRecord[] {
    const out: SpanRecord[] = []
    const limit = now - this.windowMs
    for (let k = skip; k < this.size; k++) {
      const i = (this.head + k) % this.capacity
      if (this.starts[i] + this.durations[i] < limit) continue
      const span: SpanRecord = {
        id: this.ids[i],
        name: this.names[i],
        start: this.starts[i],
        duration: this.durations[i],
        parent: this.parents[i],
        interaction: this.interactions[i],
        thread: this.threads[i],
      }
      if (!keep || keep(span)) out.push(span)
    }
    return out
  }

  /** Drops spans from the oldest end while they ended before the window. */
  private evict(now: number): void {
    const limit = now - this.windowMs
    while (this.size > 0 && this.starts[this.head] + this.durations[this.head] < limit) {
      this.head = (this.head + 1) % this.capacity
      this.size--
    }
  }

  private grow(): void {
    const next = Math.min(this.capacity * 2, this.max)
    const reorder = <A extends Int32Array | Float64Array>(from: A, to: A): A => {
      for (let k = 0; k < this.size; k++) to[k] = from[(this.head + k) % this.capacity]
      return to
    }
    this.ids = reorder(this.ids, new Int32Array(next))
    this.parents = reorder(this.parents, new Int32Array(next))
    this.interactions = reorder(this.interactions, new Int32Array(next))
    this.starts = reorder(this.starts, new Float64Array(next))
    this.durations = reorder(this.durations, new Float64Array(next))
    const names = new Array<string>(next).fill('')
    const threads = new Array<string>(next).fill('')
    for (let k = 0; k < this.size; k++) {
      names[k] = this.names[(this.head + k) % this.capacity]
      threads[k] = this.threads[(this.head + k) % this.capacity]
    }
    this.names = names
    this.threads = threads
    this.head = 0
    this.capacity = next
  }
}

/**
 * Records kept for `windowMs` after their end (`endOf`; an open record's end is `Infinity`), pruned
 * from the oldest end as new ones arrive. Records are added in roughly time order.
 */
export class TimedList<T> {
  private items: T[] = []
  private head = 0

  constructor(
    private readonly endOf: (item: T) => number,
    private readonly windowMs = RING_WINDOW_MS,
  ) {}

  push(item: T, now: number): void {
    this.prune(now)
    this.items.push(item)
  }

  prune(now: number): void {
    const limit = now - this.windowMs
    while (this.head < this.items.length && this.endOf(this.items[this.head]) < limit) this.head++
    if (this.head > 256 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head)
      this.head = 0
    }
  }

  /** The kept records, oldest first (a new array). */
  list(now: number): T[] {
    this.prune(now)
    return this.items.slice(this.head)
  }

  /** The newest record for which `match` holds, or null. */
  findLast(match: (item: T) => boolean): T | null {
    for (let i = this.items.length - 1; i >= this.head; i--)
      if (match(this.items[i])) return this.items[i]
    return null
  }
}
