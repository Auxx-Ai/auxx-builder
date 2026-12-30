import {
  BookOpen,
  Calculator,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  FlaskConical,
  FolderOpen,
  type LucideIcon,
  PencilRuler,
  ScanSearch,
  SlidersHorizontal,
  Warehouse,
} from 'lucide-react'
import { PlanesIcon } from '../../../ui/icons/planes-icon'
import type { SwitchDocumentKind } from '../app-switcher'
import type { ProjectStart } from '../home/project-types'

/** What a way to start does; the first visit carries it out. */
export type StartAction =
  | { do: 'new' }
  | { do: 'sample' }
  | { do: 'file'; kind: FirstVisitFile }
  | { do: 'estimator'; start: EstimatorStart }
  /** Saved work: only for someone who may have some (`homeStarts`). */
  | { do: 'library' }
  /** One of the tricks to try on this screen. */
  | { do: 'try'; trick: 'lights' | 'slab' }
/** The files a way to start asks for. */
export type FirstVisitFile = 'pdf' | 'revit' | 'dwg'
/** The Estimator's further ways to start. */
export type EstimatorStart = 'import' | 'cost-book'

export interface Start<Action = StartAction> {
  title: string
  detail: string
  icon: LucideIcon | typeof PlanesIcon
  action: Action
}

/**
 * An app's page after its door: the ways to start of the app's own start screen, less those that
 * need saved work (a conceptual estimate needs a cost book with a template), beside its recordings.
 */
export interface AppPage {
  headline: readonly [string, string]
  text: string
  starts: readonly Start[]
  /** The help center's recordings (`public/help/videos/`), by id; `data.test.ts` checks them. */
  films: readonly { label: string; id: string }[]
}

export const APP_PAGES: Readonly<Record<SwitchDocumentKind, AppPage>> = {
  design: {
    headline: ['Model the building.', 'Get the drawings.'],
    text: 'Walls, floors, roofs, stairs, steel and rebar, in plan and 3D.',
    starts: [
      {
        title: 'New design',
        detail: 'Start from a blank building model',
        icon: FilePlus2,
        action: { do: 'new' },
      },
      {
        title: 'Open a Revit file',
        detail: 'A project or family, no Revit needed',
        icon: PlanesIcon,
        action: { do: 'file', kind: 'revit' },
      },
      {
        title: 'Open an AutoCAD drawing',
        detail: 'Trace a .dwg in plan, with its layers',
        icon: PencilRuler,
        action: { do: 'file', kind: 'dwg' },
      },
      {
        title: 'Open the sample',
        detail: 'A two-car garage with lifts and a sheet',
        icon: Warehouse,
        action: { do: 'sample' },
      },
    ],
    films: [
      { label: 'Steel', id: 'steel-frame' },
      { label: 'Roofs', id: 'gable-roof' },
      { label: 'Stairs', id: 'stairs' },
      { label: 'Rebar', id: 'rebar-detailing' },
      { label: 'Sheets', id: 'sheets-and-sets' },
    ],
  },
  pdf: {
    headline: ['Mark up the plans.', 'Count everything.'],
    text: 'Measure, comment, compare and count on a drawing set.',
    starts: [
      {
        title: 'Open a PDF',
        detail: 'A drawing set from your computer',
        icon: FileUp,
        action: { do: 'file', kind: 'pdf' },
      },
      {
        title: 'Try it: count the lights',
        detail: 'Box one light on a demo plan and find all 28',
        icon: ScanSearch,
        action: { do: 'try', trick: 'lights' },
      },
      {
        title: 'New PDF',
        detail: 'Start from blank pages of a standard size',
        icon: FilePlus2,
        action: { do: 'new' },
      },
      {
        title: 'Open the sample',
        detail: 'A short plan set of a garage',
        icon: Warehouse,
        action: { do: 'sample' },
      },
    ],
    films: [
      { label: 'Count', id: 'pdf-count-lights' },
      { label: 'Measure', id: 'pdf-measure-walls' },
      { label: 'Rooms', id: 'pdf-detect-rooms' },
      { label: 'Compare', id: 'pdf-compare-revisions' },
    ],
  },
  estimate: {
    headline: ['Price the job.', 'Send the proposal.'],
    text: 'Quantities, your own rates, markups and a proposal.',
    starts: [
      {
        title: 'New estimate',
        detail: 'Empty, or priced from cost books',
        icon: Calculator,
        action: { do: 'new' },
      },
      {
        title: 'Import a spreadsheet',
        detail: 'Excel, CSV or a WinEst .est',
        icon: FileSpreadsheet,
        action: { do: 'estimator', start: 'import' },
      },
      {
        title: 'New cost book',
        detail: 'Your own rates: empty, from a starter or a file',
        icon: BookOpen,
        action: { do: 'estimator', start: 'cost-book' },
      },
      {
        title: 'Try it: change the slab',
        detail: 'See the price follow',
        icon: SlidersHorizontal,
        action: { do: 'try', trick: 'slab' },
      },
      {
        title: 'Open the sample',
        detail: 'A small concrete estimate',
        icon: FlaskConical,
        action: { do: 'sample' },
      },
    ],
    films: [
      { label: 'Lines', id: 'est-grid-basics' },
      { label: 'Assemblies', id: 'est-assemblies' },
      { label: 'Cost book', id: 'est-cost-book' },
      { label: 'Proposal', id: 'est-proposal' },
    ],
  },
}

/** The page of someone with a whole job (H25), and the headline of its bar on the choice. */
export const PROJECT_PAGE: Omit<AppPage, 'starts' | 'films'> & {
  starts: readonly Start<ProjectStart>[]
} = {
  headline: ['One job.', 'All in one place.'],
  text: 'Its drawings, its model and its price, in one project that all three apps share.',
  starts: [
    {
      title: 'Start with the drawings',
      detail: 'Drop the PDFs you were sent',
      icon: FileUp,
      action: 'drawings',
    },
    {
      title: 'Start with a Revit model',
      detail: 'It comes in as a design',
      icon: PlanesIcon,
      action: 'revit',
    },
    {
      title: 'Empty project',
      detail: 'Name it now, add the rest later',
      icon: FilePlus2,
      action: 'empty',
    },
    {
      title: 'Open the sample project',
      detail: 'A small job, from its drawings to its price',
      icon: Warehouse,
      action: 'sample',
    },
  ],
}

const FROM_LIBRARY: Start = {
  title: 'Open from library',
  detail: 'Pick up something you saved',
  icon: FolderOpen,
  action: { do: 'library' },
}

/** The ways to start of an app's page on Home (H23): saved work second, and no tricks to try. */
export function homeStarts(app: SwitchDocumentKind): readonly Start[] {
  const [first, ...rest] = APP_PAGES[app].starts.filter((start) => start.action.do !== 'try')
  return [first!, FROM_LIBRARY, ...rest]
}
