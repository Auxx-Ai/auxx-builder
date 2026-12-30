/**
 * The runtime's registries: features add themselves here instead of to the central lists of
 * `foundation-editor.tsx`.
 *
 * - `cancel` replaces the body of `resetDraft`: `cancelAll()` cancels every registered draft.
 * - `activity` replaces the hand-written "is something running" predicates: each running thing is
 *   registered once, and each consumer asks about its own explicit list of ids (`anyRunning`), so
 *   consumers that disagree about what counts keep their own meaning.
 * - `commitGuards` and `amendSteps` replace the copies in refs that `commit` reads.
 * - `handlerGates` replaces the three handler gating passes (group edit, view-only, sheet-only).
 *
 * Every registry keeps registration order, and asks or runs its entries in that order. `register`
 * returns its `unregister`, which removes that entry only and may be called any number of times.
 * An entry registered or removed while a registry runs takes effect from its next run.
 *
 * `bind(name, value)` is `register` for code that runs on every render (as `commands.bind`): it
 * replaces the value of the entry of that name in place, keeping its position, or adds one. Where
 * the owners of a registry are declared in another order than the one it must run in,
 * `reserve(names)` fixes the positions first; a reserved name runs only once something is bound
 * to it, and an entry still unbound when the registry runs is reported (`dev`: thrown).
 */

/** Removes what `register` added; calling it again does nothing. */
export type Unregister = () => void

/** Why something is refused (a message for the user), or null when it is allowed. */
export type Refusal = string | null

interface Entry<T> {
  readonly name: string
  readonly value: T
}

interface Slot<T> {
  readonly name: string
  /** Stable for the slot's life: `bind` replaces the slot, `unregister` finds it by key. */
  readonly key: object
  readonly bound: boolean
  readonly value: T | undefined
}

/** A reserved entry nothing was bound to when its registry ran. */
export class UnboundEntryError extends Error {
  constructor(
    readonly registry: string,
    readonly names: readonly string[],
  ) {
    super(`The ${registry} registry ran with nothing bound to: ${names.join(', ')}.`)
    this.name = 'UnboundEntryError'
  }
}

export interface RegistryOptions {
  /** Development: running with an unbound reserved entry throws (default: reported, skipped). */
  dev?: boolean
}

/** An ordered list of named entries with idempotent removal, in-place rebinding and reservations. */
class Ordered<T> {
  private slots: Slot<T>[] = []

  constructor(
    private readonly registry: string,
    private readonly options: RegistryOptions = {},
  ) {}

  private removal(key: object): Unregister {
    return () => {
      this.slots = this.slots.filter((slot) => slot.key !== key)
    }
  }

  add(name: string, value: T): Unregister {
    const key = {}
    this.slots = [...this.slots, { name, key, bound: true, value }]
    return this.removal(key)
  }

  bind(name: string, value: T): Unregister {
    const existing = this.slots.find((slot) => slot.name === name)
    if (!existing) return this.add(name, value)
    const next: Slot<T> = { name, key: existing.key, bound: true, value }
    this.slots = this.slots.map((slot) => (slot === existing ? next : slot))
    return this.removal(existing.key)
  }

  reserve(names: readonly string[]): void {
    const missing = names.filter((name) => !this.slots.some((slot) => slot.name === name))
    if (missing.length)
      this.slots = [
        ...this.slots,
        ...missing.map((name) => ({ name, key: {}, bound: false, value: undefined })),
      ]
  }

  names(): string[] {
    return this.slots.map((slot) => slot.name)
  }

  unbound(): string[] {
    return this.slots.filter((slot) => !slot.bound).map((slot) => slot.name)
  }

  /** The bound entries now, in order (a later change does not alter the list). */
  list(): readonly Entry<T>[] {
    return this.slots.filter((slot) => slot.bound) as Entry<T>[]
  }

  /** `list()` for a run: an unbound reserved entry is reported first (thrown in development). */
  run(): readonly Entry<T>[] {
    const unbound = this.unbound()
    if (unbound.length) {
      const error = new UnboundEntryError(this.registry, unbound)
      if (this.options.dev) throw error
      console.error(error)
    }
    return this.list()
  }
}

