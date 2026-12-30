/**
 * The formula field's ProseMirror document: one paragraph of text and `reference` atoms (a badge
 * each). A reference keeps its exact source text (`raw`), so the document's text is the formula as
 * typed (UI11). Loaded only with the editor (`formula-editor.ts`, lazily).
 */
import { type Node, Schema } from 'prosemirror-model'
import type { FormulaSyntax } from '../../formula/formula'
import { type FormulaReference, type FormulaSegment, formulaSegments } from './formula-field-model'

export const formulaSchema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: {
      content: 'inline*',
      whitespace: 'pre',
      parseDOM: [{ tag: 'div' }],
      toDOM: () => ['div', 0],
    },
    text: { group: 'inline' },
    reference: {
      group: 'inline',
      inline: true,
      atom: true,
      selectable: true,
      draggable: false,
      attrs: {
        ref: { default: 'name' },
        name: {},
        bracketed: { default: false },
        raw: {},
      },
      leafText: (node) => node.attrs.raw as string,
      parseDOM: [
        {
          tag: 'span[data-formula-ref]',
          getAttrs: (dom) => {
            const element = dom as HTMLElement
            return {
              ref: element.dataset.formulaRef ?? 'name',
              name: element.dataset.name ?? '',
              bracketed: element.dataset.bracketed === 'true',
              raw: element.dataset.raw ?? '',
            }
          },
        },
      ],
      toDOM: (node) => [
        'span',
        {
          'data-formula-ref': node.attrs.ref,
          'data-name': node.attrs.name,
          'data-bracketed': String(node.attrs.bracketed),
          'data-raw': node.attrs.raw,
        },
        node.attrs.raw,
      ],
    },
  },
  marks: {},
})

/** A reference's node attributes. */
export const referenceOf = (node: Node): FormulaReference => ({
  ref: node.attrs.ref as FormulaReference['ref'],
  name: node.attrs.name as string,
  bracketed: node.attrs.bracketed as boolean,
  raw: node.attrs.raw as string,
})

/** The nodes of segments (text and reference atoms). */
export function nodesOfSegments(segments: readonly FormulaSegment[]): Node[] {
  return segments.flatMap((segment) => {
    if (segment.kind === 'text')
      return segment.text ? [formulaSchema.text(segment.text)] : ([] as Node[])
    const { kind: _kind, ...attrs } = segment
    return [formulaSchema.nodes.reference.create(attrs)]
  })
}

/** The document of formula text: references where `formulaSegments` finds them. */
export function docFromText(
  text: string,
  syntax: FormulaSyntax,
  isReference: (name: string) => boolean,
): Node {
  const paragraph = formulaSchema.nodes.paragraph.create(
    null,
    nodesOfSegments(formulaSegments(text, syntax, isReference)),
  )
  return formulaSchema.nodes.doc.create(null, paragraph)
}

/** The formula text of a document or a fragment's node (references as written). */
export const textOfDoc = (doc: Node): string =>
  doc.textBetween(0, doc.content.size, '\n', (leaf) => leaf.attrs.raw as string)

/** A piece of the text: a text node's run or one reference (`raw` long, one position). */
export interface TextPiece {
  /** Offsets into the text. */
  from: number
  to: number
  /** The document position where the piece starts. */
  pos: number
  reference: boolean
  node: Node
}

/** The document's text and where each piece of it sits (offsets ↔ positions). */
export interface TextLayout {
  text: string
  pieces: TextPiece[]
}

export function layoutOf(doc: Node): TextLayout {
  const pieces: TextPiece[] = []
  let text = ''
  doc.descendants((node, pos) => {
    if (node.isText || node.type.name === 'reference') {
      const piece = node.isText ? node.text! : (node.attrs.raw as string)
      pieces.push({
        from: text.length,
        to: text.length + piece.length,
        pos,
        reference: !node.isText,
        node,
      })
      text += piece
      return false
    }
    return true
  })
  return { text, pieces }
}

/**
 * The document position of a text offset: inside a text piece exactly; inside a reference, before
 * it (`bias` -1) or after it (1). The end of the text is the end of the paragraph.
 */
export function positionAt(layout: TextLayout, offset: number, bias: -1 | 1 = 1): number {
  for (const piece of layout.pieces) {
    if (offset < piece.from || offset > piece.to) continue
    if (!piece.reference) return piece.pos + (offset - piece.from)
    if (offset === piece.from) return piece.pos
    if (offset === piece.to) return piece.pos + 1
    return bias < 0 ? piece.pos : piece.pos + 1
  }
  const last = layout.pieces.at(-1)
  return last ? last.pos + last.node.nodeSize : 1
}

/** The text offset of a document position. */
export function offsetAt(layout: TextLayout, pos: number): number {
  for (const piece of layout.pieces) {
    const size = piece.node.nodeSize
    if (pos < piece.pos || pos > piece.pos + size) continue
    if (!piece.reference) return piece.from + (pos - piece.pos)
    return pos === piece.pos ? piece.from : piece.to
  }
  return pos <= 1 ? 0 : layout.text.length
}
