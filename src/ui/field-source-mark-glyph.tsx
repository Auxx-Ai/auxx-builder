/** The drawing of a source mark (`field-source-mark.tsx`), apart so the chain's rows can draw it too. */
import { BookOpen, Box, DraftingCompass, Lock, MapPin, Package, Table2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { FieldSourceMarkKind } from './field-source-mark-kind'

/** What the mark draws; the grid draws the same in a cell's corner. */
export function markGlyph(mark: FieldSourceMarkKind | null, count: number | undefined): ReactNode {
  if (count !== undefined)
    return (
      <span className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] leading-none font-medium text-muted-foreground">
        {count}
      </span>
    )
  switch (mark) {
    case 'hand':
      // The look of `OverrideDot` while all items hold the value.
      return <span className="field-override-mark size-1.5 shrink-0 rounded-full bg-info" />
    case 'place':
      return <MapPin className="size-3! text-info" />
    case 'formula':
      return <span className="text-[11px] leading-none font-medium italic text-info">ƒ</span>
    case 'lock':
      return <Lock className="size-3! text-muted-foreground" />
    case 'drawing':
      return <DraftingCompass className="size-3! text-muted-foreground" />
    case 'table':
      return <Table2 className="size-3! text-info" />
    case 'model':
      return <Box className="size-3! text-muted-foreground" />
    case 'package':
      return <Package className="size-3! text-muted-foreground" />
    case 'book':
      return <BookOpen className="size-3! text-muted-foreground" />
    default:
      // Only with `revealWhenNone`: the look of `OverrideDot` while the value follows its source.
      return (
        <span className="field-override-mark size-1.5 shrink-0 rounded-full border border-muted-foreground/50" />
      )
  }
}
