/**
 * A takeoff for the checklist and allowance tests: a 1:1 metric calibration (real values equal page
 * millimetres), a Slab edge condition (Linear), a Metal stair condition (Count) and a 12" Mild deck
 * condition (Area), and two category sets as zone sets: "Edge type" (Objects and edges: zones
 * Glazing system on x 0–50, Interior on x 50–100) and "Level" (Level 2 on y 0–100, Below grade on y
 * 100–200). Two decks have their edges tagged with Edge type (the Concrete starter's CON-6 reads
 * them): one on Level 2 with a 30 mm Glazing system edge, one below grade with a 20 mm one, every
 * other edge Interior; as the default Slab edge runs. The deck is 12" deep and filed in the folder
 * "Suspended decks" (`deck-folder`), the group CON-6 reads (RY3), unless `unfiled`.
 */
import { runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'

export const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

export const MM_PER_FT = 304.8

/** The takeoff; `edges` are Linear runs as [x0, y, x1]. */
export function checklistTakeoff(
  options: {
    edges?: [number, number, number][]
    stairs?: number
    levels?: boolean
    /** A deck with no edge tags, `deck-untagged`, as [x, y, w, h]. */
    untaggedDeck?: [number, number, number, number]
    /** The deck condition at the top level, in no folder (no group reads it). */
    unfiled?: boolean
  } = {},
): { document: PdfDocument; slabEdge: string; stair: string; deck: string } {
  const history = markupHistory()
  let slabEdge = ''
  let stair = ''
  let deck = ''
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-polylength', name: 'Slab edge', folderId: null, values: {} },
      { onAdded: (added) => (slabEdge = added) },
    ),
  )
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-count', name: 'Metal stair', folderId: null, values: {} },
      { onAdded: (added) => (stair = added) },
    ),
  )
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: '12" Mild deck', folderId: null, values: {} },
      { onAdded: (added) => (deck = added) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  const deckType = document.records.measurementTypes.find((type) => type.id === deck)!
  deckType.quantities = { ...deckType.quantities, depthMm: 12 * 25.4 }
  if (!options.unfiled) {
    document.records.takeoffFolders.push({
      id: 'deck-folder',
      name: 'Suspended decks',
      parentId: null,
      order: 0,
    })
    deckType.folderId = 'deck-folder'
  }
  let n = 0
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      () => `cal-${++n}`,
    ),
  )
  // Choice fields: Edge type on objects and edges, Level on objects.
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      appliesTo: 'both',
      // Edge tags are a choice field in tags mode.
      several: 'tags',
      choices: [
        { id: 'glazing', name: 'Glazing system' },
        { id: 'interior', name: 'Interior' },
      ],
    },
    ...(options.levels === false
      ? []
      : [
          {
            id: 'level',
            name: 'Level',
            kind: 'choice' as const,
            order: 1,
            choices: [
              { id: 'l2', name: 'Level 2' },
              { id: 'below', name: 'Below grade' },
            ],
          },
        ]),
  ]
  /** A zone giving choice `name` of field `fieldId` (F12). */
  const zone = (id: string, fieldId: string, name: string, outline: ReturnType<typeof square>) => ({
    ...testZone({ id, setId: fieldId, name, outline }),
    zoneFields: { [fieldId]: name },
  })
  const zones: PdfMarkup[] = [
    zone('z-glazing', 'edge', 'Glazing system', square(0, 0, 50, 200)),
    zone('z-interior', 'edge', 'Interior', square(50, 0, 50, 200)),
  ]
  if (options.levels !== false)
    zones.push(
      zone('z-l2', 'level', 'Level 2', square(0, 0, 200, 100)),
      zone('z-below', 'level', 'Below grade', square(0, 100, 200, 100)),
    )
  const edges = options.edges ?? [
    [10, 20, 40], // 30 mm glazing, level 2
    [60, 20, 90], // 30 mm interior, level 2
    [10, 150, 30], // 20 mm glazing, below grade
  ]
  const markups: PdfMarkup[] = edges.map(
    ([x0, y, x1], index) =>
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          typeId: slabEdge,
          geometry: {
            points: [
              { x: x0, y },
              { x: x1, y },
            ],
          },
          author: 'Ann',
          at: T0,
        },
        () => `edge-${index + 1}`,
      ) as PdfMarkup,
  )
  if (options.stairs)
    markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-count',
          pageId: 'page-1',
          typeId: stair,
          geometry: {
            points: Array.from({ length: options.stairs }, (_, index) => ({
              x: 10 + index * 5,
              y: 50,
            })),
          },
          author: 'Ann',
          at: T0,
        },
        () => 'stairs-1',
      ) as PdfMarkup,
    )
  // Decks with tagged edges: the first edge (top, left to right) glazing, the others interior.
  const deckOutline = (x: number, y: number, w: number, h: number) =>
    square(x, y, w, h).map((point, index) => ({
      ...point,
      fields: { edge: [index === 0 ? 'Glazing system' : 'Interior'] },
    }))
  const decks: [number, number, number, number][] = [
    [10, 20, 30, 40], // level 2
    [10, 150, 20, 20], // below grade
  ]
  const addDeck = (loop: ReturnType<typeof square>, id: string) =>
    markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-area',
          pageId: 'page-1',
          typeId: deck,
          geometry: { loops: [loop] },
          author: 'Ann',
          at: T0,
        },
        () => id,
      ) as PdfMarkup,
    )
  decks.forEach(([x, y, w, h], index) => addDeck(deckOutline(x, y, w, h), `deck-${index + 1}`))
  if (options.untaggedDeck) addDeck(square(...options.untaggedDeck), 'deck-untagged')
  document.records.markups.push(...zones, ...markups)
  return { document, slabEdge, stair, deck }
}
