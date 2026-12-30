/**
 * Standalone PDF status-bar OCR banner and status control.
 */
import { AlertCircle, ChevronDown, Loader2, ScanText, X } from 'lucide-react'
import { StatusBarItem, StatusBarText } from '../../shell/ui/status-bar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { ocrBannerText, type PdfOcrUiState } from './use-pdf-ocr'

export interface PdfOcrStatusControlProps {
  state: PdfOcrUiState
  /** Whether "OCR all pages needing OCR" can run (at least one page in the document). */
  canRunAll?: boolean
  onRunCurrentPage: () => void
  onRunAllPages: () => void
  onRetry?: () => void
  onCancel: () => void
  onClearCurrentPage: () => void
  onDismiss: () => void
}

/**
 * Compact status-bar control for local PDF OCR:
 * - Progress (`OCR 2/8`) + Cancel while running.
 * - Error notice + Retry on failure.
 * - Subtle one-click notice (`Scanned page · Run OCR` / `Stroked CAD text · Run OCR`) + options
 *   menu when the active page needs OCR.
 * - Subtle `OCR` badge + menu (`Re-run OCR on this page` / `Clear OCR text`) when cached OCR exists.
 */
export function PdfOcrStatusControl({
  state,
  canRunAll = true,
  onRunCurrentPage,
  onRunAllPages,
  onRetry,
  onCancel,
  onClearCurrentPage,
  onDismiss,
}: PdfOcrStatusControlProps) {
  if (state.running) {
    const { done, total, pageLabel } = state.running
    const progressLabel = pageLabel ? `Running OCR on ${pageLabel}` : 'Running local OCR'
    return (
      <span
        className="flex min-w-0 items-stretch"
        data-testid="status-ocr"
        data-ocr-state="running"
      >
        <StatusBarText title={progressLabel}>
          <Loader2 aria-hidden="true" className="animate-spin" />
          <span className="tabular-nums">{`OCR ${done}/${total}`}</span>
        </StatusBarText>
        <StatusBarItem
          aria-label="Cancel OCR"
          data-testid="status-ocr-cancel"
          tooltip="Cancel OCR"
          onClick={onCancel}
        >
          <X aria-hidden="true" />
        </StatusBarItem>
      </span>
    )
  }

  if (state.error) {
    return (
      <span className="flex min-w-0 items-stretch" data-testid="status-ocr" data-ocr-state="error">
        <StatusBarText className="text-destructive" title={state.error}>
          <AlertCircle aria-hidden="true" />
          <span className="max-w-44 truncate">OCR failed</span>
        </StatusBarText>
        <StatusBarItem
          aria-label="Retry OCR"
          data-testid="status-ocr-retry"
          tooltip={state.error}
          onClick={onRetry ?? onRunCurrentPage}
        >
          Retry
        </StatusBarItem>
      </span>
    )
  }

  if (state.need?.needed && !state.hasOcr && !state.dismissed) {
    const banner = ocrBannerText(state.need)
    return (
      <span
        className="flex min-w-0 items-stretch"
        data-testid="status-ocr"
        data-ocr-state="needed"
        data-ocr-reason={state.need.reason}
      >
        <StatusBarItem
          aria-label={banner}
          data-testid="status-ocr-run"
          tooltip="Run local OCR on this page to make text searchable and selectable."
          onClick={onRunCurrentPage}
        >
          <ScanText aria-hidden="true" />
          <span>{banner}</span>
        </StatusBarItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <StatusBarItem
              aria-label="OCR options"
              data-testid="status-ocr-menu"
              tooltip="OCR options"
              className="px-1"
            >
              <ChevronDown aria-hidden="true" />
            </StatusBarItem>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-48">
            <DropdownMenuItem onSelect={onRunCurrentPage}>OCR this page</DropdownMenuItem>
            <DropdownMenuItem disabled={!canRunAll} onSelect={onRunAllPages}>
              OCR all pages needing OCR
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onDismiss}>Dismiss</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    )
  }

  if (state.hasOcr) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <StatusBarItem
            aria-label="OCR text"
            data-testid="status-ocr"
            data-ocr-state="ready"
            tooltip="Local OCR text is active on this page. Click for options."
          >
            <ScanText aria-hidden="true" />
            <span>OCR</span>
            <ChevronDown aria-hidden="true" />
          </StatusBarItem>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="min-w-48">
          <DropdownMenuItem onSelect={onRunCurrentPage}>Re-run OCR on this page</DropdownMenuItem>
          <DropdownMenuItem disabled={!canRunAll} onSelect={onRunAllPages}>
            OCR all pages needing OCR
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onClearCurrentPage}>Clear OCR text</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  return null
}
