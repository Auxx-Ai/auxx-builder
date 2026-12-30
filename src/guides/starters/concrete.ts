/**
 * The Concrete starter guide: the order of a cast-in-place concrete takeoff, how each element is
 * measured, what the drawings at an early phase leave out, and the checks before quantities are
 * reported. Imperial, as every starter is. A company guide made from it changes what differs for
 * the company.
 *
 * Condition names are the Concrete starter template's (`src/pdf/template/starters.ts`). Allowance
 * formulas read slabs by group, not by name: `group("Suspended decks")` and `group("Slabs on
 * grade")` are the conditions filed in those folders (the template's, or the ones Accept slab
 * regions makes), whatever the project names them; the guide tells the agent to file its conditions
 * there.
 *
 * Ids are stable (`CON-n`); a removed entry's id is never reused. Raise `version` with every
 * change to the entries.
 */
import type { GuideEntry } from '../model'
import type { StarterGuide } from './types'

const paragraphs = (...lines: string[]) => lines.join('\n\n')

/**
 * The suspended decks of the Concrete starter template: the slab Areas whose edges CON-4 tags and
 * CON-6 reads. Slabs on grade carry no window-system embeds.
 */
const DECKS = ['8" PT Deck', '10" PT Deck', '12" Mild deck']
const SLABS_ON_GRADE = ['4" SOG', '6" SOG']

