import { ChevronRight } from 'lucide-react'
import { Button } from './components/button'

/**
 * The breadcrumb over the fields of a part of a record (a 3D object's child, a sketch edge of a
 * floor or roof): the record's name, which goes back to the record, then the part.
 */
export function InspectorBreadcrumb({
  parent,
  parentLabel,
  onParent,
  current,
}: {
  parent: string
  /** Accessible name of the parent's button ("Select 3D object"). */
  parentLabel: string
  /** Back to the record; absent: the parent is named only. */
  onParent?: () => void
  current: string
}) {
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex min-w-0 items-center gap-0.5 border-b px-1.5 py-1 text-xs"
    >
      {onParent ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="min-w-0 shrink"
          aria-label={parentLabel}
          onClick={onParent}
        >
          <span className="truncate">{parent}</span>
        </Button>
      ) : (
        <span className="min-w-0 truncate px-2 text-muted-foreground">{parent}</span>
      )}
      <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
      <span aria-current="page" className="min-w-0 truncate px-2 font-medium">
        {current}
      </span>
    </nav>
  )
}
