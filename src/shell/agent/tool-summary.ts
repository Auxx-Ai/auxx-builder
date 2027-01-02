/**
 * A tool card's one line (in-app agent plan, "The Agent panel"): what a call found or did in plain
 * words, never the raw JSON a tool answers with. The tools the in-app agent lists most (IA11's
 * lists in `src/agent/core/in-app-tools.ts`, the cloud, gateway and guide tools) have their own
 * lines; any other tool gets its undo label or a count-like phrase read from obvious fields
 * ("3 items"), else "Done". A refusal or failure shows its reason as text. The raw input and answer
 * stay available, pretty-printed and cut short, behind the card's Details (`detailText`).
 *
 * Answers arrive as the tool host writes them (`toCallToolResult`, `server/agent/tool-host.ts`):
 * the value's JSON; `{ value, undoLabel: "Agent: …" }` for an edit with an undo step, plus
 * `ranHeadless`, `revision`, `step` when it ran in the cloud; a gateway "Notice: …" line after it;
 * refusals as plain text.
 */

type Loose = Record<string, unknown>

/** At most this many characters of a card's line. */
const LINE_LENGTH = 120
/** At most this many characters of a Details block. */
const DETAIL_LENGTH = 4000

/** "find_text" → "Find text". */
export function toolLabel(tool: string): string {
  const text = tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return text ? text[0]!.toUpperCase() + text.slice(1) : 'Tool'
}

/** `value` pretty-printed for Details: JSON indented, cut at `DETAIL_LENGTH` characters. */
export function detailText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  let text: string
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (parsed === undefined) text = value
    else {
      const rest = value.trim().split('\n').slice(1).join('\n').trim()
      const whole = parseWhole(value) !== undefined
      text = JSON.stringify(parsed, null, 2) + (!whole && rest ? `\n\n${rest}` : '')
    }
  } else {
    try {
      text = JSON.stringify(value, null, 2) ?? String(value)
    } catch {
      text = String(value)
    }
  }
  if (!text.trim() || text === '{}') return undefined
  return text.length > DETAIL_LENGTH
    ? `${text.slice(0, DETAIL_LENGTH)}\n… ${text.length - DETAIL_LENGTH} more characters`
    : text
}

function parseWhole(text: string): unknown {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return undefined
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return undefined
  }
}

/** The answer's JSON: the whole text, else its first line (a notice may follow it). */
function parseJson(text: string): unknown {
  return parseWhole(text) ?? parseWhole(text.trim().split('\n', 1)[0] ?? '')
}

const isObject = (value: unknown): value is Loose =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

const arr = (value: unknown): readonly unknown[] | undefined =>
  Array.isArray(value) ? value : undefined

const obj = (value: unknown): Loose => (isObject(value) ? value : {})

/** "1 match", "3 matches"; `plural` when not the usual plural of `one`. */
export function count(n: number, one: string, plural?: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : (plural ?? pluralOf(one))}`
}

function pluralOf(word: string): string {
  if (/(s|x|ch|sh)$/.test(word)) return `${word}es`
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`
  return `${word}s`
}

