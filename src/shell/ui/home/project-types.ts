/**
 * What the home screen shows and does with projects. The home route reads the library and gives
 * these; the screens only show them.
 */
import type { SwitchDocumentKind } from '../app-switcher'
import type { HomeProject } from './home-projects'
import type { HomeWork } from './work'

/** One door of a project: its sheets and PDFs, its models, or its estimates. */
export interface ProjectPart {
  /** Said beside the door's title: `214 from 3 PDFs`, `2`; absent: nothing in it yet. */
  count?: string
  /** Its documents, newest first. */
  documents: readonly HomeWork[]
}
export type ProjectParts = Readonly<Record<SwitchDocumentKind, ProjectPart>>

/** A recent project in Home's switch (H26). */
export interface ShownProject extends HomeProject {
  /** Absent until the project was read. */
  parts?: ProjectParts
  /** The door itself: the project's sheets, or its overview. */
  openPart(app: SwitchDocumentKind): void
  /** Add PDFs, New design or New estimate, in this project. */
  add(app: SwitchDocumentKind): void
}

/** Single files that look like one job (H27): the project they could be. */
export interface OfferedProject {
  id: string
  name: string
  parts: ProjectParts
  /** Makes the project with these files and opens it; the refusal, or null. */
  make(): Promise<string | null>
  /** Not now: this offer does not come back. */
  dismiss(): void
}

/** The ways to start a project on its page of the first visit (H25). */
export type ProjectStart = 'drawings' | 'revit' | 'empty' | 'sample'
