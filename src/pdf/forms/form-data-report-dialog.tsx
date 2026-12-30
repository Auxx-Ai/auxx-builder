/**
 * The report of File › Import › Form data: how many values were filled, the names no field has, the
 * values refused with their reasons (read-only, linked, calculated, format, range, not a choice)
 * and, in a Set, the PDFs left out.
 */
import { Button } from '../../ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/components/dialog'
import type { FormDataReport } from './form-data-transfer'

const plural = (count: number, one: string, many: string) =>
  `${count === 1 ? 'one' : count} ${count === 1 ? one : many}`

/** A sentence's first letter in capitals. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The sentence under the title. */
export function formDataReportSummary(report: FormDataReport): string {
  const parts = [`Filled ${plural(report.filled, 'value', 'values')}.`]
  if (report.refused.length)
    parts.push(sentence(`${plural(report.refused.length, 'value was', 'values were')} not taken.`))
  if (report.unknown.length)
    parts.push(
      sentence(`${plural(report.unknown.length, 'name matches', 'names match')} no field.`),
    )
  if (report.skipped.length)
    parts.push(sentence(`${plural(report.skipped.length, 'PDF was', 'PDFs were')} left out.`))
  return parts.join(' ')
}

export function FormDataReportDialog({
  report,
  onClose,
}: {
  report: FormDataReport | null
  onClose(): void
}) {
  const where = (document: string) => (report?.several ? `${document}: ` : '')
  return (
    <Dialog open={!!report} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" position="tc" data-testid="form-data-report">
        <DialogHeader>
          <DialogTitle>Form data imported</DialogTitle>
          {report && <DialogDescription>{formDataReportSummary(report)}</DialogDescription>}
        </DialogHeader>
        {report && (
          <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto px-1 text-sm">
            {report.refused.length > 0 && (
              <section>
                <h3 className="mb-1 font-medium">Not taken</h3>
                <ul className="flex flex-col gap-1">
                  {report.refused.map((item, i) => (
                    <li key={`${item.document}-${item.name}-${i}`}>
                      <span className="font-medium">
                        {where(item.document)}
                        {item.name}
                      </span>
                      {item.value ? ` (“${item.value}”)` : ''}: {item.reason}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {report.unknown.length > 0 && (
              <section>
                <h3 className="mb-1 font-medium">No field of this name</h3>
                <ul className="flex flex-col gap-1">
                  {report.unknown.map((item, i) => (
                    <li key={`${item.document}-${item.name}-${i}`}>
                      {where(item.document)}
                      {item.name}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {report.skipped.length > 0 && (
              <section>
                <h3 className="mb-1 font-medium">PDFs left out</h3>
                <ul className="flex flex-col gap-1">
                  {report.skipped.map((item, i) => (
                    <li key={`${item.document}-${i}`}>
                      <span className="font-medium">{item.document}</span>: {item.reason}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose} data-dialog-submit>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
