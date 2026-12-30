/**
 * The PDF app's tutorials: Guide dialogs of two to four pages, written by the copy rules of the UI
 * style guide, section 13 (second person, imperative step titles, no em dashes, the app's own
 * glyphs and chords, American English). Every chord and menu path is the one in
 * `src/pdf/app/actions.ts`. Loaded on demand by `register.ts`.
 */
import {
  Calculator,
  Columns3,
  Download,
  Files,
  GitCompareArrows,
  Hash,
  Link as LinkIcon,
  ListChecks,
  MousePointer2,
  PencilRuler,
  RulerDimensionLine,
  Save,
  Scan,
  Shapes,
  Sigma,
  SquareDashed,
  TableProperties,
  Type,
  Undo2,
  Waypoints,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import type { TutorialProps } from '../../shell/getting-started/tutorials'
import {
  GuideColumn,
  GuideColumns,
  GuideConcept,
  GuideConcepts,
  GuideDialog,
  GuideKbd,
  GuideNextTopic,
  GuidePage,
  GuideSection,
  GuideShortcut,
  GuideShortcuts,
  GuideStep,
  GuideSteps,
} from '../../ui/components/guide'

const glyph = 'size-3.5 text-muted-foreground'

interface TutorialPageSpec {
  value: string
  /** The crumb (tab) of the page. */
  label: string
  content: ReactNode
}

/** A paged tutorial: crumbs as tabs under "Tutorials", "Next page" footers, one width. */
function PagedTutorial({
  open,
  onOpenChange,
  title,
  pages,
}: TutorialProps & { title: string; pages: readonly TutorialPageSpec[] }) {
  const [page, setPage] = useState(pages[0]!.value)
  return (
    <GuideDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      heading="Tutorials"
      page={page}
      crumbs={pages.map((spec) => ({
        label: spec.label,
        active: page === spec.value,
        onClick: () => setPage(spec.value),
      }))}
    >
      {pages.map((spec, index) => {
        const next = pages[index + 1]
        return (
          <GuidePage
            key={spec.value}
            value={spec.value}
            size="3xl"
            {...(next
              ? {
                  footer: <GuideNextTopic label={next.label} onClick={() => setPage(next.value)} />,
                }
              : {})}
          >
            {spec.content}
          </GuidePage>
        )
      })}
    </GuideDialog>
  )
}

// ── PDF basics ───────────────────────────────────────────────────────────────

export function PdfBasicsTutorial(props: TutorialProps) {
  return (
    <PagedTutorial
      {...props}
      title="PDF basics"
      pages={[
        {
          value: 'pages',
          label: 'Pages',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Open a drawing set">
                <GuideSteps>
                  <GuideStep n={1} title="Open a PDF">
                    Choose File › Library › Open PDF, or drop a PDF on the window.
                  </GuideStep>
                  <GuideStep n={2} title="Find it again later">
                    Press <GuideKbd k="meta" />
                    <GuideKbd>O</GuideKbd> for the library: every PDF you open is kept there.
                  </GuideStep>
                  <GuideStep n={3} title="Start from blank pages">
                    Type <GuideKbd>ND</GuideKbd> for a new PDF of a standard size.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Move around">
                <GuideConcepts>
                  <GuideConcept
                    glyph={<Files className={glyph} />}
                    term="Sidebar"
                    example="Drag pages in the Pages section to reorder them."
                  >
                    The pages, bookmarks and layers of the PDF, on the left.
                  </GuideConcept>
                  <GuideConcept glyph={<Columns3 className={glyph} />} term="Tiles">
                    Each open PDF is a tab. Pick a layout in the status bar to show several side by
                    side.
                  </GuideConcept>
                </GuideConcepts>
                <GuideShortcuts>
                  <GuideShortcut keys={['←', '→']} label="Previous or next page" />
                  <GuideShortcut keys={['G', 'P']} label="Go to a page by number or label" />
                  <GuideShortcut keys={['0']} label="Fit the page" />
                  <GuideShortcut keys={['P']} label="Pan" />
                </GuideShortcuts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
        {
          value: 'markups',
          label: 'Markups',
          content: (
            <>
              <GuideColumns cols={2}>
                <GuideColumn title="Mark up a page">
                  <GuideSteps>
                    <GuideStep n={1} title="Pick a tool">
                      Click it in the toolbar, or type its key: <GuideKbd>W</GuideKbd> Text box,{' '}
                      <GuideKbd>C</GuideKbd> Cloud, <GuideKbd>R</GuideKbd> Rectangle.
                    </GuideStep>
                    <GuideStep n={2} title="Draw on the page">
                      Click or drag where the markup goes.
                    </GuideStep>
                    <GuideStep n={3} title="Change it">
                      Press <GuideKbd>V</GuideKbd> for Select, click the markup and edit it in the
                      Inspector.
                    </GuideStep>
                  </GuideSteps>
                </GuideColumn>
                <GuideColumn title="Words you will see">
                  <GuideConcepts>
                    <GuideConcept glyph={<MousePointer2 className={glyph} />} term="Select">
                      Click a markup to select it; drag its grips to change its shape.
                    </GuideConcept>
                    <GuideConcept
                      glyph={<ListChecks className={glyph} />}
                      term="Status"
                      example="Accepted, Rejected, Completed."
                    >
                      Where a markup stands in review. Set the choices in Markup › Markup statuses.
                    </GuideConcept>
                    <GuideConcept glyph={<TableProperties className={glyph} />} term="Markups List">
                      Every markup in a table under the pages. Type <GuideKbd>MK</GuideKbd> to open
                      or close it.
                    </GuideConcept>
                  </GuideConcepts>
                </GuideColumn>
              </GuideColumns>
              <GuideSection title="Going further">
                <GuideConcept glyph={<Type className={glyph} />} term="Callouts and notes">
                  <GuideKbd>Q</GuideKbd> draws a callout with a leader; <GuideKbd>TN</GuideKbd>{' '}
                  places a note.
                </GuideConcept>
                <GuideConcept glyph={<Undo2 className={glyph} />} term="Undo">
                  Press <GuideKbd k="meta" />
                  <GuideKbd>Z</GuideKbd> to undo any change, one step at a time.
                </GuideConcept>
              </GuideSection>
            </>
          ),
        },
        {
          value: 'export',
          label: 'Export',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Share the PDF">
                <GuideSteps>
                  <GuideStep n={1} title="Open Export">
                    Choose File › Export › PDF, type <GuideKbd>EF</GuideKbd> or press{' '}
                    <GuideKbd k="meta" />
                    <GuideKbd>E</GuideKbd>.
                  </GuideStep>
                  <GuideStep n={2} title="Choose the pages and markups">
                    Keep the markups as annotations others can edit, or flatten them into the pages.
                  </GuideStep>
                  <GuideStep n={3} title="Send the file">
                    Any PDF reader opens it with your markups.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Words you will see">
                <GuideConcepts>
                  <GuideConcept glyph={<Download className={glyph} />} term="Export">
                    Writes a new PDF file. Your work in the app stays as it is.
                  </GuideConcept>
                  <GuideConcept glyph={<Save className={glyph} />} term="Autosave">
                    Every change is saved as you work; there is nothing to save by hand.
                  </GuideConcept>
                </GuideConcepts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
      ]}
    />
  )
}

// ── Measuring ────────────────────────────────────────────────────────────────

export function PdfMeasuringTutorial(props: TutorialProps) {
  return (
    <PagedTutorial
      {...props}
      title="Measuring"
      pages={[
        {
          value: 'calibrate',
          label: 'Calibrate',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Set the scale of a page">
                <GuideSteps>
                  <GuideStep n={1} title="Start Calibrate">
                    Type <GuideKbd>CA</GuideKbd>, or click the scale in the status bar.
                  </GuideStep>
                  <GuideStep n={2} title="Click a known length">
                    Click both ends of a dimension you can read, such as a 24 ft wall.
                  </GuideStep>
                  <GuideStep n={3} title="Type its real length">
                    Every measurement on the page now reads in real units.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Words you will see">
                <GuideConcepts>
                  <GuideConcept
                    glyph={<PencilRuler className={glyph} />}
                    term="Page scale"
                    example={'1/4" = 1\'-0": one foot is a quarter inch of paper.'}
                  >
                    The scale of one page. A page without one reads Not calibrated.
                  </GuideConcept>
                  <GuideConcept glyph={<SquareDashed className={glyph} />} term="Scale region">
                    A part of a page with its own scale, such as a detail. Type{' '}
                    <GuideKbd>SR</GuideKbd> to draw one.
                  </GuideConcept>
                </GuideConcepts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
        {
          value: 'measure',
          label: 'Measure',
          content: (
            <>
              <GuideColumns cols={2}>
                <GuideColumn title="Measure along a path">
                  <GuideSteps>
                    <GuideStep n={1} title="Start Linear">
                      Type <GuideKbd>LI</GuideKbd> or click Linear in the toolbar.
                    </GuideStep>
                    <GuideStep n={2} title="Click the points">
                      Each click adds a point; <GuideKbd>Backspace</GuideKbd> removes the last one.
                    </GuideStep>
                    <GuideStep n={3} title="Finish">
                      Press <GuideKbd k="enter" /> or double-click.
                    </GuideStep>
                  </GuideSteps>
                </GuideColumn>
                <GuideColumn title="The measure tools">
                  <GuideConcepts>
                    <GuideConcept glyph={<Waypoints className={glyph} />} term="Linear">
                      A length along a path: walls, footings, curbs. <GuideKbd>LI</GuideKbd>
                    </GuideConcept>
                    <GuideConcept glyph={<Shapes className={glyph} />} term="Area">
                      The area inside an outline, with cutouts. <GuideKbd>DA</GuideKbd>
                    </GuideConcept>
                    <GuideConcept glyph={<Scan className={glyph} />} term="Perimeter">
                      The length around an outline. <GuideKbd>DE</GuideKbd>
                    </GuideConcept>
                    <GuideConcept glyph={<Hash className={glyph} />} term="Count">
                      One click per item: doors, piers, fixtures. <GuideKbd>DC</GuideKbd>
                    </GuideConcept>
                  </GuideConcepts>
                </GuideColumn>
              </GuideColumns>
              <GuideSection title="Going further">
                <GuideConcept glyph={<RulerDimensionLine className={glyph} />} term="Dimension">
                  <GuideKbd>DI</GuideKbd> dimensions a length, angle, radius, diameter or arc
                  length, with the kind you used last.
                </GuideConcept>
                <GuideConcept term="Edit sketch">
                  Select an area, perimeter or Linear and type <GuideKbd>ED</GuideKbd> to move its
                  points.
                </GuideConcept>
              </GuideSection>
            </>
          ),
        },
      ]}
    />
  )
}

// ── Takeoff ──────────────────────────────────────────────────────────────────

export function PdfTakeoffTutorial(props: TutorialProps) {
  return (
    <PagedTutorial
      {...props}
      title="Takeoff"
      pages={[
        {
          value: 'conditions',
          label: 'Conditions',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Take off with a condition">
                <GuideSteps>
                  <GuideStep n={1} title="Create a condition">
                    Choose Takeoff › New condition, name it and pick its kind and color.
                  </GuideStep>
                  <GuideStep n={2} title="Make it active">
                    Type <GuideKbd>TK</GuideKbd> for the Takeoff section, then click the condition.
                  </GuideStep>
                  <GuideStep n={3} title="Draw its objects">
                    The tool stays on for the next object. Press <GuideKbd k="esc" /> when you are
                    done.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Words you will see">
                <GuideConcepts>
                  <GuideConcept
                    glyph={<Calculator className={glyph} />}
                    term="Condition"
                    example={'4" slab on grade: an area with a depth, so it gives cubic yards.'}
                  >
                    A named item you take off, with its kind, style and quantities.
                  </GuideConcept>
                  <GuideConcept glyph={<Sigma className={glyph} />} term="Quantities">
                    Each condition totals its objects live, on this page or all pages.
                  </GuideConcept>
                </GuideConcepts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
        {
          value: 'summary',
          label: 'Summary and zones',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Review the totals">
                <GuideSteps>
                  <GuideStep n={1} title="Open the Summary">
                    Type <GuideKbd>TS</GuideKbd>: every condition with its totals, under the pages.
                  </GuideStep>
                  <GuideStep n={2} title="Break it down">
                    Group the totals by page, zone or category.
                  </GuideStep>
                  <GuideStep n={3} title="Check an object">
                    Click a row to select its objects and zoom to them.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Words you will see">
                <GuideConcepts>
                  <GuideConcept
                    glyph={<SquareDashed className={glyph} />}
                    term="Zone"
                    example="Phase 1 and Phase 2 split one slab's area in two."
                  >
                    A region that splits the quantities inside it. Type <GuideKbd>ZN</GuideKbd> to
                    draw one.
                  </GuideConcept>
                  <GuideConcept glyph={<ListChecks className={glyph} />} term="Categories">
                    Values you give objects by hand or by condition, such as a cost code. Takeoff ›
                    Categories.
                  </GuideConcept>
                </GuideConcepts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
      ]}
    />
  )
}

// ── Sets and links ───────────────────────────────────────────────────────────

export function PdfSetsAndLinksTutorial(props: TutorialProps) {
  return (
    <PagedTutorial
      {...props}
      title="Projects and links"
      pages={[
        {
          value: 'sets',
          label: 'Projects',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Keep a project together">
                <GuideSteps>
                  <GuideStep n={1} title="Create a project">
                    Choose Project › Projects…, click New project and name it, then Add open PDFs.
                  </GuideStep>
                  <GuideStep n={2} title="Add more PDFs">
                    In the Projects dialog, choose Add › PDFs from library…, or Add to project… for
                    this PDF.
                  </GuideStep>
                  <GuideStep n={3} title="Page through the sheets">
                    Press <GuideKbd k="alt" />
                    <GuideKbd>Page Down</GuideKbd> for the next sheet of the project.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Words you will see">
                <GuideConcepts>
                  <GuideConcept glyph={<Files className={glyph} />} term="Project">
                    The PDFs of one project{PDF_ONLY ? '' : ', with designs and estimates'}, listed
                    in the sidebar.
                  </GuideConcept>
                  <GuideConcept
                    glyph={<Type className={glyph} />}
                    term="Page label"
                    example="A-101 instead of page 1."
                  >
                    The sheet number of a page. Document › Page labels from region reads them from
                    the title block.
                  </GuideConcept>
                </GuideConcepts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
        {
          value: 'links',
          label: 'Links and Compare',
          content: (
            <GuideColumns cols={2}>
              <GuideColumn title="Link the sheets">
                <GuideSteps>
                  <GuideStep n={1} title="Run Batch Link">
                    Type <GuideKbd>BL</GuideKbd> to link every sheet number and callout to its page.
                  </GuideStep>
                  <GuideStep n={2} title="Review the links">
                    Keep or skip each proposal before the links are made.
                  </GuideStep>
                  <GuideStep n={3} title="Follow a link">
                    Click it, then Go to beside it (or <GuideKbd k="meta" />
                    -click it); <GuideKbd k="alt" />
                    <GuideKbd>←</GuideKbd> goes back.
                  </GuideStep>
                </GuideSteps>
              </GuideColumn>
              <GuideColumn title="Words you will see">
                <GuideConcepts>
                  <GuideConcept glyph={<LinkIcon className={glyph} />} term="Hyperlink">
                    A link you draw to a page, another PDF or a web address. <GuideKbd>HL</GuideKbd>
                  </GuideConcept>
                  <GuideConcept glyph={<GitCompareArrows className={glyph} />} term="Compare">
                    Clouds the changes between an older and a newer page. <GuideKbd>CD</GuideKbd>
                  </GuideConcept>
                </GuideConcepts>
              </GuideColumn>
            </GuideColumns>
          ),
        },
      ]}
    />
  )
}
