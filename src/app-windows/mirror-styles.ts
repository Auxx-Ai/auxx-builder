/**
 * The app's styles in a tile window (tile windows plan, TW11): a tile window's document starts
 * empty, so its head takes a copy of every stylesheet `<link>` and `<style>` of the main document,
 * in the same order, and keeps up with styles added, removed or changed later (lazily loaded
 * chunks, the dev server's updates). The root element's attributes follow too: the theme class,
 * `color-scheme` and the inline CSS variables, and the `data-*` flags CSS reads, except those of the
 * main window's own layout (`MAIN_ONLY`): a tile window is laid out as a desktop window.
 */

/** Root attributes of the phone and tablet layout (`ui/lib/device-layout.ts`, `PhoneDock`). */
const MAIN_ONLY: ReadonlySet<string> = new Set(['data-device', 'data-phone-dock'])

const STYLE = 'link[rel~="stylesheet"], style'

type StyleElement = HTMLLinkElement | HTMLStyleElement

const isStyle = (node: Node): node is StyleElement =>
  node.nodeType === 1 && (node as Element).matches(STYLE)

/** The styled node of `from` that `node` is or is inside of, if any. */
function styleOf(node: Node | null, head: HTMLHeadElement): StyleElement | null {
  for (let at = node; at && at !== head; at = at.parentNode)
    if (isStyle(at) && at.parentNode === head) return at
  return null
}

/** A copy of `source` for `to`, with a link's address made absolute. */
function copyOf(source: StyleElement, to: Document): Element {
  const copy = to.importNode(source, true)
  if (source.localName === 'link') copy.setAttribute('href', (source as HTMLLinkElement).href)
  return copy
}

/** Makes the attributes of `to` those of `from`, without `MAIN_ONLY`. */
function copyAttributes(from: Element, to: Element) {
  for (const name of to.getAttributeNames()) if (!from.hasAttribute(name)) to.removeAttribute(name)
  for (const name of from.getAttributeNames()) {
    if (MAIN_ONLY.has(name)) continue
    const value = from.getAttribute(name) ?? ''
    if (to.getAttribute(name) !== value) to.setAttribute(name, value)
  }
}

/**
 * Copies the styles of `from` into `to` and follows their changes until the returned function
 * runs, which stops following and removes the copies (the root's attributes stay).
 */
export function mirrorStyles(from: Document, to: Document): () => void {
  const fromHead = from.head
  const toHead = to.head
  const copies = new Map<StyleElement, Element>()

  const sync = () => {
    const sources: StyleElement[] = [...fromHead.children].filter(isStyle)
    for (const [source, copy] of copies) {
      if (sources.includes(source)) continue
      copy.remove()
      copies.delete(source)
    }
    // In source order: each copy goes before the copy of the next source; the last stays where
    // it is once in the head, so the tile's own styles appended later keep their place.
    for (let index = sources.length - 1, next: Element | null = null; index >= 0; index--) {
      const source = sources[index]
      let copy = copies.get(source)
      if (!copy) {
        copy = copyOf(source, to)
        copies.set(source, copy)
      }
      if (copy.parentNode !== toHead || (next && copy.nextElementSibling !== next))
        toHead.insertBefore(copy, next)
      next = copy
    }
  }
  const replace = (source: StyleElement) => {
    const old = copies.get(source)
    if (!old) return
    const copy = copyOf(source, to)
    old.replaceWith(copy)
    copies.set(source, copy)
  }

  sync()
  copyAttributes(from.documentElement, to.documentElement)

  const Observer = from.defaultView?.MutationObserver ?? MutationObserver
  const heads = new Observer((records) => {
    const changed = new Set<StyleElement>()
    let listChanged = false
    for (const record of records) {
      if (record.target === fromHead && record.type === 'childList') listChanged = true
      else {
        const source = styleOf(record.target, fromHead)
        if (source) changed.add(source)
      }
    }
    if (listChanged) sync()
    for (const source of changed) replace(source)
  })
  heads.observe(fromHead, { childList: true, subtree: true, characterData: true, attributes: true })
  const root = new Observer(() => copyAttributes(from.documentElement, to.documentElement))
  root.observe(from.documentElement, { attributes: true })

  return () => {
    heads.disconnect()
    root.disconnect()
    for (const copy of copies.values()) copy.remove()
    copies.clear()
  }
}