/** First non-null refusal of `ask` over `entries`, in order. */
function firstRefusal<T>(entries: readonly Entry<T>[], ask: (value: T) => Refusal): Refusal {
  for (const entry of entries) {
    const refusal = ask(entry.value)
    if (refusal !== null) return refusal
  }
  return null
}

/** What registering by name offers on every registry. */
export interface NamedRegistry<T> {
  register(name: string, value: T): Unregister
  /** Registers or replaces the entry `name` in place (`commands.bind` for one entry). */
  bind(name: string, value: T): Unregister
  /** Fixes the positions of `names` not registered yet, in this order (idempotent). */
  reserve(names: readonly string[]): void
  /** Every entry's name in run order, reserved ones included. */
  names(): string[]
  /** The reserved names nothing is bound to yet. */
  unbound(): string[]
}

function named<T>(entries: Ordered<T>): NamedRegistry<T> {
  return {
    register: (name, value) => entries.add(name, value),
    bind: (name, value) => entries.bind(name, value),
    reserve: (names) => entries.reserve(names),
    names: () => entries.names(),
    unbound: () => entries.unbound(),
  }
}

export interface CancelRegistry extends NamedRegistry<() => void> {
  /** Runs every cancel in registration order; returns the names that ran. */
  cancelAll(): string[]
}

export function createCancelRegistry(options: RegistryOptions = {}): CancelRegistry {
  const entries = new Ordered<() => void>('cancel', options)
  return {
    ...named(entries),
    cancelAll() {
      const ran: string[] = []
      for (const { name, value } of entries.run()) {
        value()
        ran.push(name)
      }
      return ran
    },
  }
}

/** Something that can be running: a tool, a gesture, a session, an export. */
export interface Activity {
  readonly id: string
  running(): boolean
  /** Why Finish cannot end it now, or null; asked only while it runs. */
  finishRefusal?(): Refusal
}

export interface ActivityRegistry {
  register(activity: Activity): Unregister
  /** Registers or replaces the activity of `activity.id` in place. */
  bind(activity: Activity): Unregister
  /** The id of the first registered activity that is running, or null. */
  runningActivity(): string | null
  /** Whether any activity is running. */
  isBusy(): boolean
  /**
   * Whether any of `ids` is running, asked in the order of `ids` (it stops at the first that
   * runs). An id nothing is registered for is not running.
   */
  anyRunning(ids: readonly string[]): boolean
  /** The first refusal of a running activity's `finishRefusal`, or null. */
  finishRefusal(): Refusal
}

export function createActivityRegistry(): ActivityRegistry {
  const entries = new Ordered<Activity>('activity')
  const runningActivity = () =>
    entries.list().find((entry) => entry.value.running())?.value.id ?? null
  return {
    register: (activity) => entries.add(activity.id, activity),
    bind: (activity) => entries.bind(activity.id, activity),
    runningActivity,
    isBusy: () => runningActivity() !== null,
    anyRunning(ids) {
      const list = entries.list()
      return ids.some((id) => list.some((entry) => entry.name === id && entry.value.running()))
    },
    finishRefusal: () =>
      firstRefusal(entries.list(), (activity) =>
        activity.running() ? (activity.finishRefusal?.() ?? null) : null,
      ),
  }
}

export interface CommitGuardRegistry<Candidate>
  extends NamedRegistry<(candidate: Candidate) => Refusal> {
  /** The first guard's refusal, in registration order (later guards are not asked); or null. */
  check(candidate: Candidate): Refusal
}

export function createCommitGuardRegistry<Candidate>(
  options: RegistryOptions = {},
): CommitGuardRegistry<Candidate> {
  const entries = new Ordered<(candidate: Candidate) => Refusal>('commit guard', options)
  return {
    ...named(entries),
    check: (candidate) => firstRefusal(entries.run(), (guard) => guard(candidate)),
  }
}

/**
 * A step that amends a commit's candidate: it changes the candidate in place, or returns the
 * candidate that replaces it for the next step.
 */