const entries: GuideEntry[] = [
  {
    id: 'CON-1',
    kind: 'procedure',
    title: 'Concrete takeoff order',
    summary:
      'General notes → foundations → foundation walls → SOG → suspended decks → soffit steps and depressions → beams → columns → walls → miscellaneous → checklist.',
    body: paragraphs(
      'Take off in this order, level by level from the lowest, so that each element is measured once and nothing is left between two sheets.',
      '1. **General notes and typical details** (S-0 sheets): concrete strengths, PT or mild decks, slab thicknesses, typical slab edge, thickened slab and depression details. Note anything that changes a measurement rule as a project note.',
      '2. **Foundations** from the foundation plan and footing schedule: continuous footings, spread footings, mats, pile caps, grade beams (CON-16).',
      '3. **Foundation and retaining walls** (CON-20).',
      '4. **Slabs on grade** with thickened edges, turndowns, pits and trenches (CON-17, CON-22).',
      '5. **Suspended decks**, one Area per thickness and level (CON-18), and the slab edges tagged on them (CON-4).',
      '6. **Soffit steps, drop panels and depressions** (CON-3, CON-2).',
      '7. **Beams** below the decks (CON-21).',
      '8. **Columns** per level (CON-19).',
      '9. **Walls**: shear walls and core walls per level (CON-20).',
      '10. **Miscellaneous**: curbs, housekeeping pads, stair fill, pour strips, embeds (CON-8, CON-9, CON-24, CON-14).',
      '11. **Checklist**: resolve every checklist item and assumption before reporting quantities.',
      'Report neat quantities (CON-15). Waste is the condition’s, not the markup’s.',
    ),
    links: {
      entries: [
        'CON-2',
        'CON-3',
        'CON-4',
        'CON-8',
        'CON-9',
        'CON-14',
        'CON-15',
        'CON-16',
        'CON-17',
        'CON-18',
        'CON-19',
        'CON-20',
        'CON-21',
        'CON-22',
        'CON-24',
      ],
    },
  },
  {
    id: 'CON-2',
    kind: 'measurement-rule',
    title: 'Depression forms',
    summary:
      'Depression forms: perimeter × step depth in SFCA, the perimeter in LF; the depressed slab stays in the slab area; grouped by depth.',
    body: paragraphs(
      'A depression lowers the top of slab (tile, pavers, showers, roofing at a terrace, a recessed mat).',
      '- **Form:** the depression’s perimeter (LF) times the step depth = SFCA of edge form. Report both.',
      '- **Slab:** the depressed area stays in the slab’s area at the slab’s thickness. Do not deduct it. Where the detail thickens the slab under the depression so the soffit stays flat, add the extra concrete: depressed area × step depth.',
      '- **Depths up to 1″** are screeded or troweled, not formed: report the area and leave the form out.',
      '- **Group** by depth: up to 2″, 2″ to 6″, over 6″. Deeper depressions need a hung form and cost more per SFCA.',
    ),
    appliesWhen: { elements: ['depression', 'depression form', 'slab depression'] },
  },
  {
    id: 'CON-3',
    kind: 'measurement-rule',
    title: 'Soffit steps',
    summary:
      'Soffit steps: step length (LF) × step height = SFCA of vertical form; the thicker zone’s extra depth as extra concrete; the deck area not deducted.',
    body: paragraphs(
      'A soffit step is where the underside of a deck changes elevation: drop panels, thickened slab bands, a thicker deck meeting a thinner one (CON-12).',
      '- **Form:** the step’s length (LF) times its height = SFCA of vertical soffit form.',
      '- **Concrete:** draw the thicker zone as its own Area over the deck and take only the extra depth: zone area × (thicker − thinner thickness). The deck Area runs through and is not deducted.',
      '- **Soffit area:** the deck’s soffit form is the deck area; the zone adds only its step form.',
      '- Drop panels at columns are counted EA as well, by size.',
    ),
    appliesWhen: { elements: ['soffit step', 'slab step', 'drop', 'drop panel'] },
    links: { entries: ['CON-12', 'CON-13'] },
  },
  {
    id: 'CON-4',
    kind: 'measurement-rule',
    title: 'Slab edges, tagged on the slab’s own edges',
    summary:
      'Tag the edges of each slab or deck Area with an Edge type (a tags field on edges); the edge lengths per tag are the edge quantities, with no second takeoff of the edges.',
    body: paragraphs(
      'Tag each slab or deck Area’s edges with Edge type (Glazing system, Exterior other, Interior, Stair or opening, Elevator shaft) while drawing, with the Tag edges tool `TE`, or as an agent with `set_takeoff_field` on the edges; opening edges too.',
      '- **Edge form:** LF per Edge type times the slab thickness (plus the depression depth where the edge is depressed) = SFCA.',
      '- Edges cast against walls or beams are not formed: leave them untagged.',
      'Or: Linears on a Slab edge condition, one per run, tagged the same way.',
    ),
    appliesWhen: {
      elements: ['slab edge', 'edge form', 'edge tag'],
      conditions: [...DECKS, 'Slab edge'],
    },
  },
  {
    id: 'CON-5',
    kind: 'procedure',
    title: 'Setting Edge type, Level and stairs for the allowances',
    summary:
      'Edge type tags on slab edges from the architectural plans and elevations when the project has them, else from the structural drawings; below grade from Level; stairs from the stair openings and stair sheets.',
    body: paragraphs(
      '1. **Edge type** on the slabs’ edges (CON-4): from the architectural plans and elevations when the project has architectural drawings (where the glazing system or curtain wall runs). With structural drawings only, tag as Glazing system the exterior edges with a slab edge detail for a curtain wall or window system, and Exterior other the rest.',
      '2. **Below grade**: set the Level category of every slab below the lowest exterior grade to Below grade (agents: `set_markup_properties` with `categories`, or a zone of the Level set with `edit_zones`).',
      '3. **Stairs**: one Metal stair count at each stair opening, from the stair openings in the decks and the architectural stair sheets.',
      '4. **Groups**: the allowances read every deck in the family Suspended decks and every slab on grade in Slabs on grade; file the project’s slab conditions there (`manage_takeoff_folders` move).',
      '5. Then resolve the allowances (CON-6, CON-7).',
    ),
    appliesWhen: {
      elements: ['slab edge', 'metal stair', 'stair'],
      conditions: [...DECKS, 'Slab edge', 'Metal stair'],
    },
    links: { entries: ['CON-4', 'CON-6', 'CON-7'] },
  },
  {
    id: 'CON-6',
    kind: 'assumption',
    title: 'Window-system embeds not shown',
    summary:
      'Embeds of a window system or curtain wall are rarely shown before 80% CD: carry them as an allowance and say so in the qualifications.',
    body: paragraphs(
      'Before 80% CD the embeds of a window system or curtain wall are rarely shown. They are carried anyway, as an allowance, and named in the qualifications. They belong only on exterior slab edges with a glazing system, not on basement or interior edges. A metal stair at a slab opening has embeds of its own (CON-7), counted in the same allowance.',
      'The formula reads every suspended deck (`group("Suspended decks")`: the area conditions with a depth filed in that family, whatever they are named): the length of their edges tagged Glazing system (CON-4), on levels other than Below grade, times the embeds per foot, plus the stairs times the embeds per stair. With slab edges taken off as Linears instead, read `edgeLength("Slab edge", …)` the same way.',
      'Defaults: one embed every 5 ft of glazing edge (0.2 ea/LF, a typical mullion spacing) and 4 embeds per stair (top and bottom of each run at two landings). Change them where the curtain wall consultant gives a spacing.',
    ),
    appliesWhen: {
      phases: ['SD', 'DD', 'CD50'],
      elements: ['embed', 'window system', 'curtain wall', 'slab edge'],
      conditions: [...DECKS, 'Slab edge', 'Metal stair'],
    },
    links: { entries: ['CON-4', 'CON-5', 'CON-7'] },
    allowance: {
      formula: [
        'edgeLength(group("Suspended decks"), EdgeType = "Glazing system", Level != "Below grade")',
        '  * embedsPerLF',
        '  + count("Metal stair") * embedsPerStair',
      ].join('\n'),
      unit: 'ea',
    },
    inputs: [
      {
        name: 'embedsPerLF',
        value: 0.2,
        unit: 'ea/LF',
        note: 'Embeds per foot of glazing edge: one every 5 ft.',
      },
      {
        name: 'embedsPerStair',
        value: 4,
        unit: 'ea',
        note: 'Embeds per metal stair.',
      },
    ],
    qualification: {
      text: 'Includes an allowance for curtain wall and window system embeds at the slab edges and for metal stair embeds, which are not yet shown on the drawings. Embeds are supplied by others and installed by us.',
      variants: [
        {
          when: { setLacks: ['architectural'] },
          text: 'Includes an allowance for curtain wall and window system embeds at the slab edges and for metal stair embeds, which are not yet shown on the drawings. The allowance is based on the structural drawings only; the extent of the glazing was taken from the slab edge details. Embeds are supplied by others and installed by us.',
        },
      ],
    },
    categorySets: [
      {
        name: 'Edge type',
        values: [
          'Glazing system',
          'Exterior other',
          'Interior',
          'Stair or opening',
          'Elevator shaft',
        ],
        appliesTo: 'edges',
      },
      { name: 'Level', values: ['Below grade'] },
    ],
  },
  {
    id: 'CON-7',
    kind: 'assumption',
    title: 'Metal stair embeds',
    summary:
      'Each metal stair at a slab opening has embeds of its own; carried in CON-6’s allowance until the stair drawings show them.',
    body: paragraphs(
      'A metal stair bears on embed plates at the slab edges of its opening, at each landing. Until the stair fabricator’s or the architect’s stair drawings show them, they are part of CON-6’s allowance (count("Metal stair") × embedsPerStair): resolve this item together with CON-6, as Assumed.',
      'Where the stair embeds are shown, count them as Embed plate, set embedsPerStair to 0 in the project, and resolve this item as Found.',
    ),
    appliesWhen: { elements: ['metal stair', 'stair', 'embed'], conditions: ['Metal stair'] },
    links: { entries: ['CON-5', 'CON-6'] },
  },
  {
    id: 'CON-8',
    kind: 'checklist-item',
    title: 'Housekeeping and equipment pads',
    summary: 'Housekeeping and equipment pads looked for on the MEP sheets?',
    body: paragraphs(
      'Pads are rarely on the structural plans. Look at the mechanical, plumbing and electrical plans and their equipment schedules (air handlers, pumps, boilers, transformers, switchgear, generators), the roof plans, and the structural typical details for the pad’s thickness and dowels.',
      'Take each pad off as an Area on the housekeeping pad condition (4″ unless the detail says otherwise): SF and CY, edge form = perimeter × pad height. Resolve as Found with the pads, or Excluded when the MEP drawings are not in the project and the qualifications say so.',
    ),
    appliesWhen: { elements: ['housekeeping pad', 'equipment pad', 'pad'] },
  },
  {
    id: 'CON-9',
    kind: 'checklist-item',
    title: 'Pour strips',
    summary: 'Pour strips looked for?',
    body: paragraphs(
      'Post-tensioned decks often have pour strips (closure or delay strips) left open for weeks so the deck can shorten before they are closed. Look on the PT deck plans and in the general notes for a hatched band 3 ft to 4 ft wide across the deck, usually between two pours.',
      'Measure them by CON-11. Resolve as Found with the strips, or Found with a note "none shown" when the PT plans show none.',
    ),
    appliesWhen: { elements: ['pour strip', 'closure strip', 'delay strip'] },
    links: { entries: ['CON-11'] },
  },
  {
    id: 'CON-10',
    kind: 'checklist-item',
    title: 'Edge forms',
    summary: 'Edge forms taken off?',
    body: paragraphs(
      'With slab edges tagged on the slabs (CON-4), the slabs’ perimeters are the edge form quantity (the Concrete template’s Edge forms column), split by Edge type with the edge lengths per tag.',
      'Check before resolving: every deck has its edges tagged (none left untagged except edges cast against walls or beams); openings have their edges tagged; depressed edges add the depression depth; slabs on grade have their edge forms or turndowns (CON-17).',
    ),
    appliesWhen: { elements: ['edge form', 'slab edge'], conditions: [...DECKS, 'Slab edge'] },
    links: { entries: ['CON-4', 'CON-17'] },
  },
  {
    id: 'CON-11',
    kind: 'measurement-rule',
    title: 'Pour strips',
    summary:
      'Pour strips: area (SF) and CY as their own condition over the deck, the deck not deducted; bulkheads = 2 × strip length × deck thickness (SFCA).',
    body: paragraphs(
      '- Draw each strip as an Area on its own condition over the deck. The deck Area runs through: the strip’s concrete is already in the deck, so the strip’s CY is reported for the second pour, not added.',
      '- **Bulkheads:** two sides per strip: 2 × strip length × deck thickness = SFCA.',
      '- **Shoring:** the strip and the bays beside it stay shored until it is closed; report the strip’s area for the shoring estimate.',
      '- Rebar couplers or splice bars across the strip belong to the rebar takeoff.',
    ),
    appliesWhen: { elements: ['pour strip', 'closure strip', 'delay strip'] },
  },
  {
    id: 'CON-12',
    kind: 'term',
    title: 'Soffit step',
    summary:
      'Soffit step, slab step, drop: a change of elevation of a deck’s underside, shown as a dashed line in plan and a jog in section.',
    body: paragraphs(
      'Also called a slab step, drop or soffit drop. A drop panel is a local soffit step at a column.',
      'On the plans: a dashed line (the underside is hidden) with the soffit elevation or the thickness on each side, often with a section cut. In section: a vertical jog in the underside of the slab while the top stays level. Not to be confused with a depression, where the top steps (CON-2).',
    ),
    appliesWhen: { elements: ['soffit step', 'slab step', 'drop', 'drop panel'] },
    links: { entries: ['CON-3', 'CON-2'] },
  },
  {
    id: 'CON-13',
    kind: 'example',
    title: 'Section through a soffit step',
    summary: 'A worked drop panel: an 8 ft × 8 ft, 14″ panel in a 10″ deck.',
    body: paragraphs(
      'A 10″ PT deck with an 8 ft × 8 ft drop panel 14″ thick at a column:',
      '- Step height: 14″ − 10″ = 4″ = 0.333 ft.',
      '- Step form: perimeter 4 × 8 ft = 32 LF; 32 LF × 0.333 ft = 10.7 SFCA.',
      '- Extra concrete: 64 SF × 0.333 ft = 21.3 CF = 0.79 CY.',
      '- The deck Area runs through the panel: its 64 SF stay in the deck at 10″.',
      '- The panel is also counted: 1 EA, 8 × 8 × 14″.',
    ),
    appliesWhen: { elements: ['soffit step', 'drop panel'] },
    links: { entries: ['CON-3', 'CON-12'] },
  },
  {
    id: 'CON-14',
    kind: 'procedure',
    title: 'Counting the symbols of a legend',
    summary:
      'Count the legend’s symbols with read_legend, find_symbols and place_symbol_counts on the open PDF, then review the Review band.',
    body: paragraphs(
      'Where a sheet has a symbols legend (embeds, sleeves, anchors, pads), read its rows with `read_legend` (each symbol with its description and its box), find each row’s symbol with `find_symbols` (the row’s `pageId` and `box`), and count it with `place_symbol_counts` (its `searchRef`; a dry run first; `newCondition` named as the description, or the `conditionId` of an existing one). Counts are placed on the PDF open in the app: on a project, open its Sheets tab first (`open_document` with the project id and `sheets: true`). Go through the hits in the Review band before reporting the counts. Hits in legends, schedules and details are not counted.',
      'In the app: Count from legend… on the legend view’s right-click menu does the same for every ticked row in one undo step.',
      'Counts come in the miscellaneous step of the takeoff order (CON-1).',
    ),
    appliesWhen: { elements: ['legend', 'symbol', 'embed', 'sleeve', 'count'] },
    links: { entries: ['CON-1'] },
  },
  {
    id: 'CON-15',
    kind: 'measurement-rule',
    title: 'Units and neat quantities',
    summary:
      'Report neat quantities: concrete in CY, slabs in SF, forms in SFCA, runs in LF, items in EA; waste only from the condition.',
    body: paragraphs(
      '- **Concrete:** CY = SF × thickness (ft) ÷ 27, to 0.1 CY.',
      '- **Slabs and decks:** SF of the top surface, by thickness.',
      '- **Forms:** SFCA, the square feet of form in contact with the concrete.',
      '- **Runs:** LF (footings, walls, beams, edges, curbs).',
      '- **Items:** EA (spread footings, columns, pads, sleeves, embeds).',
      'Quantities are neat: measured to the dimensions on the drawings with no waste, overbreak or overpour. The condition’s waste gives the with-waste column; never enlarge a markup to allow for waste.',
    ),
    appliesWhen: { elements: ['unit', 'waste', 'quantity'] },
  },
  {
    id: 'CON-16',
    kind: 'measurement-rule',
    title: 'Footings, mats, pile caps and grade beams',
    summary:
      'Continuous footings in LF by size, spread footings and pile caps EA by size, mats as Areas; CY from the schedule’s sizes; side forms only where the footing is not earth-formed.',
    body: paragraphs(
      '- **Continuous footings:** a Linear band per size on the centerline (schedule width × depth), through corners once.',
      '- **Spread footings and pile caps:** counted EA per schedule mark (L × W × D).',
      '- **Mats:** an Area per thickness; thickenings at cores and pits as their own Areas over the mat, extra depth only.',
      '- **Grade beams:** a Linear band per size between pile caps or footings, measured to their faces.',
      '- **Forms:** side forms = perimeter × depth (SFCA). Where the notes allow footings to be poured against earth (earth-formed), report no forms and say so in a project note.',
      '- Stepped footings: add the step’s riser as LF of form and the overlap as extra concrete.',
    ),
    appliesWhen: {
      elements: ['footing', 'spread footing', 'mat', 'pile cap', 'grade beam', 'foundation'],
      conditions: ['Cont. footing 24x12', 'Cont. footing 36x12', 'Spread footing 6x6x18'],
    },
  },
  {
    id: 'CON-17',
    kind: 'measurement-rule',
    title: 'Slabs on grade',
    summary:
      'Slabs on grade: SF by thickness, openings deducted; thickened edges and turndowns as Linear bands; vapor retarder and base course the same SF.',
    body: paragraphs(
      '- **Slab:** an Area per thickness, on a condition filed in the family Slabs on grade (CON-27 reads that group), to the inside face of the foundation walls or the outside of the slab edge. Deduct openings and pits.',
      '- **Thickened edges, turndowns and thickened slabs under walls:** Linear bands with the detail’s width and the depth below the slab; extra concrete only.',
      '- **Vapor retarder and base course:** the slab’s SF (laps in the condition’s waste).',
      '- **Edge forms:** exposed slab edges as LF × thickness (SFCA); edges against foundation walls are not formed.',
      '- **Finish and joints:** finish by area; saw-cut or construction joints in LF where the joint plan shows them.',
    ),
    appliesWhen: {
      elements: ['slab on grade', 'SOG', 'thickened edge', 'turndown', 'vapor retarder'],
      conditions: SLABS_ON_GRADE,
    },
  },
  {
    id: 'CON-18',
    kind: 'measurement-rule',
    title: 'Suspended decks',
    summary:
      'Decks: SF per thickness and level to the slab edge, through beams, columns and walls; openings deducted; PT and mild decks apart.',
    body: paragraphs(
      '- **Deck:** an Area per thickness and level, on a condition with its depth filed in the family Suspended decks (CON-6 reads that group), to the slab edge. The area runs through beams, columns and walls cast with it (beams are measured below the soffit, CON-21). Deduct openings: shafts, stairs, penetrations.',
      '- **PT and mild:** separate conditions; PT decks carry tendons, pour strips (CON-9) and stressing pockets at the edges.',
      '- **Soffit form:** the deck’s SF; beams add their sides and bottoms (CON-21), soffit steps their risers (CON-3).',
      '- **Sloped decks and ramps** (CON-26): the area on the slope, not in plan.',
      '- Tag the deck’s edges as you draw it (CON-4; agents: `set_takeoff_field` on the edges).',
    ),
    appliesWhen: {
      elements: ['deck', 'suspended slab', 'elevated slab', 'PT', 'post-tensioned'],
      conditions: [...DECKS, 'Deck soffit'],
    },
    links: { entries: ['CON-3', 'CON-4', 'CON-21', 'CON-26'] },
  },
  {
    id: 'CON-19',
    kind: 'measurement-rule',
    title: 'Columns',
    summary:
      'Columns: EA per size and level, height from top of slab below to the underside of the deck above; CY = section × height; SFCA = perimeter × height; pilasters by attached faces, the wall deduction typed on the wall.',
    body: paragraphs(
      '- Count each column per level by size (the column schedule), with its height from the top of the slab below to the underside of the deck or beam above (the soffit). The deck’s concrete is in the deck.',
      '- **Concrete:** section area × height.',
      '- **Forms:** perimeter × height = SFCA (round columns: π × diameter × height).',
      '- Capitals and drop panels at columns are their own items (CON-3).',
      '- Columns change size up the building: take the schedule level by level.',
      '- **Pilasters** (a column against a wall): one condition per pattern ("24x12 PIL, 1 side"), rectangular, the size width first, the width the side against the wall. Set **Attached faces** (1 a face, 2 a corner, up to 4): Contact area leaves out the faces against the wall. Enter the size as what stands out of the wall and tick **Size is projection only**, so the concrete behind it stays in the wall’s band and is not counted twice.',
      '- **The wall behind a pilaster:** the condition shows the **Wall deduction** (attached faces × face width × height × count). Type it on the wall as a deduction from its forms; it is not taken off automatically.',
    ),
    appliesWhen: {
      elements: ['column', 'pier', 'pilaster'],
      conditions: ['18x18 COL', '24x24 COL', '18" RD COL'],
    },
  },
  {
    id: 'CON-20',
    kind: 'measurement-rule',
    title: 'Walls',
    summary:
      'Walls: Linear bands per thickness on the centerline, height to the underside of the deck above; SFCA both faces; openings as rows on the wall.',
    body: paragraphs(
      '- A Linear band per thickness along the wall’s centerline, through corners once. Height from the top of the footing or slab below to the underside of the deck above (or the top of wall).',
      '- **Concrete:** LF × thickness × height.',
      '- **Forms:** both faces: 2 × LF × height (SFCA). One face only against shoring, lagging or rock (blind-side): say which in the condition.',
      '- **Openings:** record them as rows in the wall’s Opening sizes, no condition per size. Rows come off the concrete; forms follow the family’s formula. Never both a row and a drawn blockout.',
      '- Core walls and shear walls apart from foundation and retaining walls; pilasters EA.',
    ),
    appliesWhen: {
      elements: ['wall', 'foundation wall', 'retaining wall', 'shear wall', 'core wall'],
      conditions: ['8" Fdn wall', '12" Fdn wall', '12" Wall', '24" Shear wall', '36" Core wall'],
    },
  },
  {
    id: 'CON-21',
    kind: 'measurement-rule',
    title: 'Beams',
    summary:
      'Beams: LF per size between the faces of their supports, depth below the deck only; SFCA = (2 × drop + width) × LF.',
    body: paragraphs(
      '- A Linear band per size, measured between the faces of the columns or walls that support it.',
      '- **Concrete:** width × drop × LF, where the drop is the beam’s depth below the deck’s underside (the deck’s concrete is in the deck).',
      '- **Forms:** two sides and the bottom: (2 × drop + width) × LF = SFCA.',
      '- Upturned beams and spandrels above the deck: the part above the deck as its own band.',
    ),
    appliesWhen: {
      elements: ['beam', 'girder', 'spandrel'],
      conditions: ['12x24 BM', '18x30 BM', '24x36 BM'],
    },
  },
  {
    id: 'CON-22',
    kind: 'checklist-item',
    title: 'Pits and trenches',
    summary: 'Elevator pits, sump pits and trenches taken off?',
    body: paragraphs(
      'Elevator pits are on the architectural elevator sections and the foundation plan; sump pits and trench drains on the plumbing plans and the structural details. Each has walls, a slab, often a thickened mat below, and deducts its opening from the slab on grade.',
      'Resolve as Found with the markups, or Excluded when no pit is shown and the qualifications say so.',
    ),
    appliesWhen: { elements: ['elevator pit', 'sump pit', 'pit', 'trench'] },
    links: { entries: ['CON-17', 'CON-20'] },
  },
  {
    id: 'CON-23',
    kind: 'checklist-item',
    title: 'Curbs and thickened slabs',
    summary: 'Curbs, thickened slabs under walls and turndowns taken off?',
    body: paragraphs(
      'Curbs at mechanical rooms, roof equipment, parking and planters; thickened slabs under masonry or bearing walls; turndowns at slab edges. They are in the typical details and on the architectural plans more often than on the structural plans.',
      'Take curbs off as Linear bands on the curb condition; thickened slabs and turndowns by CON-17.',
    ),
    appliesWhen: { elements: ['curb', 'thickened slab', 'turndown'], conditions: ['Curb 6x12'] },
    links: { entries: ['CON-17'] },
  },
  {
    id: 'CON-24',
    kind: 'checklist-item',
    title: 'Stair fill and fill on metal deck',
    summary: 'Concrete fill in metal pan stairs and on metal deck taken off?',
    body: paragraphs(
      'Metal pan stairs are filled with concrete at every tread and landing; steel-framed areas (canopies, mezzanines, penthouses) have concrete fill on metal deck. Both are easy to miss in a concrete-framed building.',
      'Stair fill: treads × tread area × fill depth, plus landings. Fill on deck: the area, with the deck profile’s average thickness for the CY.',
    ),
    appliesWhen: { elements: ['stair fill', 'pan stair', 'metal deck', 'fill on deck'] },
  },
  {
    id: 'CON-25',
    kind: 'checklist-item',
    title: 'Blockouts and sleeves',
    summary: 'Blockouts taken off as openings, and sleeves counted?',
    body: paragraphs(
      'A small blockout is an ordinary opening: record it in rows or draw it, like any opening (CON-17, CON-18, CON-20). A sleeve is an item to buy: count it EA from the MEP penetration plans or a sleeve legend (CON-14). It deducts no concrete unless the company’s formula says so. On a deck the family’s Hole type sorts it, by size unless set; it still comes off the concrete.',
    ),
    appliesWhen: { elements: ['blockout', 'sleeve', 'penetration', 'opening'] },
    links: { entries: ['CON-14', 'CON-17', 'CON-18', 'CON-20'] },
  },
  {
    id: 'CON-26',
    kind: 'checklist-item',
    title: 'Ramps and sloped slabs',
    summary: 'Ramps and sloped slabs measured on the slope?',
    body: paragraphs(
      'Parking ramps, loading docks and sloped roof slabs: the area on the slope is larger than in plan (a 6% ramp adds about 0.2%, a 15% ramp about 1.1%). Take the ramp as its own Area, set its slope, and check the transitions at the top and bottom, which often thicken.',
    ),
    appliesWhen: { elements: ['ramp', 'sloped slab', 'slope'] },
    links: { entries: ['CON-18'] },
  },
  {
    id: 'CON-27',
    kind: 'assumption',
    title: 'Thickened slab edges not detailed',
    summary:
      'At SD and DD, thickened edges of slabs on grade are rarely detailed: carry a turndown on the slab perimeters as an allowance.',
    body: paragraphs(
      'Early drawings show the slab on grade’s thickness but not its edge. Most slabs on grade thicken at their exterior edges and under walls. Carry a turndown along the perimeters of the slabs on grade: perimeter × the extra CY per foot. The formula reads every slab on grade (`group("Slabs on grade")`: the area conditions with a depth filed in that family, whatever they are named).',
      'Default: a 12″ wide turndown 12″ deeper than the slab, 1 ft × 1 ft ÷ 27 = 0.037 CY/LF. Replace it with the detail once the typical details are issued, and resolve as Found.',
    ),
    appliesWhen: {
      phases: ['SD', 'DD'],
      elements: ['slab on grade', 'SOG', 'thickened edge', 'turndown'],
      conditions: SLABS_ON_GRADE,
    },
    links: { entries: ['CON-17'] },
    allowance: {
      formula: 'perimeter(group("Slabs on grade")) * thickenedEdgeCYPerLF',
      unit: 'CY',
    },
    inputs: [
      {
        name: 'thickenedEdgeCYPerLF',
        value: 0.037,
        unit: 'CY/LF',
        note: 'Extra concrete per foot of slab perimeter: 12″ × 12″.',
      },
    ],
    qualification: {
      text: 'Includes an allowance for thickened slab edges at the slab on grade perimeter, which are not yet detailed on the drawings.',
    },
  },
  {
    id: 'CON-28',
    kind: 'term',
    title: 'SFCA',
    summary: 'Square feet of contact area: the area of form in contact with the concrete.',
    body: paragraphs(
      'The unit of formwork. A wall 10 ft high and 20 ft long formed on both faces is 2 × 10 × 20 = 400 SFCA. Edges, steps and bulkheads are SFCA too: length × height.',
    ),
    appliesWhen: { elements: ['SFCA', 'form', 'formwork', 'contact area'] },
  },
  {
    id: 'CON-29',
    kind: 'term',
    title: 'Blockout',
    summary:
      'A small opening formed in a slab or wall: an ordinary opening, taken off as any other. Not a sleeve, which is counted EA.',
    body: paragraphs(
      'A blockout goes in rows or is drawn, and comes off like any opening, with its edges formed as slab edges (CON-4). On a deck the family’s Hole type sorts it, by size unless set; it still comes off the concrete. A sleeve is an item to buy, so it stays counted EA (CON-25).',
    ),
    appliesWhen: { elements: ['blockout', 'opening'] },
    links: { entries: ['CON-25', 'CON-4'] },
  },
]

export const CONCRETE_STARTER: StarterGuide = Object.freeze({
  id: 'auxx-concrete',
  discipline: 'concrete',
  name: 'Concrete',
  version: 8,
  description:
    'The Auxx Concrete starter: takeoff order, measurement rules for footings to walls, early-phase allowances and the checklist.',
  entries,
})