/** A plain-words key's singular ("matches" → "match"), for the generic count. */
function singularOf(word: string): string {
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`
  if (/(sses|xes|ches|shes)$/.test(word)) return word.slice(0, -2)
  if (/s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1)
  return word
}

/** The first of `keys` that is an array (its length) or a number. */
function firstCount(value: Loose, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const list = arr(value[key])
    if (list) return list.length
    const n = num(value[key])
    if (n !== undefined) return n
  }
  return undefined
}

/** A listing's total, else the length of its first list. */
function totalOf(value: Loose, keys: readonly string[]): number | undefined {
  return num(value.total) ?? num(value.count) ?? firstCount(value, keys)
}

/** The sum of an edit's `changes.<what>` counts (`AgentChangeCounts`). */
function changeCount(result: Loose, what: 'created' | 'changed' | 'deleted'): number | undefined {
  const counts = obj(result.changes)[what]
  if (!isObject(counts)) return undefined
  const values = Object.values(counts).filter((value): value is number => num(value) !== undefined)
  return values.length ? values.reduce((sum, value) => sum + value, 0) : undefined
}

/** A page or sheet name from an object holding one. */
function placeOf(value: unknown): string | undefined {
  if (!isObject(value)) return undefined
  const sheet = str(value.sheetNumber) ?? str(value.sheet)
  const label = str(value.label) ?? str(value.pageLabel)
  const n = num(value.number) ?? num(value.pageNumber)
  return sheet ?? label ?? (n !== undefined ? `p.${n}` : undefined)
}

/** The one place every item of `list` is on, if they share one. */
function onePlace(list: readonly unknown[]): string | undefined {
  const places = new Set(list.map(placeOf))
  return places.size === 1 ? [...places][0] : undefined
}

function lower(text: string): string {
  return text ? text[0]!.toLowerCase() + text.slice(1) : text
}

/** "Agent: Create wall" → "Create wall". */
function stepLabel(label: unknown): string | undefined {
  const text = str(label)
  return text?.replace(/^[^:]{1,40}:\s*/, '').trim() || undefined
}

function money(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
}

interface Call {
  input: Loose
  result: Loose
}

type Summarizer = (call: Call) => string | undefined

/** An edit that makes `one`s: `changes.created`, else the ids it answers with. */
const created =
  (one: string, keys: readonly string[] = []) =>
  ({ result }: Call) => {
    const n =
      changeCount(result, 'created') ??
      firstCount(result, ['ids', ...keys]) ??
      (str(result.id) ? 1 : undefined)
    return n === undefined || n === 0 ? undefined : `Created ${count(n, one)}`
  }

/** An edit that changes `one`s, counted from `keys` of its answer, else `changes`. */
const changed =
  (verb: string, one: string, keys: readonly string[], what: 'changed' | 'deleted' = 'changed') =>
  ({ result }: Call) => {
    const listed = firstCount(result, keys)
    const n = listed || changeCount(result, what) || listed
    return n === undefined ? undefined : `${verb} ${count(n, one)}`
  }

/** A listing of `one`s. */
const found =
  (one: string, keys: readonly string[]) =>
  ({ result }: Call) => {
    const n = totalOf(result, keys)
    return n === undefined ? undefined : n === 0 ? `No ${pluralOf(one)}` : `Found ${count(n, one)}`
  }

const named = (verb: string, fallback: string) => (call: Call) => {
  const document = obj(call.result.document)
  const name = str(document.name) ?? str(call.result.name)
  return name ? `${verb} ${name}` : fallback
}

const history = (verb: string, key: 'undone' | 'redone') => (call: Call) => {
  const label = stepLabel(call.result[key]) ?? stepLabel(call.result.step)
  if (call.result[key] === null || call.result.changed === false) return `Nothing to ${lower(verb)}`
  return label
    ? `${verb === 'Undo' ? 'Undid' : 'Redid'} ${lower(label)}`
    : `${verb === 'Undo' ? 'Undid' : 'Redid'} the last step`
}

/** A drawing index's state ("Indexed 165 of 165 pages"). */
function indexed(result: Loose): string | undefined {
  const pages = num(result.pageCount)
  const done = num(result.indexedPages)
  if (done !== undefined && pages !== undefined) return `Indexed ${done} of ${count(pages, 'page')}`
  return undefined
}

/** Per-tool lines; `undefined` falls through to the undo label, then the generic line. */
const SUMMARIZERS: Readonly<Record<string, Summarizer>> = {
  get_context: ({ result }) => {
    const name = str(result.name)
    const view = str(obj(result.activeView).name)
    const pages = num(result.pageCount)
    const lines = num(obj(result.counts).lines)
    const selected = num(result.selectionCount) ?? arr(result.selection)?.length
    const parts = [
      name,
      view,
      pages !== undefined ? count(pages, 'page') : undefined,
      lines !== undefined ? count(lines, 'line') : undefined,
      selected ? `${count(selected, 'item')} selected` : undefined,
    ].filter(Boolean)
    return parts.length ? parts.join(', ') : 'Read the context'
  },
  list_document_tools: ({ result, input }) => {
    const n = arr(result.tools)?.length
    if (n === undefined) return undefined
    const where = str(obj(result.document).name) ?? kindName(str(result.kind) ?? str(input.kind))
    return `${count(n, 'tool')}${where ? ` for ${where}` : ''}`
  },
  find_text: ({ result }) => {
    const hits = arr(result.hits) ?? arr(result.matches)
    const n = num(result.count) ?? num(result.total) ?? hits?.length
    if (n === undefined) return undefined
    if (n === 0) return 'No matches'
    const place = hits ? onePlace(hits) : undefined
    const pages = hits ? new Set(hits.map(placeOf).filter(Boolean)).size : 0
    const where = place ? ` on ${place}` : pages > 1 ? ` on ${count(pages, 'page')}` : ''
    return `Found ${count(n, 'match', 'matches')}${where}${result.truncated === true ? ' (more not shown)' : ''}`
  },
  render_page: ({ result }) => {
    const place = placeOf(result)
    return place ? `Looked at ${place}` : 'Looked at the page'
  },
  render_view: ({ result }) => {
    const name = str(result.viewName)
    return name ? `Looked at ${name}` : 'Looked at the view'
  },
  get_page_text: ({ result }) => {
    const place = placeOf(result) ?? 'the page'
    const text = str(result.text) ?? str(result.preview)
    const chars = num(result.charCount) ?? text?.length
    return chars === 0 ? `No text on ${place}` : `Read the text of ${place}`
  },
  analyze_document: ({ result }) => {
    if (result.cancelled === true) return 'Stopped indexing'
    if (result.cancelled === false) return 'Nothing to stop'
    const pages = num(result.pages)
    const of = pages !== undefined ? ` ${count(pages, 'page')}` : ' the document'
    return str(result.state) === 'done' ? `Indexed${of}` : `Indexing${of}`
  },
  get_index_status: ({ result }) => indexed(result),
  list_pages: found('page', ['pages']),
  list_sheets: found('sheet', ['sheets']),
  list_register: found('sheet', ['sheets']),
  // Old names the model may still call for one release (`src/agent/core/tool-aliases.ts`).
  get_sheet_index: found('sheet', ['sheets']),
  calibrate_page: changed('Calibrated', 'page', ['pages']),
  count_symbols: (call) => SUMMARIZERS.place_symbol_counts?.(call),
  read_legend: ({ result }) => {
    const legends = arr(result.legends)
    if (!legends) return undefined
    const rows = legends.reduce<number>(
      (sum, legend) => sum + (arr(obj(legend).rows)?.length ?? 0),
      0,
    )
    return legends.length === 0
      ? 'No legend found'
      : `Read ${count(legends.length, 'legend')}, ${count(rows, 'row')}`
  },
  read_table: ({ result }) => {
    const n = arr(result.tables)?.length
    return n === undefined ? undefined : n === 0 ? 'No table found' : `Read ${count(n, 'table')}`
  },
  // W4 (D5): a shape measured at a scale, and the scales of a page compared.
  measure_shape: ({ result }) => {
    const text = obj(result.text)
    const scale = str(obj(result.scale).name)
    const value = [str(text.area), str(text.perimeter) ?? str(text.length)].filter(Boolean)
    if (!value.length) return result.shape === undefined ? undefined : 'No scale: measured on paper'
    return `Measured ${value.join(', ')}${scale ? ` at ${scale}` : ''}`
  },
  check_scale: ({ result }) => {
    if (!('ratio' in result)) return undefined
    const name = str(result.name)
    if (!name) return 'No scale found'
    const others = arr(result.alternatives)?.length ?? 0
    const agreement =
      result.agree === false ? 'sources disagree' : others ? 'sources agree' : 'one source'
    return `Scale ${name} (${str(result.source) ?? 'unknown'}), ${agreement}`
  },
  // D6 (W5): "Read 12 wall runs on S-101 (3 to review)", "Read 8 footings, 6 matched".
  read_walls: ({ result }) => {
    const n = num(result.total)
    if (n === undefined) return undefined
    const place = placeOf(result)
    const review = num(result.needsReview)
    return n === 0
      ? `No walls read${place ? ` on ${place}` : ''}`
      : `Read ${count(n, 'wall run')}${place ? ` on ${place}` : ''}${review ? ` (${review} to review)` : ''}`
  },
  read_footings: ({ result }) => {
    const n = num(result.total)
    if (n === undefined) return undefined
    const matched = num(result.matched)
    return n === 0
      ? 'No footings read'
      : `Read ${count(n, 'footing')}${matched !== undefined ? `, ${matched} matched` : ''}`
  },
  list_markups: found('markup', ['markups']),
  get_markup_details: found('markup', ['markups']),
  get_measurements: found('measurement', ['measurements']),
  get_takeoff: found('condition', ['conditions']),
  list_conditions: found('condition', ['conditions']),
  list_templates: found('template', ['templates']),
  list_design_templates: found('template', ['templates']),
  list_records: found('record', ['records']),
  get_records: found('record', ['records']),
  get_findings: ({ result }) => {
    const n = totalOf(result, ['findings'])
    return n === undefined ? undefined : n === 0 ? 'No findings' : count(n, 'finding')
  },
  get_estimate_issues: ({ result }) => {
    const n = totalOf(result, ['issues'])
    return n === undefined ? undefined : n === 0 ? 'No issues' : count(n, 'issue')
  },
  list_lines: found('line', ['lines']),
  get_lines: found('line', ['lines']),
  query_cost_book: found('record', ['records']),
  list_book_records: found('record', ['records']),
  get_book_records: found('record', ['records']),
  list_revisions: found('revision', ['revisions']),
  list_types: found('type', ['types']),
  list_catalog_types: found('type', ['types']),
  // The standard library (3D family library L26): its families, or one family's sizes.
  list_library_types: (call) =>
    arr(call.result.sizes) ? found('size', ['sizes'])(call) : found('family', ['families'])(call),
  load_library_types: ({ result, input }) => {
    const loaded = arr(result.loaded)?.length
    if (loaded === undefined) return undefined
    const verb = result.dryRun === true || input.dryRun === true ? 'Would load' : 'Loaded'
    return loaded === 0 ? 'Nothing new to load' : `${verb} ${count(loaded, 'size')}`
  },
  list_documents: ({ result }) => {
    const documents = arr(result.documents) ?? arr(obj(result.session).documents)
    return documents
      ? found('document', [])({ input: {}, result: { count: documents.length } })
      : undefined
  },
  list_organizations: found('workspace', ['organizations']),
  get_document_info: ({ result }) => str(result.name),
  open_document: named('Opened', 'Opened the document'),
  create_document: named('Created', 'Created a document'),
  import_design: named('Imported', 'Imported a design'),
  close_document: () => 'Closed the document',
  rename_document: ({ result }) =>
    str(result.name) ? `Renamed to ${str(result.name)}` : undefined,
  move_document: ({ result }) =>
    str(result.folder) ? `Moved to ${str(result.folder)}` : 'Moved the document',
  open_project: ({ result }) => {
    const name = str(obj(result.set).name)
    return name ? `Opened ${name}` : 'Opened the project'
  },
  get_project: ({ result }) => {
    const name = str(obj(result.set).name)
    const members = arr(result.members)?.length
    return name
      ? `${name}${members !== undefined ? `, ${count(members, 'document')}` : ''}`
      : undefined
  },
  // PG15: guide reads as readable lines ("Read the Concrete guide index").
  get_takeoff_guide: ({ result }) => {
    const guides = arr(result.guides)
    if (!guides) return undefined
    // The project lists no guide for the discipline asked ("No Rebar guide in this project").
    const none = obj(result.noGuide)
    if (guides.length === 0 && none) {
      const label = typeof none.label === 'string' && none.label ? none.label : 'takeoff'
      return `No ${label} guide${result.projectList ? ' in this project' : ''}`
    }
    if (guides.length === 0) return 'No takeoff guide'
    const names = guides.map((guide) => {
      const value = obj(guide)
      return str(value.label) ?? disciplineWords(str(value.discipline) ?? 'takeoff')
    })
    return names.length === 1
      ? `Read the ${names[0]} guide index`
      : `Read the ${names.slice(0, -1).join(', ')} and ${names.at(-1)} guide indexes`
  },
  get_guide_entries: ({ result }) => {
    const entries = arr(result.entries)?.map(obj)
    if (!entries) return undefined
    if (entries.length === 0) return 'No entries found'
    const disciplines = [...new Set(entries.map((entry) => str(entry.discipline)))]
    const of =
      disciplines.length === 1 && disciplines[0] ? ` of ${disciplineWords(disciplines[0])}` : ''
    const titles = entries.flatMap((entry) => str(entry.title) ?? [])
    return `Read ${count(entries.length, 'entry', 'entries')}${of}${titles.length ? `: ${titleList(titles)}` : ''}`
  },
  resolve_checklist_item: ({ result, input }) => {
    const verb = result.dryRun === true ? 'Would resolve' : 'Resolved'
    // AS-5's items[]: several items in one call ("Resolved 3 checklist items: Curbs, Embeds, …").
    const items = arr(result.items)?.map(obj)
    if (items) {
      const inputs = arr(input.items)?.map(obj) ?? []
      if (items.length === 1) {
        const [item] = items
        const title = str(item!.title) ?? str(item!.id) ?? str(inputs[0]?.itemId)
        const status = str(item!.status) ?? str(inputs[0]?.status)
        if (title && status) return `${verb} ${title}: ${CHECKLIST_STATUS_WORDS[status] ?? status}`
      }
      if (!items.length) return undefined
      const titles = items.flatMap((item) => str(item.title) ?? str(item.id) ?? [])
      return `${verb} ${count(items.length, 'checklist item')}${titles.length ? `: ${titleList(titles)}` : ''}`
    }
    const item = obj(result.item)
    const title = str(item.title) ?? str(item.id) ?? str(input.itemId)
    const status = str(item.status) ?? str(input.status)
    if (!title || !status) return undefined
    return `${verb} ${title}: ${CHECKLIST_STATUS_WORDS[status] ?? status}`
  },
  place_symbol_counts: ({ result }) => {
    const n = num(result.counted)
    if (n === undefined) return undefined
    const sheets = num(result.sheets)
    return `Counted ${count(n, 'symbol')}${sheets ? ` on ${count(sheets, 'sheet')}` : ''}`
  },
  // AS-4's items[] answer `ids` and `measurements`; a dry run creates nothing.
  create_measurement: (call) => {
    const line = created('measurement', ['measurements'])(call)
    return line && call.result.dryRun === true ? line.replace(/^Created/, 'Would create') : line
  },
  create_markup: created('markup'),
  create_condition: ({ result }) => {
    const name = str(obj(result.condition).name)
    return name ? `Created the condition ${name}` : created('condition')({ input: {}, result })
  },
  create_wall: created('wall'),
  create_opening: created('opening'),
  create_floor: created('floor'),
  create_roof: created('roof'),
  create_beam: created('beam'),
  create_railing: created('railing'),
  // One stair; its automatic railings follow it in `ids`.
  create_stair: ({ result }) => (firstCount(result, ['ids']) ? 'Created 1 stair' : undefined),
  // Site (TS28): one toposolid; a pad answers its id, then its toposolid's.
  create_toposolid: created('toposolid'),
  create_pad: ({ result }) => (firstCount(result, ['ids']) ? 'Created 1 pad' : undefined),
  create_level: created('level'),
  create_dimension: created('dimension'),
  create_text: created('text'),
  place_object: created('object'),
  place_lift: created('lift'),
  place_mirror: created('mirror'),
  delete_markups: changed('Deleted', 'markup', ['deletedIds', 'deleted'], 'deleted'),
  move_markups: changed('Moved', 'markup', ['markups']),
  copy_markups: changed('Copied', 'markup', ['ids', 'markups']),
  set_markup_properties: changed('Updated', 'markup', ['markups', 'ids']),
  assign_condition: changed('Assigned a condition to', 'measurement', ['measurements']),
  set_page_scales: changed('Set the scale of', 'page', ['pages']),
  apply_page_labels: ({ result }) => {
    const n = num(result.applied)
    return n === undefined
      ? undefined
      : n === 0
        ? 'No page labels to set'
        : `Set ${count(n, 'page label')}`
  },
  delete: changed('Deleted', 'item', [], 'deleted'),
  move: changed('Moved', 'item', ['ids']),
  copy: created('copy'),
  rotate: changed('Rotated', 'item', ['ids']),
  set_properties: changed('Updated', 'item', ['ids']),
  set_site_location: () => 'Set the place of the design',
  set_type: changed('Changed the type of', 'item', ['ids']),
  add_lines: changed('Added', 'line', ['lines']),
  edit_lines: changed('Edited', 'line', ['lines']),
  delete_lines: changed('Deleted', 'line', ['deletedIds', 'deleted'], 'deleted'),
  apply_batch: ({ result }) => {
    const n = arr(result.results)?.length
    return n === undefined ? undefined : `Ran ${count(n, 'step')}`
  },
  undo: history('Undo', 'undone'),
  redo: history('Redo', 'redone'),
  revert_agent_edits: ({ result }) => {
    const n = num(result.reverted)
    return n === undefined
      ? undefined
      : n === 0
        ? 'Nothing to revert'
        : `Reverted ${count(n, 'edit')}`
  },
  get_totals: ({ result }) => {
    const total = num(obj(result.totals).total)
    return total === undefined ? 'Read the totals' : `Total ${money(total)}`
  },
  compute_estimate: ({ result }) => {
    const total = num(obj(result.totals).total)
    return total === undefined
      ? 'Computed the estimate'
      : `Computed the estimate: total ${money(total)}`
  },
}

/** A checklist status as the card says it (`CHECKLIST_STATUSES` of `src/guides`). */
export const CHECKLIST_STATUS_WORDS: Readonly<Record<string, string>> = {
  found: 'Found',
  assumed: 'Assumed',
  excluded: 'Excluded',
  rfi: 'RFI',
  open: 'Open',
}

function kindName(kind: string | undefined): string | undefined {
  if (!kind) return undefined
  return kind === 'pdf' ? 'PDFs' : kind === 'cost-book' ? 'cost books' : `${kind}s`
}

/** Keys whose array counts "items". */
const ITEM_KEYS = /^(ids|items|results|created|updated|deleted|records)$|Ids$/

/** The generic line: a count-like phrase from obvious fields, else undefined. */
function genericCount(result: unknown): string | undefined {
  if (Array.isArray(result)) return count(result.length, 'item')
  if (!isObject(result)) return undefined
  const fromIndex = indexed(result)
  if (fromIndex) return fromIndex
  for (const [key, value] of Object.entries(result)) {
    const list = arr(value)
    // C7: every edit answers `notes`, which counts nothing.
    if (!list || key === 'notes') continue
    if (ITEM_KEYS.test(key)) return count(list.length, 'item')
    if (/^[a-z]{4,}s$/.test(key)) return count(list.length, singularOf(key), key)
  }
  const n = num(result.total) ?? num(result.count)
  if (n !== undefined) return count(n, 'item')
  if (str(result.id)) return '1 item'
  return undefined
}

/** A text answer's first line, unless it looks like data. */
function plainLine(text: string | undefined): string | undefined {
  if (!text) return undefined
  const line = text
    .split('\n')
    .map((entry) => entry.replace(/^#+\s*/, '').trim())
    .find(Boolean)
  if (!line || /^[[{"]/.test(line)) return undefined
  return line
}

function clip(line: string): string {
  const flat = line.replace(/\s+/g, ' ').trim()
  return flat.length > LINE_LENGTH ? `${flat.slice(0, LINE_LENGTH - 1)}…` : flat
}

/** Whether `line` looks like raw JSON (never shown as a card's line). */
export function looksLikeJson(line: string): boolean {
  return /[{}[\]]/.test(line) || /"[^"]*"\s*:/.test(line)
}

/** The tool's own value and its undo label, out of the host's wrapping. */
function unwrap(parsed: Loose): { result: unknown; undoLabel?: string } {
  if ('value' in parsed && ('undoLabel' in parsed || parsed.ranHeadless === true)) {
    return { result: parsed.value, undoLabel: stepLabel(parsed.undoLabel) }
  }
  return { result: parsed, undoLabel: stepLabel(parsed.undoLabel) }
}

/** The tool's own value in an answer's text (the host's wrapping removed), else undefined. */
export function toolAnswerValue(text: string | undefined): unknown {
  const parsed = text === undefined ? undefined : parseJson(text)
  return isObject(parsed) ? unwrap(parsed).result : parsed
}

/** "concrete" → "Concrete", "site-concrete" → "Site concrete": a discipline id as words. */
export function disciplineWords(discipline: string): string {
  return toolLabel(discipline)
}

/** "Slab edges, Embeds allowance, …": at most `max` titles, an ellipsis for the rest. */
export function titleList(titles: readonly string[], max = 3): string {
  return titles.length > max ? `${titles.slice(0, max).join(', ')}, …` : titles.join(', ')
}

/** A successful call's line (`tool`: the tool that ran, a gateway call's inner tool). */
export function toolSummary(call: { tool: string; input?: unknown; text?: string }): string {
  const parsed = call.text === undefined ? undefined : parseJson(call.text)
  let line: string | undefined
  if (isObject(parsed)) {
    const { result, undoLabel } = unwrap(parsed)
    if (isObject(result)) {
      try {
        line = SUMMARIZERS[call.tool]?.({ input: obj(call.input), result })
      } catch {
        line = undefined
      }
    }
    line ??= undoLabel ?? genericCount(result)
  } else if (parsed !== undefined) {
    line = genericCount(parsed)
  } else {
    line = plainLine(call.text)
  }
  if (!line || looksLikeJson(line)) return 'Done'
  return clip(line)
}

/** A refused or failed call's line: its reason in plain words. */
export function toolFailure(text: string | undefined): string {
  const parsed = text === undefined ? undefined : parseJson(text)
  let line: string | undefined
  if (isObject(parsed)) {
    line =
      str(parsed.reason) ??
      str(parsed.error) ??
      str(parsed.message) ??
      str(obj(parsed.error).message)
  } else if (parsed === undefined) {
    line = plainLine(text?.replace(/^Error:\s*/i, '').replace(/\s*\(refused: [^)]*\)\s*$/, ''))
  }
  if (!line || looksLikeJson(line)) return 'Failed'
  return clip(line)
}
