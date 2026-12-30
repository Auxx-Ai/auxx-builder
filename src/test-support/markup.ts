/**
 * Query static markup (`renderToStaticMarkup` output) by role, accessible name, text and state
 * instead of matching Tailwind classes or exact HTML fragments. The unit tests run without a DOM,
 * and the repo carries no HTML parser dependency, so this reads the well-formed HTML React writes
 * with a small tokenizer: elements, attributes, text, comments, void and self-closed tags. It is not
 * a general HTML parser (no implied end tags, no foster parenting).
 *
 * ```ts
 * const page = markup(renderToStaticMarkup(<Inspector … />))
 * expect(isDisabled(page.get({ role: 'button', name: 'Delete' }))).toBe(true)
 * expect(page.all({ role: 'checkbox' })).toHaveLength(3)
 * expect(textOf(page.get({ role: 'heading' }))).toBe('Walls')
 * ```
 */

export type MarkupElement = {
  tag: string
  attrs: Readonly<Record<string, string>>
  children: (MarkupElement | string)[]
  parent: MarkupElement | null
}

/**
 * What to match; every given field must hold. `name` is the accessible name (`aria-label`, else
 * the text of the `aria-labelledby` elements, else `alt`/`title`, else the text content); `text` the
 * whitespace-collapsed text content. Strings match exactly, regular expressions anywhere.
 */
export type MarkupQuery = {
  tag?: string
  role?: string
  name?: string | RegExp
  text?: string | RegExp
  /** Attribute values: a string matches exactly, `true` asks only that the attribute is present. */
  attrs?: Record<string, string | true>
}

export type Markup = {
  root: MarkupElement
  /** Every matching element in document order. */
  all(query: MarkupQuery): MarkupElement[]
  /** The single matching element; throws when there are none or several. */
  get(query: MarkupQuery): MarkupElement
  /** The first matching element, if any. */
  find(query: MarkupQuery): MarkupElement | undefined
}

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '))
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title'])

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#')
      return String.fromCodePoint(
        code[1] === 'x' || code[1] === 'X'
          ? Number.parseInt(code.slice(2), 16)
          : Number(code.slice(1)),
      )
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const [, name, double, single, bare] of source.matchAll(ATTR))
    attrs[name.toLowerCase()] = decode(double ?? single ?? bare ?? '')
  return attrs
}

/** Parses `html` (static React markup) into a tree under a synthetic `#root` element. */
export function parseMarkup(html: string): MarkupElement {
  const root: MarkupElement = { tag: '#root', attrs: {}, children: [], parent: null }
  let open = root
  let at = 0
  const token =
    /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gi
  for (let match = token.exec(html); match; match = token.exec(html)) {
    if (match.index > at) open.children.push(decode(html.slice(at, match.index)))
    at = token.lastIndex
    const [, closing, opening, attrSource, selfClosed] = match
    if (closing) {
      const tag = closing.toLowerCase()
      let node: MarkupElement | null = open
      while (node && node.tag !== tag) node = node.parent
      if (!node?.parent) throw new Error(`markup: </${tag}> closes no open element`)
      open = node.parent
    } else if (opening) {
      const tag = opening.toLowerCase()
      const element: MarkupElement = {
        tag,
        attrs: parseAttrs(attrSource),
        children: [],
        parent: open,
      }
      open.children.push(element)
      if (VOID.has(tag) || selfClosed) continue
      if (RAW_TEXT.has(tag)) {
        const end = html.toLowerCase().indexOf(`</${tag}`, at)
        const stop = end === -1 ? html.length : end
        if (stop > at) element.children.push(decode(html.slice(at, stop)))
        at = stop
        token.lastIndex = stop
        open = element
        continue
      }
      open = element
    }
  }
  if (at < html.length) open.children.push(decode(html.slice(at)))
  return root
}

function* descendants(node: MarkupElement): Generator<MarkupElement> {
  for (const child of node.children)
    if (typeof child !== 'string') {
      yield child
      yield* descendants(child)
    }
}

/** The text content of `node`, whitespace collapsed and trimmed. */
export function textOf(node: MarkupElement | string): string {
  const raw = (n: MarkupElement | string): string =>
    typeof n === 'string' ? n : n.children.map(raw).join('')
  return raw(node).replace(/\s+/g, ' ').trim()
}

