/**
 * The aspect list: what a view of a level shows besides the general plan (rebar bottom mat, rebar
 * top mat, post-tensioning, embeds, the slab edge, formwork and shoring), each aspect with the
 * title words that name it. A view's aspect is read from its title with the list in force
 * (`aspectOfTitle`); `general` names no words and is the aspect of every other view.
 *
 * The list is a setting (LG13): the built-in aspects (`BUILT_IN_ASPECTS`) with their words
 * editable and new aspects added, kept for the user across projects (`../settings/drawing-tags.ts`,
 * Settings › PDF › Drawing tags), and a project may override it (`effectiveAspectList`, the hook
 * `LG-2` fills from the project's Levels and grids page). Setting a view's aspect by hand offers
 * the phrase of its title the list lacks (`learnedPhrase`), so the next sets read it.
 *
 * Words are compared folded (`foldTitle`): upper case, every mark between letters a space ("BOT.
 * REINF." is "BOT REINF", "POST-TENSION" is "POST TENSION"). A word matches whole words of the
 * title, its last word also the start of one ("EMBED" reads "EMBEDS", "TENSION" "TENSIONED"). Pure.
 */

/** One aspect: its id (saved in classifications), its name and the title words that name it. */
export interface AspectDef {
  id: string
  name: string
  /** As typed ("BOT. REINF."); compared folded. Empty for `general`. */
  words: string[]
}

/** The aspect of every view no title word names (LG5: shown by default). */
export const GENERAL_ASPECT = 'general'

/** The aspects known from the start (LG12), with the title words of the plan's list. */
export const BUILT_IN_ASPECTS: readonly AspectDef[] = Object.freeze([
  { id: GENERAL_ASPECT, name: 'General', words: [] },
  {
    id: 'rebar-bottom',
    name: 'Rebar bottom mat',
    words: [
      'BOTTOM MAT',
      'BOT. MAT',
      'BOTTOM REINFORCING',
      'BOTTOM REINFORCEMENT',
      'BOT. REINF.',
      'BOTTOM REINF.',
      'BOTTOM BARS',
      'BOT. BARS',
      'BOTTOM REBAR',
    ],
  },
  {
    id: 'rebar-top',
    name: 'Rebar top mat',
    words: [
      'TOP MAT',
      'TOP REINFORCING',
      'TOP REINFORCEMENT',
      'TOP REINF.',
      'TOP BARS',
      'TOP REBAR',
    ],
  },
  {
    id: 'pt',
    name: 'PT',
    words: ['POST-TENSION', 'POST TENSION', 'PT PLAN', 'PT LAYOUT', 'TENDON LAYOUT', 'TENDON PLAN'],
  },
  { id: 'embeds', name: 'Embeds', words: ['EMBED'] },
  { id: 'slab-edge', name: 'Slab edge', words: ['EDGE OF SLAB', 'SLAB EDGE'] },
  {
    id: 'formwork',
    name: 'Formwork / shoring',
    words: ['FORMWORK', 'SHORING', 'RESHORE', 'RESHORING', 'FALSEWORK'],
  },
])

/** Limits of a saved list (a setting, not a database). */
export const ASPECT_LIST_LIMITS = { aspects: 60, words: 80, text: 80 } as const

/** A title as its words are compared: upper case, marks between letters spaces, one space each. */
export const foldTitle = (text: string): string =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()

/** Where the folded `word` stands in the folded title `title` (whole words, see the file comment). */
function wordAt(title: string, word: string): number {
  if (!word) return -1
  let from = 0
  for (;;) {
    const at = title.indexOf(word, from)
    if (at < 0) return -1
    const before = at === 0 || title[at - 1] === ' '
    if (before) return at
    from = at + 1
  }
}

/** Titles remembered per aspect list; the limit only forgets them. */
const TITLES_KEPT = 50_000
/** An aspect list's words folded and its titles read: a list is not changed once made. */
const aspectsRead = new WeakMap<
  readonly AspectDef[],
  {
    words: { aspect: string; word: string; key: string }[]
    titles: Map<string, { aspect: string; word: string | null }>
  }
>()

/**
 * The aspect a view's title names with `list`, and the word that named it: the aspect whose word
 * found in the title is longest (ties: the earlier aspect), else `general` with no word.
 */
export function aspectOfTitle(
  title: string | null,
  list: readonly AspectDef[] = BUILT_IN_ASPECTS,
): { aspect: string; word: string | null } {
  let held = aspectsRead.get(list)
  if (!held) {
    held = {
      words: list.flatMap((aspect) =>
        aspect.words.map((word) => ({ aspect: aspect.id, word, key: foldTitle(word) })),
      ),
      titles: new Map(),
    }
    aspectsRead.set(list, held)
  }
  const text = title ?? ''
  const known = held.titles.get(text)
  if (known) return known
  const folded = foldTitle(text)
  let best: { aspect: string; word: string; length: number } | null = null
  if (folded)
    for (const { aspect, word, key } of held.words) {
      if (wordAt(folded, key) < 0) continue
      if (!best || key.length > best.length) best = { aspect, word, length: key.length }
    }
  const read = best
    ? { aspect: best.aspect, word: best.word }
    : { aspect: GENERAL_ASPECT, word: null }
  if (held.titles.size >= TITLES_KEPT) held.titles.clear()
  held.titles.set(text, read)
  return read
}

/** The name of an aspect id in `list` ("Rebar top mat"); an id the list lacks as written. */
export const aspectName = (id: string, list: readonly AspectDef[] = BUILT_IN_ASPECTS): string =>
  list.find((aspect) => aspect.id === id)?.name ?? id

