/**
 * The Inspector's Arrange row: the four draw order commands as icon buttons over the selected
 * markups, each tooltip naming the command and its shortcut, or why the command is not offered; and
 * the Align row: Align and Distribute (decision 5). One undoable command per press.
 */
import { useKeymapVersion } from '../../shell/keyboard/use-keymap'
import { IconButton } from '../../ui/components/icon-button'
import { FieldPanelRow } from '../../ui/field-panel'
import {
  alignRowReason,
  arrangeRowShortcut,
  PDF_ALIGN_ROWS,
  PDF_ARRANGE_ROWS,
} from '../app/arrange-meta'
import { alignAvailability, alignCommandMutation } from '../commands/align'
import { arrangeAvailability, arrangeMarkupsMutation } from '../commands/arrange'
import type { PdfDocument } from '../model/document'
import type { PdfRunCommand } from './run-command'

export function PdfArrangeRow({
  document,
  markupIds,
  run,
}: {
  document: PdfDocument
  markupIds: readonly string[]
  run: PdfRunCommand
}) {
  // The shortcuts follow the user's keymap.
  useKeymapVersion()
  const reasons = arrangeAvailability(document, markupIds)
  const alignReasons = alignAvailability(document, markupIds)
  return (
    <>
      <FieldPanelRow title="Arrange" description="Change which markups cover which on the page.">
        <div className="flex items-center gap-0.5 px-1" role="group" aria-label="Arrange">
          {PDF_ARRANGE_ROWS.map((row) => {
            const Icon = row.icon
            return (
              <IconButton
                key={row.command}
                size="icon-xs"
                variant="ghost"
                wrap
                label={row.label}
                shortcut={arrangeRowShortcut(row)}
                disabledReason={reasons[row.command] ?? undefined}
                data-arrange-command={row.command}
                onClick={() => run(arrangeMarkupsMutation(markupIds, row.command))}
              >
                <Icon />
              </IconButton>
            )
          })}
        </div>
      </FieldPanelRow>
      <FieldPanelRow title="Align" description="Line up or evenly space the markups on their page.">
        <div className="flex flex-wrap items-center gap-0.5 px-1" role="group" aria-label="Align">
          {PDF_ALIGN_ROWS.map((row) => {
            const Icon = row.icon
            return (
              <IconButton
                key={row.id}
                size="icon-xs"
                variant="ghost"
                wrap
                label={row.label}
                disabledReason={alignRowReason(alignReasons, row.command) ?? undefined}
                data-align-command={row.id}
                onClick={() => run(alignCommandMutation(markupIds, row.command))}
              >
                <Icon />
              </IconButton>
            )
          })}
        </div>
      </FieldPanelRow>
    </>
  )
}