const INPUT_ROLES: Record<string, string> = {
  checkbox: 'checkbox',
  radio: 'radio',
  range: 'slider',
  number: 'spinbutton',
  search: 'searchbox',
  button: 'button',
  submit: 'button',
  reset: 'button',
  image: 'button',
}

/** The explicit `role`, else the implicit role of common elements (none for the rest). */
export function roleOf(node: MarkupElement): string | undefined {
  if (node.attrs.role) return node.attrs.role.split(/\s+/)[0]
  const { tag, attrs } = node
  if (tag === 'button') return 'button'
  if (tag === 'a') return 'href' in attrs ? 'link' : undefined
  if (tag === 'input')
    return INPUT_ROLES[attrs.type ?? 'text'] ?? (attrs.type === 'hidden' ? undefined : 'textbox')
  if (tag === 'textarea') return 'textbox'
  if (tag === 'select') return 'multiple' in attrs ? 'listbox' : 'combobox'
  if (tag === 'option') return 'option'
  if (/^h[1-6]$/.test(tag)) return 'heading'
  if (tag === 'ul' || tag === 'ol') return 'list'
  if (tag === 'li') return 'listitem'
  if (tag === 'img') return 'alt' in attrs && attrs.alt === '' ? 'presentation' : 'img'
  if (tag === 'dialog') return 'dialog'
  if (tag === 'table') return 'table'
  if (tag === 'tr') return 'row'
  if (tag === 'td') return 'cell'
  if (tag === 'th') return 'columnheader'
  if (tag === 'fieldset') return 'group'
  if (tag === 'nav') return 'navigation'
  if (tag === 'form') return 'form'
  if (tag === 'progress') return 'progressbar'
  if (tag === 'section' && ('aria-label' in attrs || 'aria-labelledby' in attrs)) return 'region'
  return undefined
}

function rootOf(node: MarkupElement): MarkupElement {
  let at = node
  while (at.parent) at = at.parent
  return at
}

/** The accessible name: `aria-label`, `aria-labelledby` text, `alt`, `title`, else the text. */
export function nameOf(node: MarkupElement): string {
  const { attrs } = node
  if (attrs['aria-label'] !== undefined) return attrs['aria-label'].trim()
  if (attrs['aria-labelledby'] !== undefined) {
    const all = [...descendants(rootOf(node))]
    return attrs['aria-labelledby']
      .split(/\s+/)
      .map((id) => all.find((each) => each.attrs.id === id))
      .filter((each) => each !== undefined)
      .map((each) => textOf(each))
      .join(' ')
  }
  if (attrs.alt !== undefined) return attrs.alt.trim()
  if (attrs.title !== undefined) return attrs.title.trim()
  return textOf(node)
}

/** `disabled` or `aria-disabled="true"` on the element, or a `disabled` fieldset around it. */
export function isDisabled(node: MarkupElement): boolean {
  if ('disabled' in node.attrs || node.attrs['aria-disabled'] === 'true') return true
  for (let at = node.parent; at; at = at.parent)
    if (at.tag === 'fieldset' && 'disabled' in at.attrs) return true
  return false
}

const matches = (value: string, expected: string | RegExp) =>
  typeof expected === 'string' ? value === expected : expected.test(value)

function fits(node: MarkupElement, query: MarkupQuery): boolean {
  if (query.tag !== undefined && node.tag !== query.tag.toLowerCase()) return false
  if (query.role !== undefined && roleOf(node) !== query.role) return false
  if (query.attrs)
    for (const [name, value] of Object.entries(query.attrs)) {
      const actual = node.attrs[name.toLowerCase()]
      if (actual === undefined || (value !== true && actual !== value)) return false
    }
  if (query.name !== undefined && !matches(nameOf(node), query.name)) return false
  if (query.text !== undefined && !matches(textOf(node), query.text)) return false
  return true
}

function describeQuery(query: MarkupQuery) {
  return JSON.stringify(query, (_key, value) => (value instanceof RegExp ? String(value) : value))
}

/** Queries over `html` (or over an element already found, to search inside it). */
export function markup(html: string | MarkupElement): Markup {
  const root = typeof html === 'string' ? parseMarkup(html) : html
  const all = (query: MarkupQuery) => [...descendants(root)].filter((node) => fits(node, query))
  return {
    root,
    all,
    find: (query) => all(query)[0],
    get(query) {
      const found = all(query)
      if (found.length !== 1)
        throw new Error(
          `markup: ${found.length} elements match ${describeQuery(query)}, expected 1`,
        )
      return found[0]
    },
  }
}