/**
 * Words of a title that say what kind of view it is or where, not what it shows: the level, the
 * plan type, the part ("AREA B"), the scale. The phrase a hand-set aspect offers leaves them out.
 */
const PLAIN_WORDS = new Set(
  (
    'PLAN PLANS LEVEL LVL FLOOR FLR STOREY STORY FRAMING FOUNDATION ROOF SLAB SLABS STRUCTURAL ' +
    'ARCHITECTURAL OVERALL PARTIAL PART AREA ZONE ENLARGED NORTH SOUTH EAST WEST HALF SCALE ' +
    'AND OF THE AT FOR TO ON IN WITH LOWER UPPER GROUND BASEMENT PODIUM MEZZANINE PENTHOUSE ' +
    'FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH ST ND RD TH'
  ).split(' '),
)

/** A word of a title that names a level or part: a number, a short code with a digit (L2, B1, 2ND). */
const plainToken = (folded: string) =>
  PLAIN_WORDS.has(folded) || /^\d/.test(folded) || /^[A-Z]{1,2}\d+[A-Z]?$/.test(folded)

/**
 * The phrase of `title` to add to `aspect`'s words when the user sets a view's aspect by hand
 * (LG13: "Also tag titles with “BOT. REINF.” as Rebar bottom mat"): the longest run of the title's
 * words, as written, left when the level, plan type, part and scale words are taken out. Null when
 * the list already reads the title as `aspect`, when the aspect is `general` or not in the list,
 * when nothing is left, or when the phrase is already a word of an aspect.
 */
export function learnedPhrase(
  title: string | null,
  aspect: string,
  list: readonly AspectDef[] = BUILT_IN_ASPECTS,
): string | null {
  if (!title || aspect === GENERAL_ASPECT || !list.some((each) => each.id === aspect)) return null
  if (aspectOfTitle(title, list).aspect === aspect) return null
  const runs: string[][] = [[]]
  for (const token of title.trim().split(/\s+/)) {
    const folded = foldTitle(token)
    if (!folded || folded.split(' ').every(plainToken)) {
      if (runs[runs.length - 1].length) runs.push([])
      continue
    }
    runs[runs.length - 1].push(token.replace(/^[-–—:(]+|[-–—:,)]+$/g, ''))
  }
  const best = runs
    .map((run) => run.filter(Boolean).join(' '))
    .filter(Boolean)
    .sort((a, b) => foldTitle(b).length - foldTitle(a).length)[0]
  if (!best || best.length > ASPECT_LIST_LIMITS.text) return null
  const key = foldTitle(best)
  if (list.some((each) => each.words.some((word) => foldTitle(word) === key))) return null
  return best
}

/** `list` with `phrase` added to the words of `aspect` (unchanged when it is there already). */
export function withAspectWord(
  list: readonly AspectDef[],
  aspect: string,
  phrase: string,
): AspectDef[] {
  const word = phrase.trim()
  const key = foldTitle(word)
  return list.map((each) =>
    each.id !== aspect || !key || each.words.some((have) => foldTitle(have) === key)
      ? each
      : { ...each, words: [...each.words, word] },
  )
}

/** An id for a new aspect named `name`, unique in `list` ("Sleeves" → `sleeves`). */
export function newAspectId(list: readonly AspectDef[], name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'aspect'
  const ids = new Set(list.map((each) => each.id))
  if (!ids.has(base)) return base
  for (let n = 2; ; n++) if (!ids.has(`${base}-${n}`)) return `${base}-${n}`
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/**
 * A saved aspect list read back, or null when it is not one: a list of `{ id, name, words }` with
 * distinct ids, `general` first with no words, every built-in aspect present (their words may
 * change, LG13), within `ASPECT_LIST_LIMITS`.
 */
export function readAspectList(value: unknown): AspectDef[] | null {
  if (!Array.isArray(value) || !value.length || value.length > ASPECT_LIST_LIMITS.aspects)
    return null
  const out: AspectDef[] = []
  const ids = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null
    const { id, name, words } = item as Record<string, unknown>
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) return null
    if (typeof name !== 'string' || !name.trim() || name.length > ASPECT_LIST_LIMITS.text)
      return null
    if (!Array.isArray(words) || words.length > ASPECT_LIST_LIMITS.words) return null
    if (
      !words.every(
        (word) =>
          typeof word === 'string' && foldTitle(word) && word.length <= ASPECT_LIST_LIMITS.text,
      )
    )
      return null
    ids.add(id)
    out.push({ id, name: name.trim(), words: (words as string[]).map((word) => word.trim()) })
  }
  if (out[0].id !== GENERAL_ASPECT || out[0].words.length) return null
  if (!BUILT_IN_ASPECTS.every((aspect) => ids.has(aspect.id))) return null
  return out
}

/** Whether `id` is a built-in aspect (LG12): it can be renamed and its words edited, not removed. */
export const isBuiltInAspect = (id: string): boolean =>
  BUILT_IN_ASPECTS.some((aspect) => aspect.id === id)

/**
 * The aspect list in force (LG13): the project's override where it has one (`LG-2` saves it with
 * the project's Levels and grids), else the user's list, else the built-in one.
 */
export function effectiveAspectList(
  user: readonly AspectDef[] | null | undefined,
  project?: readonly AspectDef[] | null,
): readonly AspectDef[] {
  return project ?? user ?? BUILT_IN_ASPECTS
}
