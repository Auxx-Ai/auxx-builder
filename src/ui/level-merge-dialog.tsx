/**
 * Merge into…: the level that stays is picked from the levels chosen, preselected on the one the
 * newest drawings name; the others become its aliases, with their elevations and views. Shared by
 * Project › Levels and grids and the Drawing index's Levels; the merge itself is the caller's (one
 * project edit).
 */
import { Merge } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from './components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/dialog'
import { RadioGroup, RadioGroupItemCard } from './components/radio-group'

/** A level offered to stay. */
export interface LevelMergeChoice {
  id: string
  name: string
  aliases?: readonly string[]
  /** What it holds, in words ("Structural: 3 views"). */
  holds?: string
}

export interface LevelMergeDialogProps {
  /** The levels to merge (two or more); null: closed. */
  levels: readonly LevelMergeChoice[] | null
  /** The level offered to stay (LM1); null: the first. */
  preselected: string | null
  onMerge: (into: string) => void
  onCancel: () => void
}

export function LevelMergeDialog({
  levels,
  preselected,
  onMerge,
  onCancel,
}: LevelMergeDialogProps) {
  const [into, setInto] = useState<string | null>(preselected)
  useEffect(() => setInto(preselected ?? levels?.[0]?.id ?? null), [preselected, levels])
  const kept = levels?.find((level) => level.id === into)
  const others = levels?.filter((level) => level.id !== into) ?? []
  return (
    <Dialog open={!!levels} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent size="sm" position="tc" data-testid="level-merge-dialog">
        <DialogHeader>
          <DialogTitle>Merge levels</DialogTitle>
          <DialogDescription>
            One floor named two ways. The level that stays takes the others’ names as aliases, their
            elevations and their views; Undo, or Unmerge on its alias, takes them back.
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          aria-label="Level that stays"
          value={into ?? ''}
          onValueChange={setInto}
          className="gap-2"
        >
          {levels?.map((level) => (
            <RadioGroupItemCard
              key={level.id}
              id={`level-merge-${level.id}`}
              value={level.id}
              size="sm"
              label={level.id === preselected ? `${level.name} (newest drawings)` : level.name}
              {...(level.aliases?.length && { sublabel: level.aliases.join(', ') })}
              {...(level.holds && { description: level.holds })}
              data-level-merge-choice={level.id}
            />
          ))}
        </RadioGroup>
        {kept && others.length > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="level-merge-summary">
            {others.map((level) => level.name).join(', ')}{' '}
            {others.length === 1 ? 'becomes' : 'become'}{' '}
            {others.length === 1 ? 'an alias' : 'aliases'} of {kept.name}.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!kept || !others.length}
            data-testid="level-merge-apply"
            onClick={() => kept && onMerge(kept.id)}
          >
            <Merge size={14} /> Merge into {kept?.name ?? '…'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
