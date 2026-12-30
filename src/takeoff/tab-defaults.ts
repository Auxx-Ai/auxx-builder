/**
 * Save as this tab's default (the sheet's Columns, the summary block's menus): what a person set on
 * a project's sheet goes to the tab in its cost book, for every project using it. An editor saves
 * it; anyone else sends it to the book's editors as a request (ED8), which changes nothing yet. On a
 * save, `saved` drops the person's own changes, as they are now the default.
 */
import { toast } from '../ui/components/sonner'
import type { TemplateBookRecord, TemplateEdit } from './contract/template-edits'
import type { TakeoffWorkbookPorts } from './workbook-ports'

export async function saveTabDefault({
  ports,
  projectId,
  bookId,
  tabName,
  what,
  edit,
  saved,
}: {
  ports: TakeoffWorkbookPorts
  projectId: string
  bookId: string
  tabName: string
  /** What is saved, as the messages and the book's history say it ("columns"). */
  what: string
  /** The edit, from the book's records; a refusal: nothing to send. */
  edit: (records: readonly TemplateBookRecord[]) => TemplateEdit | { refusal: string }
  saved: () => void
}): Promise<void> {
  const editing = await ports.book.editing(bookId).catch(() => null)
  if (!editing) return void toast.error('That cost book could not be read.')
  const change = edit(editing.records)
  if ('refusal' in change) return void toast.error(change.refusal)
  const answer = await ports.book
    .editTemplate(projectId, bookId, change, `${tabName}'s ${what}`)
    .catch(() => ({ refusal: 'That cost book could not be saved.' }))
  if ('refusal' in answer) return void toast.error(answer.refusal)
  if (answer.status === 'requested')
    return void toast.success(`Sent to the editors of ${answer.bookName} as a request.`)
  saved()
  toast.success(
    answer.status === 'changed'
      ? `Saved as ${tabName}'s default ${what} in ${answer.bookName}, for every project.`
      : `${answer.bookName} has these as ${tabName}'s default ${what} already.`,
  )
}
