import { describe, expect, it } from 'vitest'
import { mirrorStyles } from './mirror-styles'

/**
 * A small DOM of heads and roots (Vitest runs in Node): elements with attributes, children and
 * text, and a MutationObserver whose records the test delivers with `flush`. Only what
 * `mirrorStyles` reads.
 */
type Record = { type: 'childList' | 'attributes' | 'characterData'; target: El }

class El {
  readonly nodeType = 1
  parentNode: El | null = null
  readonly children: El[] = []
  private readonly attributes = new Map<string, string>()
  private text = ''
  constructor(
    readonly localName: string,
    readonly doc: Doc,
  ) {}
  get textContent() {
    return this.text
  }
  set textContent(value: string) {
    this.text = value
    this.doc.record({ type: 'characterData', target: this })
  }
  get href() {
    return new URL(this.getAttribute('href') ?? '', this.doc.base).href
  }
  get nextElementSibling(): El | null {
    const siblings = this.parentNode?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  matches(selector: string) {
    expect(selector).toBe('link[rel~="stylesheet"], style')
    return (
      this.localName === 'style' ||
      (this.localName === 'link' &&
        (this.getAttribute('rel') ?? '').split(' ').includes('stylesheet'))
    )
  }
  getAttributeNames() {
    return [...this.attributes.keys()]
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
    this.doc.record({ type: 'attributes', target: this })
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
    this.doc.record({ type: 'attributes', target: this })
  }
  insertBefore(node: El, before: El | null) {
    node.remove()
    const index = before ? this.children.indexOf(before) : -1
    this.children.splice(index < 0 ? this.children.length : index, 0, node)
    node.parentNode = this
    this.doc.record({ type: 'childList', target: this })
    return node
  }
  append(...nodes: El[]) {
    for (const node of nodes) this.insertBefore(node, null)
  }
  remove() {
    const parent = this.parentNode
    if (!parent) return
    parent.children.splice(parent.children.indexOf(this), 1)
    this.parentNode = null
    this.doc.record({ type: 'childList', target: parent })
  }
  replaceWith(node: El) {
    const parent = this.parentNode
    if (!parent) return
    parent.insertBefore(node, this)
    this.remove()
  }
}

class Doc {
  readonly head: El
  readonly documentElement: El
  private observers: Array<{
    target: El
    deep: boolean
    queue: Record[]
    callback: (r: Record[]) => void
  }> = []
  readonly defaultView: { MutationObserver: unknown }
  constructor(readonly base = 'app://bundle/') {
    this.documentElement = new El('html', this)
    this.head = new El('head', this)
    const doc = this
    this.defaultView = {
      MutationObserver: class {
        constructor(private readonly callback: (r: Record[]) => void) {}
        observe(target: El, options: { subtree?: boolean }) {
          doc.observers.push({
            target,
            deep: !!options.subtree,
            queue: [],
            callback: this.callback,
          })
        }
        disconnect() {
          doc.observers = doc.observers.filter((entry) => entry.callback !== this.callback)
        }
      },
    }
  }
  createElement(tag: string, attributes: { [name: string]: string } = {}, text = '') {
    const element = new El(tag, this)
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
    if (text) element.textContent = text
    return element
  }
  importNode(source: El) {
    const copy = this.createElement(source.localName, {}, source.textContent)
    for (const name of source.getAttributeNames())
      copy.setAttribute(name, source.getAttribute(name)!)
    return copy
  }
  record(record: Record) {
    for (const entry of this.observers) {
      let at: El | null = record.target
      while (at && at !== entry.target && entry.deep) at = at.parentNode
      if (at === entry.target) entry.queue.push(record)
    }
  }
  /** Delivers the queued records, as the browser does after the task. */
  flush() {
    for (const entry of [...this.observers]) {
      const records = entry.queue.splice(0)
      if (records.length) entry.callback(records)
    }
  }
}

const mirror = (from: Doc, to: Doc) =>
  mirrorStyles(from as unknown as Document, to as unknown as Document)
const describeHead = (doc: Doc) =>
  doc.head.children.map((node) =>
    node.localName === 'link' ? `link ${node.getAttribute('href')}` : `style ${node.textContent}`,
  )

describe('mirrorStyles', () => {
  it('copies stylesheets and styles in order, with absolute link addresses', () => {
    const from = new Doc()
    from.head.append(
      from.createElement('link', { rel: 'stylesheet', href: '/assets/app.css' }),
      from.createElement('meta', { charset: 'utf-8' }),
      from.createElement('link', { rel: 'modulepreload', href: '/assets/app.js' }),
      from.createElement('style', {}, '.a{}'),
    )
    const to = new Doc('about:blank')
    mirror(from, to)
    expect(describeHead(to)).toEqual(['link app://bundle/assets/app.css', 'style .a{}'])
  })

  it('follows styles added, changed and removed later, keeping their order', () => {
    const from = new Doc()
    const first = from.createElement('style', {}, '.a{}')
    const last = from.createElement('style', {}, '.c{}')
    from.head.append(first, last)
    const to = new Doc()
    mirror(from, to)
    const middle = from.createElement('link', { rel: 'stylesheet', href: '/chunk.css' })
    from.head.insertBefore(middle, last)
    from.flush()
    expect(describeHead(to)).toEqual(['style .a{}', 'link app://bundle/chunk.css', 'style .c{}'])
    first.textContent = '.a{color:red}'
    middle.setAttribute('href', '/chunk2.css')
    from.flush()
    expect(describeHead(to)).toEqual([
      'style .a{color:red}',
      'link app://bundle/chunk2.css',
      'style .c{}',
    ])
    middle.remove()
    from.flush()
    expect(describeHead(to)).toEqual(['style .a{color:red}', 'style .c{}'])
  })

  it("keeps the root's attributes equal to the main root's", () => {
    const from = new Doc()
    from.documentElement.setAttribute('class', 'dark')
    from.documentElement.setAttribute('style', 'color-scheme: dark; --planner-height: 400px')
    const to = new Doc()
    to.documentElement.setAttribute('lang', 'de')
    mirror(from, to)
    expect(to.documentElement.getAttribute('class')).toBe('dark')
    expect(to.documentElement.hasAttribute('lang')).toBe(false)
    from.documentElement.setAttribute('class', '')
    from.documentElement.setAttribute('data-pointer-kind', 'touch')
    from.documentElement.setAttribute('data-device', 'phone')
    from.documentElement.setAttribute('data-phone-dock', '')
    from.flush()
    expect(to.documentElement.getAttribute('class')).toBe('')
    expect(to.documentElement.getAttribute('data-pointer-kind')).toBe('touch')
    expect(to.documentElement.getAttribute('style')).toContain('--planner-height')
    // The phone layout is the main window's own.
    expect(to.documentElement.hasAttribute('data-device')).toBe(false)
    expect(to.documentElement.hasAttribute('data-phone-dock')).toBe(false)
  })

  it('stops following and removes its copies when stopped, leaving other styles', () => {
    const from = new Doc()
    from.head.append(from.createElement('style', {}, '.a{}'))
    const to = new Doc()
    const own = to.createElement('style', {}, '.own{}')
    to.head.append(own)
    const stop = mirror(from, to)
    expect(describeHead(to)).toEqual(['style .own{}', 'style .a{}'])
    stop()
    from.head.append(from.createElement('style', {}, '.b{}'))
    from.flush()
    expect(describeHead(to)).toEqual(['style .own{}'])
  })
})