export type AmendStep<Candidate> = (candidate: Candidate) => Candidate | undefined

export interface AmendStepRegistry<Candidate> extends NamedRegistry<AmendStep<Candidate>> {
  /** Runs every step in registration order; returns the amended candidate. */
  apply(candidate: Candidate): Candidate
}

export function createAmendStepRegistry<Candidate>(
  options: RegistryOptions = {},
): AmendStepRegistry<Candidate> {
  const entries = new Ordered<AmendStep<Candidate>>('amend step', options)
  return {
    ...named(entries),
    apply(candidate) {
      let current = candidate
      for (const { value: step } of entries.run()) {
        const next = step(current)
        if (next !== undefined) current = next
      }
      return current
    },
  }
}

/** One gating pass over the actions (group edit, view-only, sheet-only). */
export interface HandlerGate<Surface extends string = string> {
  /** The surfaces it gates (action handlers, toolbar buttons …); every one when omitted. */
  readonly surfaces?: readonly Surface[]
  /** Whether it gates now (group edit mode is open, the design is view only …). */
  active(): boolean
  /**
   * Its refusal of `actionId` on `surface` while active, or null to let it through. An empty
   * refusal refuses without a message of its own.
   */
  refusal(actionId: string, surface: Surface): Refusal
  /** How a refused handler reports the refusal (a gesture error, a toast). */
  report?(refusal: string): void
}

/** A refusal and the gate that made it. */
export interface GateRefusal<Surface extends string = string> {
  readonly gate: string
  readonly refusal: string
  readonly report?: HandlerGate<Surface>['report']
}

export interface HandlerGateRegistry<Surface extends string = string> {
  register(name: string, gate: HandlerGate<Surface>): Unregister
  bind(name: string, gate: HandlerGate<Surface>): Unregister
  /** The first refusal of `actionId` among the active gates of `surface`, in order; or null. */
  refusal(actionId: string, surface: Surface): GateRefusal<Surface> | null
  /**
   * The first active gate of `surface`, which alone decides there (later active gates are not
   * asked); or null when none is active.
   */
  deciding(surface: Surface): {
    readonly gate: string
    refusal(actionId: string): Refusal
  } | null
}

export function createHandlerGateRegistry<
  Surface extends string = string,
>(): HandlerGateRegistry<Surface> {
  const entries = new Ordered<HandlerGate<Surface>>('handler gate')
  const activeOn = (surface: Surface) =>
    entries
      .list()
      .filter(
        ({ value }) => (!value.surfaces || value.surfaces.includes(surface)) && value.active(),
      )
  return {
    register: (name, gate) => entries.add(name, gate),
    bind: (name, gate) => entries.bind(name, gate),
    refusal(actionId, surface) {
      for (const { name, value } of activeOn(surface)) {
        const refusal = value.refusal(actionId, surface)
        if (refusal !== null)
          return { gate: name, refusal, ...(value.report ? { report: value.report } : {}) }
      }
      return null
    },
    deciding(surface) {
      const first = activeOn(surface)[0]
      return first
        ? { gate: first.name, refusal: (actionId) => first.value.refusal(actionId, surface) }
        : null
    },
  }
}

export interface EditorRegistries<Candidate = unknown, Surface extends string = string> {
  readonly cancel: CancelRegistry
  readonly activity: ActivityRegistry
  readonly commitGuards: CommitGuardRegistry<Candidate>
  readonly amendSteps: AmendStepRegistry<Candidate>
  readonly handlerGates: HandlerGateRegistry<Surface>
}

export function createRegistries<Candidate = unknown, Surface extends string = string>(
  options: RegistryOptions = {},
): EditorRegistries<Candidate, Surface> {
  return {
    cancel: createCancelRegistry(options),
    activity: createActivityRegistry(),
    commitGuards: createCommitGuardRegistry<Candidate>(options),
    amendSteps: createAmendStepRegistry<Candidate>(options),
    handlerGates: createHandlerGateRegistry<Surface>(),
  }
}
