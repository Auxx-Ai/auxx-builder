/**
 * Stops a live session from reloading for ever. A room that does not know a tab's revision answers
 * its join with `live-resync`; the tab reloads the cloud's latest revision and joins again. When
 * that is the revision the room just refused, another reload brings the same answer and drops
 * whatever was edited in between, so live editing stops for the document until the page is opened
 * again.
 *
 * One per page (`resyncGuard`): a reload makes a new history, controller or workspace, so none of
 * those can remember the refusal. Plain TypeScript.
 */

/** What a live controller asks and tells about refused joins (`ResyncGuard.forDocument`). */
export interface LiveResync {
  /** The room refused `revisionId`: whether to reload and join again. */
  shouldReload(revisionId: string): boolean
  /** The room took the join. */
  joined(): void
  /** Live editing stops, keeping the document as shown. `editors`: others edit it live. */
  stuck(editors: boolean): void
}

export class ResyncGuard {
  /** The revision each document's room last refused, by cloud document id. */
  private readonly refused = new Map<string, string>()
  private readonly stopped = new Set<string>()
  /** The stopped documents others edit live, whose ordinary saves the server refuses. */
  private readonly viewOnly = new Set<string>()

  /** The room refused `revisionId`: whether to reload and join again. False: live stops here. */
  shouldReload(documentId: string, revisionId: string): boolean {
    if (this.stopped.has(documentId)) return false
    if (this.refused.get(documentId) === revisionId) {
      this.stopped.add(documentId)
      return false
    }
    this.refused.set(documentId, revisionId)
    return true
  }

  /** The room took the join. */
  joined(documentId: string): void {
    this.refused.delete(documentId)
  }

  /** Whether live editing of the document stopped on this page. */
  isStopped(documentId: string): boolean {
    return this.stopped.has(documentId)
  }

  /** Whether live editing stopped while others were editing the document live. */
  isViewOnly(documentId: string): boolean {
    return this.viewOnly.has(documentId)
  }

  /** The controller's side for one document; `onStuck` stops the controller. */
  forDocument(documentId: string, onStuck: (editors: boolean) => void): LiveResync {
    return {
      shouldReload: (revisionId) => this.shouldReload(documentId, revisionId),
      joined: () => this.joined(documentId),
      stuck: (editors) => {
        if (editors) this.viewOnly.add(documentId)
        onStuck(editors)
      },
    }
  }
}

export const resyncGuard = new ResyncGuard()
