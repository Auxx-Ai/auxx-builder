/**
 * Compact Review OCR panel for inspecting and correcting low-confidence OCR words, with a review
 * overlay toggle.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Crosshair } from 'lucide-react'
import { Badge } from '../../ui/components/badge'
import { Button } from '../../ui/components/button'
import { Input } from '../../ui/components/input'
import { Switch } from '../../ui/components/switch'
import { cn } from '../../ui/lib/utils'
import type { OcrReviewItem } from './review'

export interface OcrReviewPanelProps {
  items: readonly OcrReviewItem[]
  showOverlay: boolean
  onToggleOverlay: (show: boolean) => void
  onFocusItem: (item: OcrReviewItem) => void
  onCorrect: (item: OcrReviewItem, newText: string) => void | Promise<void>
  className?: string
}

function formatConfidencePercent(confidence: number): string {
  const clamped = Math.max(0, Math.min(1, confidence))
  return `${Math.round(clamped * 100)}%`
}

interface OcrReviewRowProps {
  item: OcrReviewItem
  onFocusItem: (item: OcrReviewItem) => void
  onCorrect: (item: OcrReviewItem, newText: string) => void | Promise<void>
}

function OcrReviewRow({ item, onFocusItem, onCorrect }: OcrReviewRowProps) {
  const [draft, setDraft] = useState(item.text)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraft(item.text)
  }, [item.text])

  const trimmed = draft.trim()

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!trimmed || saving) return
    setSaving(true)
    try {
      await onCorrect(item, trimmed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <li
      className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background/60 p-2"
      data-testid="ocr-review-item"
      data-run-index={item.runIndex}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="group flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-foreground hover:text-info focus-visible:outline-1 focus-visible:outline-ring"
          onClick={() => onFocusItem(item)}
          title="Jump to word on page"
          data-testid="ocr-review-focus"
        >
          <Crosshair
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground group-hover:text-info"
          />
          <span className="truncate font-medium">{item.text}</span>
        </button>
        <Badge tone="warning" data-testid="ocr-review-confidence">
          {formatConfidencePercent(item.confidence)}
        </Badge>
      </div>
      <form className="flex items-center gap-1.5" onSubmit={handleSubmit}>
        <Input
          size="sm"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={`Correct OCR word ${item.text}`}
          className="h-6 min-w-0 flex-1 rounded-md px-2 text-xs"
          disabled={saving}
        />
        <Button
          type="submit"
          size="xs"
          variant="default"
          disabled={saving || trimmed.length === 0}
          data-testid="ocr-review-save"
        >
          Save
        </Button>
      </form>
    </li>
  )
}

/**
 * Compact Review OCR panel displaying uncertain OCR words, a toggle for OCR bounding boxes on the
 * canvas, click-to-jump navigation, and inline word correction.
 */
export function OcrReviewPanel({
  items,
  showOverlay,
  onToggleOverlay,
  onFocusItem,
  onCorrect,
  className,
}: OcrReviewPanelProps) {
  const countLabel = items.length === 1 ? '1 uncertain word' : `${items.length} uncertain words`

  return (
    <section
      className={cn('flex h-full min-h-0 flex-col bg-background text-foreground', className)}
      aria-label="Review OCR"
      data-testid="ocr-review-panel"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{countLabel}</span>
          <Badge tone={items.length > 0 ? 'warning' : 'neutral'} data-testid="ocr-review-count">
            {items.length}
          </Badge>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none">
          <span>Show OCR boxes</span>
          <Switch
            size="sm"
            checked={showOverlay}
            onCheckedChange={onToggleOverlay}
            aria-label="Show OCR boxes"
            data-testid="ocr-review-overlay-toggle"
          />
        </label>
      </header>

      {items.length === 0 ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 py-8 text-center text-xs text-muted-foreground"
          data-testid="ocr-review-empty"
        >
          <CheckCircle2 aria-hidden="true" className="size-5 text-muted-foreground/70" />
          <p>All OCR words are high confidence.</p>
        </div>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2">
          {items.map((item) => (
            <OcrReviewRow
              key={`${item.pageIndex}:${item.runIndex}`}
              item={item}
              onFocusItem={onFocusItem}
              onCorrect={onCorrect}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
