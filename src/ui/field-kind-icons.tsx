import {
  Boxes,
  Grid3x3,
  Hash,
  ListChecks,
  Palette,
  Ruler,
  Shapes,
  Table2,
  TextCursorInput,
  ToggleLeft,
  TriangleRight,
} from 'lucide-react'
import type { ReactNode } from 'react'

/** The kinds a Fields row may show an icon for. */
export type FieldKindIcon =
  | 'choice'
  | 'number'
  | 'length'
  | 'boolean'
  | 'rows'
  | 'angle'
  | 'text'
  | 'family-type'
  | 'profile'
  | 'material'
  | 'fill-pattern'

/**
 * The kinds' icons: the New field menus, the Fields dialog's sidebar and the Fields rows (F41), and
 * the family parameter kinds of the family editor's Preview rows.
 */
export const FIELD_KIND_ICONS: Readonly<Record<FieldKindIcon, ReactNode>> = {
  choice: <ListChecks aria-hidden="true" />,
  number: <Hash aria-hidden="true" />,
  length: <Ruler aria-hidden="true" />,
  boolean: <ToggleLeft aria-hidden="true" />,
  rows: <Table2 aria-hidden="true" />,
  angle: <TriangleRight aria-hidden="true" />,
  text: <TextCursorInput aria-hidden="true" />,
  'family-type': <Boxes aria-hidden="true" />,
  profile: <Shapes aria-hidden="true" />,
  material: <Palette aria-hidden="true" />,
  'fill-pattern': <Grid3x3 aria-hidden="true" />,
}
