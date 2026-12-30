/**
 * What keeps a project's bids and copy current while its workbook is open: `bidReach` turns every
 * word that the takeoff moved into at most one run at a time, and the texts say in the strip below
 * the grid what moved by itself, the takeoff's changes and the book's alike.
 *
 * A run writes bids, which is itself a word that something moved, so the loop ends where a run
 * writes nothing: `autoBind` runs a refused step once from where it stands, and reads nothing when
 * its sources stand where it last left them. Pure.
 */
import type { TakeoffBookFollow } from '../platform/project-mode'
import type { EstimateAutoBindOutcome, EstimateBookCopies } from '../shell/estimate-link'
import { formatMoney } from '../ui/project-home/parts'

/** How long a run waits for the writes behind a word to land (autosave writes first). */
const BID_REACH_DELAY_MS = 1500

/** One run of `run` at a time, `delayMs` after the last ask; an ask during a run asks once more. */
export function bidReach(run: () => Promise<void>, delayMs: number = BID_REACH_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let again = false
  let stopped = false
  const start = () => {
    timer = undefined
    if (stopped) return
    if (running) {
      again = true
      return
    }
    running = true
    void run()
      .catch(() => undefined)
      .finally(() => {
        running = false
        if (again && !stopped) {
          again = false
          ask()
        }
      })
  }
  const ask = () => {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(start, delayMs)
  }
  return {
    ask,
    dispose() {
      stopped = true
      clearTimeout(timer)
    },
  }
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`)

const signed = (delta: number, currency: string) =>
  `${delta > 0 ? '+' : ''}${formatMoney(delta, currency)}`

/** Names past this many read as a count. */
const COPIES_NAMED = 3

const copiesNamed = (names: readonly string[]) =>
  names.length <= COPIES_NAMED ? names.join(', ') : `${names.length} copies`

/** The sentences of what one bid did with its copies of the book's records (WB73). */
function bookCopiesSentences(bid: EstimateBookCopies): string[] {
  const { name, moved, edited, unbased, held, currency, delta } = bid
  const effect = delta === null ? 'effect not known' : signed(delta, currency)
  const what = moved.length ? `${copiesNamed(moved)}, ${effect}` : ''
  const sentences: string[] = []
  if (moved.length) {
    if (bid.arrives === 'waits')
      sentences.push(
        `“${name}” is Frozen and does not change: ${count(moved.length, 'the update waits', 'updates wait')} in its Source changes, ${effect}.`,
      )
    else if (bid.arrives === 'taken') sentences.push(`“${name}” follows the book: ${what}.`)
    else if (bid.arrives === 'open') sentences.push(`“${name}” follows in its open tab: ${what}.`)
    else sentences.push(`“${name}” follows when it is opened: ${what}.`)
  }
  if (edited.length)
    sentences.push(
      `“${name}” keeps your edit of ${copiesNamed(edited)}, flagged in Source changes.`,
    )
  if (unbased.length)
    sentences.push(
      `“${name}” was saved before copies had a base, so ${copiesNamed(unbased)} ${unbased.length === 1 ? 'stays' : 'stay'} in its Source changes.`,
    )
  for (const entry of held)
    sentences.push(`“${name}” could not follow ${entry.name}: ${entry.reason}`)
  return sentences
}

/** What each bid did with its copies; empty when nothing did. */
const bookCopiesText = (copies: readonly EstimateBookCopies[]) =>
  copies.flatMap(bookCopiesSentences).join(' ')

/** "“Bid” took Formwork.", by the work items whose lines it made, and what the copies did. */
export function bidReachText(outcome: EstimateAutoBindOutcome): string {
  const took = outcome.bound
    .filter((bid) => bid.workItems.length)
    .map(({ name, workItems }) => {
      const what = workItems.length === 1 ? workItems[0] : `${workItems.length} work items`
      return `“${name}” took ${what}.`
    })
  return [...took, ...(outcome.copies.length ? [bookCopiesText(outcome.copies)] : [])].join(' ')
}

/** What the project took and what each bid did with it (WB73): one sentence for each. */
export function bookFollowText(follow: TakeoffBookFollow | undefined): string {
  if (!follow) return ''
  if (follow.refusal)
    return `The project has not followed: ${follow.refusal} The change waits in Project settings › Cost books.`
  const copies = bookCopiesText(follow.copies ?? [])
  if (!follow.moved.length) return copies || 'Nothing this project holds changed.'
  const moved = follow.moved.map(({ name, what }) => `${name} (${what})`).join(', ')
  const bids = follow.bids.map((bid) => {
    const effect = bid.delta === null ? 'effect not known' : signed(bid.delta, bid.currency)
    if (bid.state === 'frozen')
      return `“${bid.name}” is Frozen and does not change: ${count(bid.changes, 'the update waits', 'updates wait')} in its Source changes, ${effect}.`
    if (!bid.changes) return `“${bid.name}” does not move.`
    const later = bid.readsPdf ? ', once its PDF is open' : ''
    const held = bid.held
      ? ` ${count(bid.held, 'One waits', 'wait')} for you in its Source changes.`
      : ''
    return `“${bid.name}” follows, ${effect}${later}.${held}`
  })
  return [`The project follows: ${moved}.`, ...bids, ...(copies ? [copies] : [])].join(' ')
}
