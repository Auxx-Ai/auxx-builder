/**
 * Lists of resolved actions and ribbon tabs kept from render to render while they read the same
 * (`CC-6` round 2): an app builds its menu actions, toolbar items and ribbon tabs again on every
 * render, so a commit that changes nothing they show still hands the ribbon, the settings tile and
 * the command search new arrays, and each renders again (22 ms of the ribbon after a delete on
 * TOWER1). `keepShape` hands back the previous value while every plain value in it is the same, so a
 * memo keyed on it holds.
 *
 * Functions are the lists' event handlers (`run`, `preview`): each kept one is a trampoline that
 * calls the handler of the latest value at its place, so a kept action never runs a stale
 * handler. Only for values whose functions are called on events, never while rendering (a render
 * function or a component type would show stale output). Objects that are not plain (a React
 * element, a class instance) and stores (anything with `subscribe`, an action's `liveDisabled`)
 * are compared by identity, as is anything deeper than `MAX_DEPTH`. Array items with a string
 * `id` are matched by it, so a trampoline handed out for an action stays that action's.
 *
 * Plain TypeScript; `useKeptShape` is the one hook.
 */
import { useLayoutEffect, useRef } from 'react'

const MAX_DEPTH = 8

type AnyFunction = (...args: unknown[]) => unknown

/** The latest handler of a trampoline's place. */
const boxes = new WeakMap<AnyFunction, { fn: AnyFunction }>()

function trampoline(fn: AnyFunction): AnyFunction {
  const box = { fn }
  const call = function (this: unknown, ...args: unknown[]) {
    return box.fn.apply(this, args)
  }
  boxes.set(call, box)
  return call
}

function plain(value: object): boolean {
  if (Array.isArray(value)) return true
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return false
  // A React element is a plain object; a store is read by subscribing, not by its fields.
  if ('$$typeof' in value) return false
  return typeof (value as { subscribe?: unknown }).subscribe !== 'function'
}

const idOf = (value: unknown): string | undefined =>
  typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'
    ? (value as { id: string }).id
    : undefined

/** Whether `next` reads as `prev` (a kept value): the same plain values, handlers anywhere. */
function sameShape(prev: unknown, next: unknown, depth: number): boolean {
  if (Object.is(prev, next)) return true
  if (typeof next === 'function') return typeof prev === 'function' && boxes.has(prev as never)
  if (typeof next !== 'object' || next === null || typeof prev !== 'object' || prev === null)
    return false
  if (depth >= MAX_DEPTH || !plain(next) || !plain(prev)) return false
  if (Array.isArray(next)) {
    if (!Array.isArray(prev) || prev.length !== next.length) return false
    for (let i = 0; i < next.length; i++) if (!sameShape(prev[i], next[i], depth + 1)) return false
    return true
  }
  if (Array.isArray(prev)) return false
  const keys = Object.keys(next)
  if (keys.length !== Object.keys(prev).length) return false
  for (const key of keys)
    if (
      !Object.hasOwn(prev, key) ||
      !sameShape(
        (prev as Record<string, unknown>)[key],
        (next as Record<string, unknown>)[key],
        depth + 1,
      )
    )
      return false
  return true
}

/** Points the trampolines of `prev` (same shape as `next`) at `next`'s handlers. */
function adopt(prev: unknown, next: unknown, depth: number): void {
  if (Object.is(prev, next)) return
  if (typeof next === 'function') {
    boxes.get(prev as AnyFunction)!.fn = next as AnyFunction
    return
  }
  if (typeof next !== 'object' || next === null || depth >= MAX_DEPTH || !plain(next)) return
  if (Array.isArray(next)) {
    for (let i = 0; i < next.length; i++) adopt((prev as unknown[])[i], next[i], depth + 1)
    return
  }
  for (const key of Object.keys(next))
    adopt((prev as Record<string, unknown>)[key], (next as Record<string, unknown>)[key], depth + 1)
}

/** `next` with its handlers as trampolines, reusing the parts of `prev` that read the same. */
type Adoption = (prev: unknown, next: unknown, depth: number) => void

function build(prev: unknown, next: unknown, depth: number, accept: Adoption): unknown {
  if (typeof next === 'function') return trampoline(next as AnyFunction)
  if (typeof next !== 'object' || next === null || depth >= MAX_DEPTH || !plain(next)) return next
  if (Array.isArray(next)) {
    const before = Array.isArray(prev) ? prev : []
    const byId = new Map<string, unknown>()
    for (const item of before) {
      const id = idOf(item)
      if (id !== undefined && !byId.has(id)) byId.set(id, item)
    }
    return next.map((item, i) => {
      const id = idOf(item)
      return keepAt(id !== undefined ? byId.get(id) : before[i], item, depth + 1, accept)
    })
  }
  const before =
    typeof prev === 'object' && prev !== null && !Array.isArray(prev)
      ? (prev as Record<string, unknown>)
      : {}
  // A different id is another record: none of its handlers are carried.
  const same = idOf(next) === idOf(prev)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(next))
    out[key] = keepAt(same ? before[key] : undefined, value, depth + 1, accept)
  return out
}

function keepAt(prev: unknown, next: unknown, depth: number, accept: Adoption): unknown {
  if (prev !== undefined && sameShape(prev, next, depth)) {
    accept(prev, next, depth)
    return prev
  }
  return build(prev, next, depth, accept)
}

/**
 * `next`, or `prev` (a value `keepShape` returned) while it reads the same; either way its handlers
 * call `next`'s. Unchanged parts of a changed value are `prev`'s, so memos on them hold too.
 */
export function keepShape<T>(prev: T | undefined, next: T): T {
  return keepAt(prev, next, 0, adopt) as T
}

/**
 * Prepare a render without retargeting commands still visible in the committed UI.
 * Discarding a pending render discards only its adoptions.
 */
export function prepareShape<T>(previous: T | undefined, next: T) {
  const pending: Array<Parameters<Adoption>> = []
  const value = keepAt(previous, next, 0, (a, b, depth) => {
    if (!Object.is(a, b)) pending.push([a, b, depth])
  }) as T
  return {
    value,
    commit() {
      for (const entry of pending) adopt(...entry)
    },
  }
}

/** `keepShape` across committed renders. */
export function useKeptShape<T>(value: T): T {
  const kept = useRef<T | undefined>(undefined)
  const prepared = prepareShape(kept.current, value)
  useLayoutEffect(() => {
    prepared.commit()
    kept.current = prepared.value
  })
  return prepared.value
}
