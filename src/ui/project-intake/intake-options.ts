/**
 * The intake dialog's choices: per drop, each PDF read as drawings or a spec book (the default from
 * detection, `ProjectIntakeRunner.detect`, else the file's name), one issue name for the whole drop
 * ("Bulletin 3"; prefilled, issue order IO4) and where the issue goes in the project's history
 * ("Issue after", D9, IO1). Pure.
 */
import { defaultIssuePlace, type IssuePlace } from '../../persistence/issue-place'
import type { ProjectDocument } from '../../persistence/project-document'
import { defaultIssueName } from '../../persistence/project-register'

export type IntakeKind = 'drawings' | 'specs'

/** One PDF of a drop as the dialog shows it. */
export interface IntakeFileChoice {
  name: string
  kind: IntakeKind
  /** What detection said; null while it reads or when it could not. */
  detected: IntakeKind | null
  /** The person changed the kind: detection no longer overrides it. */
  chosen: boolean
}

export interface IntakeChoices {
  files: IntakeFileChoice[]
  /** The issue the drop came with; blank: the project's next "Issue N" (IO4). */
  issueName: string
  /**
   * "Issue after" (IO1): where a new issue goes; null: after the latest, as before issue order
   * (the project has no issues, or it was not read).
   */
  place: IssuePlace | null
}

/** What a spec book's name tends to say. */
const SPEC_NAME = /\b(spec(?:ification)?s?|project\s*manual|div(?:ision)?\s*\d{2})\b/i

/** A kind from the file name alone: specs for "100% CD Specification Combined.pdf", else null. */
export const kindFromName = (name: string): IntakeKind | null =>
  SPEC_NAME.test(name.replace(/[_.-]+/g, ' ')) ? 'specs' : null

/** The kind a file starts with: detection's, else its name's, else drawings. */
export const defaultIntakeKind = (name: string, detected: IntakeKind | null): IntakeKind =>
  detected ?? kindFromName(name) ?? 'drawings'

/** "Bulletin 3", "Addendum 02", "ASI 4", "RFI 12", "CCD 1", "Revision 2" in a file name. */
const ISSUE_NAME =
  /\b(bulletin|addendum|addenda|asi|ccd|pcd|sketch|revision|rev|delta|reissue)[\s_#-]*(\d{1,3}[a-z]?)\b/i

const ISSUE_LABELS: Readonly<Record<string, string>> = {
  bulletin: 'Bulletin',
  addendum: 'Addendum',
  addenda: 'Addendum',
  asi: 'ASI',
  ccd: 'CCD',
  pcd: 'PCD',
  sketch: 'Sketch',
  revision: 'Revision',
  rev: 'Revision',
  delta: 'Delta',
  reissue: 'Reissue',
}

/**
 * The issue name the drop's files suggest, when they all name the same one ("Bulletin 3 - M.pdf",
 * "Bulletin 3 - E.pdf" → "Bulletin 3"); blank otherwise.
 */
export function suggestedIssueName(names: readonly string[]): string {
  let found: string | null = null
  for (const name of names) {
    const match = ISSUE_NAME.exec(name.replace(/[_]+/g, ' '))
    if (!match) return ''
    const label = `${ISSUE_LABELS[match[1].toLowerCase()] ?? match[1]} ${match[2].replace(/^0+(?=\d)/, '')}`
    if (found !== null && found !== label) return ''
    found = label
  }
  return found ?? ''
}

/**
 * The dialog's first choices for a drop of `names` into `project` (absent: not read): the issue the
 * files name, else the project's next "Issue N" (IO4); after the latest issue (IO1).
 */
export function intakeDefaults(
  names: readonly string[],
  project?: Pick<ProjectDocument, 'issues'>,
): IntakeChoices {
  return {
    files: names.map((name) => ({
      name,
      kind: defaultIntakeKind(name, null),
      detected: null,
      chosen: false,
    })),
    issueName: suggestedIssueName(names) || (project ? defaultIssueName(project) : ''),
    place: project ? defaultIssuePlace(project) : null,
  }
}

/** File `index` detected as `detected`: its kind follows unless the person chose one. */
export function withDetected(
  choices: IntakeChoices,
  index: number,
  detected: IntakeKind,
): IntakeChoices {
  return {
    ...choices,
    files: choices.files.map((file, i) =>
      i === index ? { ...file, detected, kind: file.chosen ? file.kind : detected } : file,
    ),
  }
}

/** File `index` set to `kind` by the person. */
export function withKind(choices: IntakeChoices, index: number, kind: IntakeKind): IntakeChoices {
  return {
    ...choices,
    files: choices.files.map((file, i) => (i === index ? { ...file, kind, chosen: true } : file)),
  }
}

/**
 * What each file's intake is asked: its kind when the person chose it, detection read it or the
 * name says it (else intake classifies the pages itself), and always the drop's issue (D9): its
 * name (blank: "Issue N" at the register, IO4) and its place when the dialog chose one.
 */
export function intakeRequestsOf(
  choices: IntakeChoices,
): { kind?: IntakeKind; issue: { name: string; place?: IssuePlace } }[] {
  const issue = {
    name: choices.issueName.trim(),
    ...(choices.place ? { place: choices.place } : {}),
  }
  return choices.files.map((file) => ({
    ...(file.chosen || file.detected || kindFromName(file.name) ? { kind: file.kind } : {}),
    issue,
  }))
}
