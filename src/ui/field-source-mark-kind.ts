/**
 * The source mark of a value, without its drawing (`field-source-mark.tsx`). The estimate's cells
 * add four: `table` a rate table slot, `model` a model query, `package` a package covering the
 * line, `book` a cost book item.
 */
export type FieldSourceMarkKind =
  | 'lock'
  | 'hand'
  | 'place'
  | 'formula'
  | 'drawing'
  | 'table'
  | 'model'
  | 'package'
  | 'book'
