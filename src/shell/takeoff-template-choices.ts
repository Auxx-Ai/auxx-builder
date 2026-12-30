/**
 * The takeoff templates a project can pick: the books given that hold one, read through the
 * estimate link so nothing here reads a cost book, and shown by trade, since a project takes one
 * per trade. Trades compare folded; a book with no trade has none to clash on, so it is a row of
 * its own.
 */
import { takeoffTemplateCounts, type TakeoffTemplateCounts } from '../takeoff/contract/template'
import { type EstimateLinkSource, estimateLinkSource } from './estimate-link'
import { browserStorage, readJson, writeJson } from './preference-values'

export interface TakeoffTemplateChoice {
  bookId: string
  bookName: string
  trade?: string
  /** What the template holds; absent where the choice did not come from a read of the book. */
  counts?: TakeoffTemplateCounts
  /**
   * A starter: its book is made with the project. `bookId` is then `starterChoiceKey(starterId)`,
   * the pick's key only, and `bookName` the starter's name.
   */
  starterId?: string
}

/** "9 tabs, 23 families". */
export function templateCountsText({ tabs, families }: TakeoffTemplateCounts): string {
  return `${tabs} ${tabs === 1 ? 'tab' : 'tabs'}, ${families} ${families === 1 ? 'family' : 'families'}`
}

/** The choices among `bookIds`: a book that cannot be read, or with an empty template, is none. */
export async function takeoffTemplateChoices(
  bookIds: readonly string[],
  source?: Pick<EstimateLinkSource, 'takeoffBookTemplate'> | null,
): Promise<TakeoffTemplateChoice[]> {
  const link = source ?? (await estimateLinkSource())
  if (!link?.takeoffBookTemplate) return []
  const read = await Promise.all(
    bookIds.map((id) => link.takeoffBookTemplate!(id).catch(() => null)),
  )
  return read.flatMap((book) =>
    book?.template.groups.length
      ? [
          {
            bookId: book.bookId,
            bookName: book.bookName,
            ...(book.trade === undefined ? {} : { trade: book.trade }),
            counts: takeoffTemplateCounts(book.template),
          },
        ]
      : [],
  )
}

/** An estimate New Project makes for a trade. */
export interface TradeEstimate {
  bookId: string
  name: string
}

/** EF3: "755 Fig Concrete estimate"; a book of no trade goes by its own name. */
export function tradeEstimateName(
  projectName: string,
  choice: Pick<TakeoffTemplateChoice, 'bookName' | 'trade'>,
): string {
  return `${projectName.trim() || 'Project'} ${choice.trade?.trim() || choice.bookName} estimate`
}

/**
 * A template New Project starts a project with: a company book, or a starter whose book is made
 * with the project. `estimateName`: the estimate to make from it (EF1), absent for none.
 */
export interface NewProjectTemplate {
  bookId?: string
  starterId?: string
  name: string
  estimateName?: string
}

/** The pick's key of a starter, in the place a book's id holds (`TakeoffTemplateChoice.bookId`). */
export const starterChoiceKey = (starterId: string) => `starter:${starterId}`

/**
 * What New Project asks for: each trade's picked choice among `choices`, with its estimate where
 * the trade is switched on (EF1 to EF3).
 */
export function newProjectTemplatesOf(
  projectName: string,
  choices: readonly TakeoffTemplateChoice[],
  picks: Readonly<Record<string, string>>,
  switchedOn: Readonly<Record<string, boolean>>,
): NewProjectTemplate[] {
  return templateChoicesByTrade(choices).flatMap(({ key, choices: offered }) => {
    const choice = offered.find((one) => one.bookId === picks[key])
    if (!choice) return []
    return [
      {
        ...(choice.starterId ? { starterId: choice.starterId } : { bookId: choice.bookId }),
        name: choice.bookName,
        ...(switchedOn[key]
          ? // The trade as its heading spells it, whichever choice was picked.
            {
              estimateName: tradeEstimateName(projectName, { ...choice, trade: offered[0]!.trade }),
            }
          : {}),
      },
    ]
  })
}

/** The trade key of `choice`, as `templateChoicesByTrade` groups: a project takes one per trade. */
export const choiceTradeKey = (choice: Pick<TakeoffTemplateChoice, 'bookId' | 'trade'>): string =>
  choice.trade?.trim().toLowerCase() || choice.bookId

// ── The default ──────────────────────────────

const DEFAULTS_KEY = 'auxx-new-project-templates-v1'
type Stored = Pick<Storage, 'getItem' | 'setItem'>

/** The books the last new project started with, per person in this browser; none: never chosen. */
export const readNewProjectDefaults = (storage: Stored = browserStorage()): string[] =>
  readJson(
    storage,
    DEFAULTS_KEY,
    (value) =>
      Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [],
    () => [],
  )

export const writeNewProjectDefaults = (
  bookIds: readonly string[],
  storage: Stored = browserStorage(),
): void => writeJson(storage, DEFAULTS_KEY, [...new Set(bookIds)])

/**
 * The picks a form starts with: of `defaults`, the books still on offer, one per trade (the first
 * named wins). A starter is never a default: its book is, once made.
 */
export function defaultTemplatePicks(
  choices: readonly TakeoffTemplateChoice[],
  defaults: readonly string[],
): Record<string, string> {
  const picks: Record<string, string> = {}
  for (const bookId of defaults) {
    const choice = choices.find((one) => one.bookId === bookId && !one.starterId)
    if (!choice) continue
    picks[choiceTradeKey(choice)] ??= choice.bookId
  }
  return picks
}

/** `choices` by trade, in first-seen order. */
export function templateChoicesByTrade(
  choices: readonly TakeoffTemplateChoice[],
): { key: string; label: string; choices: TakeoffTemplateChoice[] }[] {
  const groups = new Map<string, { key: string; label: string; choices: TakeoffTemplateChoice[] }>()
  for (const choice of choices) {
    const key = choiceTradeKey(choice)
    const group = groups.get(key) ?? { key, label: choice.trade?.trim() || 'No trade', choices: [] }
    group.choices.push(choice)
    groups.set(key, group)
  }
  return [...groups.values()]
}
