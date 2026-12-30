/**
 * The question before an AI agent may control the app: asked once per client per app session, by
 * the desktop endpoint (`src/app/agent-endpoint.tsx`) and for remote clients relayed through a
 * cloud document's room (`src/cloud/ui/document-room.tsx`).
 */
import type { ReactNode } from 'react'
import { APP_NAME } from '../config/app-edition'
import { Button } from './components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/dialog'
import { Kbd, KbdSubmit } from './components/kbd'

export function AgentConsentDialog({
  clientName,
  description,
  onAnswer,
}: {
  /** The asking client, or null when nothing is asked (the dialog is closed). */
  clientName: string | null
  /** What the client could do; the desktop endpoint's text by default. */
  description?: ReactNode
  onAnswer: (allowed: boolean) => void
}) {
  return (
    <Dialog open={clientName !== null} onOpenChange={(open) => !open && onAnswer(false)}>
      <DialogContent size="sm" position="tc" data-testid="agent-consent-dialog" showClose={false}>
        <DialogHeader>
          <DialogTitle>
            Allow {clientName} to control {APP_NAME}?
          </DialogTitle>
          <DialogDescription>
            {description ??
              `${clientName} wants to control ${APP_NAME}. It can read and edit the open document; each edit is one undo step named Agent. Allow for this session?`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0 pt-2 sm:pt-0">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onAnswer(false)}
            data-testid="agent-consent-deny"
          >
            Don't allow <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            size="sm"
            variant="default"
            onClick={() => onAnswer(true)}
            data-testid="agent-consent-allow"
          >
            Allow <KbdSubmit variant="default" size="sm" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
