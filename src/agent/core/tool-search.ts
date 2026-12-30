import { AGENT_TOOL_ALIASES } from './tool-aliases'
import { type ListedTool, toolGroup } from './tool-groups'

/**
 * `list_document_tools { query }` ranks a document's tools by the words of the query, BM25-style
 * and without a dependency. Each word is matched against the tool's name (its `_` parts, weight 3),
 * its title and group (2) and its description (BM25's term frequency, saturated, over the
 * description's length); a word is weighed by how rare it is among the tools listed (BM25's idf),
 * so "slab" counts for more than "page". Words are folded to a crude stem (plural and -ing/-ed
 * endings) on both sides, and a word of four letters or more also matches a word it starts (or that
 * starts it) at half weight ("calibrat" finds "calibrate" and "calibration"). A query naming a tool
 * exactly puts that tool first, and the kind's most used tools (`favoured`: its in-app list) weigh
 * a little more, so "wall" finds `create_wall` before `dimension_walls`. A tool's old names
 * (`AGENT_TOOL_ALIASES`, AT2) count as its name, so "calibrate" finds `set_page_scales`, which
 * `calibrate_page` runs now.
 */

const STOP = new Set(
  'a an and are as at be by do for from how i in into is it its me my of on or the this to with what which you your'.split(
    ' ',
  ),
)

const K1 = 1.2
const B = 0.75
const NAME_WEIGHT = 3
const TITLE_WEIGHT = 2
const PARTIAL = 0.5
/** The weight of a favoured tool's score. */
const FAVOURED = 1.15

/** A word folded to its crude stem: lower case, plural and -ing/-ed endings off. */
export function stem(word: string): string {
  let w = word.toLowerCase()
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`
  else if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) w = w.slice(0, -2)
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  return w
}

/** The stems of `text`'s words (letters and digits; `_` and punctuation split), stop words out. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => !STOP.has(word)).map(stem)
}

/** Each tool's old names, by the tool they run now. */
const OLD_NAMES = new Map<string, string[]>()
for (const [old, alias] of Object.entries(AGENT_TOOL_ALIASES))
  if (old !== alias.to) OLD_NAMES.set(alias.to, [...(OLD_NAMES.get(alias.to) ?? []), old])

interface Indexed {
  tool: ListedTool
  name: Set<string>
  title: Set<string>
  body: Map<string, number>
  length: number
}

function matches(word: string, candidate: string): number {
  if (word === candidate) return 1
  if (word.length >= 4 && candidate.length >= 4) {
    if (candidate.startsWith(word) || word.startsWith(candidate)) return PARTIAL
  }
  return 0
}

/** The best match of `word` in `set` (1 exact, PARTIAL a prefix, 0 none). */
function best(word: string, set: Iterable<string>): number {
  let found = 0
  for (const candidate of set) {
    const match = matches(word, candidate)
    if (match > found) found = match
    if (found === 1) break
  }
  return found
}

/** The body's term frequency of `word`, prefixes counted at PARTIAL. */
function frequency(word: string, body: Map<string, number>): number {
  let count = 0
  for (const [candidate, times] of body) count += matches(word, candidate) * times
  return count
}

/**
 * `tools` ranked for `query`, best first, with their scores; only tools that match at least one
 * word. Ties keep the order given (the kind's most used tools first, `toolListing`).
 */
export function searchTools(
  tools: readonly ListedTool[],
  query: string,
  kind?: string | null,
  favoured: ReadonlySet<string> = new Set(),
): { tool: ListedTool; score: number }[] {
  const asked = [...new Set(words(query))]
  if (!asked.length) return []
  const indexed: Indexed[] = tools.map((tool) => {
    const body = new Map<string, number>()
    const text = words(tool.description ?? '')
    for (const word of text) body.set(word, (body.get(word) ?? 0) + 1)
    return {
      tool,
      name: new Set([tool.name, ...(OLD_NAMES.get(tool.name) ?? [])].flatMap(words)),
      title: new Set([...words(tool.title ?? ''), toolGroup(tool.name, tool.effect, kind)]),
      body,
      length: text.length,
    }
  })
  const average = indexed.reduce((sum, entry) => sum + entry.length, 0) / (indexed.length || 1)
  const count = indexed.length
  const idf = new Map(
    asked.map((word) => {
      const holding = indexed.filter(
        (entry) =>
          best(word, entry.name) || best(word, entry.title) || frequency(word, entry.body) > 0,
      ).length
      return [word, Math.log(1 + (count - holding + 0.5) / (holding + 0.5))]
    }),
  )
  const exact = query.trim().toLowerCase()
  const ranked = indexed.map((entry, order) => {
    let score = 0
    for (const word of asked) {
      const tf = frequency(word, entry.body)
      const body = tf ? (tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * entry.length) / average)) : 0
      score +=
        (idf.get(word) ?? 0) *
        (NAME_WEIGHT * best(word, entry.name) + TITLE_WEIGHT * best(word, entry.title) + body)
    }
    if (favoured.has(entry.tool.name)) score *= FAVOURED
    if (entry.tool.name === exact) score += 1000
    return { tool: entry.tool, score, order }
  })
  return ranked
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ tool, score }) => ({ tool, score }))
}
