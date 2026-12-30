/**
 * "Changed by an agent while closed": the band under the app bar of the Builder, the PDF app and
 * the Estimator when the shown document was changed by an AI agent while no window had it open. It
 * names the connection, the number of edits and the revision, lists the steps on demand (time,
 * label, tool, changes, connection) and offers **Restore to before** (the source's: a new revision
 * with the body before the agent's first edit, or a local document's copy kept before the burst)
 * and Dismiss, remembered per document and change (`agent-changes.ts`). Info severity tokens, the
 * band's height and type as the Estimator's read-only revision band (`RevisionBanner`).
 */
import { Bot, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../ui/components/button'
import { toast } from '../../ui/components/sonner'
import {
  type AgentChangesSource,
  type AgentChangesView,
  agentChangesSummary,
  isDismissed,
  rememberDismissed,
} from '../agent-changes'

const timeText = (at: string) => {
  const date = new Date(at)
  return Number.isNaN(date.getTime())
    ? at
    : date.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
}

export function AgentChangesBanner({
  source,
  onRestored,
}: {
  /** The shown document's source, or null (nothing to show). */
  source: AgentChangesSource | null
  /** Reads the document again after Restore to before. */
  onRestored(): void
}) {
  const [view, setView] = useState<AgentChangesView | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setView(null)
    setExpanded(false)
    if (!source) return
    let current = true
    source
      .read()
      .then((found) => {
        if (current) setView(found && !isDismissed(found) ? found : null)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [source])
  if (!source || !view) return null
  const restore = async () => {
    if (!source.restore) return
    setBusy(true)
    try {
      await source.restore()
      setView(null)
      toast.success('Restored to before the agent’s edits')
      onRestored()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const dismiss = () => {
    rememberDismissed(view)
    setView(null)
    void source.dismissed?.().catch(() => {})
  }
  return (
    <div
      className="shrink-0 border-b border-[var(--severity-info-border)] bg-[var(--severity-info-bg)] text-xs text-[var(--severity-info-fg)]"
      role="status"
      data-testid="agent-changes-banner"
    >
      <div className="flex min-h-9 items-center gap-2 px-3 py-1">
        <Bot size={14} className="shrink-0" aria-hidden />
        <span className="font-medium">Changed by an agent while closed</span>
        <span className="min-w-0 flex-1 truncate">{agentChangesSummary(view)}</span>
        <Button size="xs" variant="ghost" onClick={() => setExpanded((open) => !open)}>
          {expanded ? 'Hide steps' : 'Show steps'}
        </Button>
        {source.restore && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void restore()}>
            <RotateCcw size={12} aria-hidden />
            Restore to before
          </Button>
        )}
        <Button size="xs" variant="ghost" aria-label="Dismiss" title="Dismiss" onClick={dismiss}>
          <X size={12} aria-hidden />
        </Button>
      </div>
      {expanded && (
        <ol className="max-h-40 overflow-y-auto px-3 pb-2" data-testid="agent-changes-steps">
          {view.steps.map((step) => (
            <li key={step.key} className="flex gap-2 py-0.5">
              <span className="w-28 shrink-0 tabular-nums">{timeText(step.at)}</span>
              <span className="min-w-0 flex-1 truncate" title={step.input}>
                {step.label}
              </span>
              <span className="shrink-0 opacity-75">{step.tool}</span>
              {step.changes !== null && (
                <span className="w-20 shrink-0 text-right tabular-nums opacity-75">
                  {step.changes} change{step.changes === 1 ? '' : 's'}
                </span>
              )}
              {view.clients.length > 1 && (
                <span className="w-20 shrink-0 truncate opacity-75">{step.client}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
