/**
 * Delete project (`delete-project.ts`): a confirmation that moves the project to Trash and offers,
 * one checkbox per kind with its count, the documents homed in it (drawings, designs, estimates,
 * boards). Nothing is ticked at first: the project alone. The primary names what goes ("Move
 * project and 12 documents to Trash").
 */
import { useEffect, useState } from 'react'
import { Button } from './components/button'
import { Checkbox } from './components/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/dialog'
import { Kbd, KbdSubmit } from './components/kbd'
import { Label } from './components/label'
import type { ProjectTrashGroup } from './delete-project'

export function DeleteProjectDialog({
  open,
  name,
  groups,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean
  /** The project's name, in the title. */
  name: string
  /** Its own documents by kind (`projectTrashGroups`). */
  groups: readonly ProjectTrashGroup[]
  /** Moving runs: the actions are disabled. */
  busy?: boolean
  onCancel: () => void
  /** The documents ticked, to move to Trash with the project. */
  onConfirm: (ids: readonly string[]) => void
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  // Each opening starts with the project alone.
  useEffect(() => {
    if (open) setTicked(new Set())
  }, [open])
  const ids = groups.filter((group) => ticked.has(group.kind)).flatMap((group) => group.ids)
  const confirmText = ids.length
    ? `Move project and ${ids.length} document${ids.length === 1 ? '' : 's'} to Trash`
    : 'Move project to Trash'
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent size="sm" position="tc" data-testid="delete-project-dialog">
        <DialogHeader>
          <DialogTitle>Delete {name}?</DialogTitle>
          <DialogDescription>
            {groups.length
              ? 'The project moves to Trash. Its documents stay in the library unless you tick them below. You can restore everything from Trash in the library.'
              : 'The project moves to Trash. You can restore it from Trash in the library.'}
          </DialogDescription>
        </DialogHeader>
        {groups.length > 0 && (
          <fieldset className="flex flex-col gap-2 py-1" disabled={busy}>
            <legend className="mb-1 text-xs text-muted-foreground">Also move to Trash</legend>
            {groups.map((group) => {
              const id = `delete-project-${group.kind}`
              return (
                <div key={group.kind} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={ticked.has(group.kind)}
                    data-delete-project-kind={group.kind}
                    onCheckedChange={(checked) =>
                      setTicked((before) => {
                        const next = new Set(before)
                        if (checked === true) next.add(group.kind)
                        else next.delete(group.kind)
                        return next
                      })
                    }
                  />
                  <Label htmlFor={id} className="flex-1 font-normal">
                    {group.label}
                  </Label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {group.ids.length}
                  </span>
                </div>
              )
            })}
          </fieldset>
        )}
        <DialogFooter className="gap-2 pt-2 sm:gap-0 sm:pt-0">
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            size="sm"
            variant="destructive"
            disabled={busy}
            data-testid="delete-project-confirm"
            onClick={() => onConfirm(ids)}
          >
            {confirmText} <KbdSubmit variant="default" size="sm" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
