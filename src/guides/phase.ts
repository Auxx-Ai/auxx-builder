/**
 * The drawing phase: how complete the drawings of a takeoff are. Saved on a Set (set schema 7), on
 * a Set member that differs from its Set (an addendum in a 100% CD set) and on a PDF outside a Set
 * (`pdfSchemaVersion` 29). Absent means unset: every guide entry applies and the guide's index says
 * the phase is unknown, so the agent asks or reads the title block.
 */
import { z } from 'zod'

/** The phases in their order on a project. */
export const DRAWING_PHASES = ['SD', 'DD', 'CD50', 'CD80', 'CD100', 'IFC', 'Addendum'] as const
export type DrawingPhase = (typeof DRAWING_PHASES)[number]

export const drawingPhaseSchema = z.enum(DRAWING_PHASES)

/** The label of each phase in menus and the agent's answers. */
export const DRAWING_PHASE_LABELS: Readonly<Record<DrawingPhase, string>> = Object.freeze({
  SD: 'Schematic design',
  DD: 'Design development',
  CD50: '50% CD',
  CD80: '80% CD',
  CD100: '100% CD',
  IFC: 'Issued for construction',
  Addendum: 'Addendum',
})

export const isDrawingPhase = (value: unknown): value is DrawingPhase =>
  (DRAWING_PHASES as readonly unknown[]).includes(value)

/**
 * The phase that applies to a document: its own when it has one (a Set member's override, a PDF
 * outside a Set), else the Set's; undefined when neither is set.
 */
export const effectivePhase = (
  own: DrawingPhase | undefined,
  inherited?: DrawingPhase,
): DrawingPhase | undefined => own ?? inherited

/**
 * The phase an issue's text names (RY14): a title block's issue line ("ISSUE 1 10/20/26 100% DD")
 * or a register issue's name ("100SD", "50% CD", "IFC"), or null when it names none. A CD's
 * percent picks CD50 (up to 65 %), CD80 (up to 90 %) or CD100; CD without one is CD100. "NOT FOR
 * CONSTRUCTION" names nothing.
 */
export function phaseOfIssueText(text: string | null | undefined): DrawingPhase | null {
  const upper = (text ?? '').toUpperCase().replace(/\bNOT\s+FOR\s+CONSTRUCTION\b/g, ' ')
  if (/\bADDEND(?:UM|A)\b/.test(upper)) return 'Addendum'
  if (/\bIFC\b|\bISSUED?\s+FOR\s+CONSTRUCTION\b/.test(upper)) return 'IFC'
  const percent = /(?:^|[^\d])(\d{2,3})\s?%?\s*(SD|DD|CDS?)\b/.exec(upper)
  if (percent) {
    const kind = percent[2].slice(0, 2)
    if (kind !== 'CD') return kind as 'SD' | 'DD'
    const share = Number(percent[1])
    return share <= 65 ? 'CD50' : share <= 90 ? 'CD80' : 'CD100'
  }
  if (/\bSCHEMATIC\s+DESIGN\b|\bSD\b/.test(upper)) return 'SD'
  if (/\bDESIGN\s+DEVELOPMENT\b|\bDD\b/.test(upper)) return 'DD'
  if (/\bCONSTRUCTION\s+DOCUMENTS?\b|\bCDS?\b/.test(upper)) return 'CD100'
  return null
}
