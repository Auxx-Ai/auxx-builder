/**
 * The longer descriptions of the takeoff tools (`takeoff-tools.ts`), which leave estimates and cost
 * books out in Auxx PDF as its own app.
 */
import { fullAppText, PDF_ONLY } from '../../config/app-edition'

export const CREATE_CONDITION_TEXT =
  'Adds a takeoff condition (kind linear, area, perimeter or count) as the last of its folder (folderId, or family: a family folder by id, name or path, whose values it takes; with neither, a slab on grade or suspended deck with a depth, a footing, a linear beam or a counted column named so ("5" SOG", "15" PT Deck", "F3", "12x24 BM", "C1") is filed in its group’s folder, made when missing, and the answer’s filed says where; folderId: null keeps it at the top level), with its appearance (strokeColor, fillColor, fillPattern: a hatch over an Area’s or sized count’s fill as { pattern, color, spacingMm, angleDeg }, null none; opacity, the line’s and the fill’s unless fillOpacity is given; fillOpacity, the fill’s alone; lineWidth in points, linePattern) and quantities (depthMm, heightMm, deductMm, slopeDeg, wastePercent; Linear band: drawAs, thicknessMm, justification; a band’s line is its border, and it takes a soft fill unless fillColor is given, null for the border alone; sized counts: countShape round or rectangular with countDiameterMm or countWidthMm and countLengthMm, attachedFaces and sizeIsProjection for a pilaster: Contact area net of the wall faces, Wall deduction to type on the wall) Real lengths in millimeters. fieldDefaults (takeoff-fields.md F4) gives the value its objects take per field (field id or name → a value or { formula }) when nothing stronger gives one (by hand, zone, view); depthMm, heightMm, deductMm and wastePercent are the defaults of the Thickness, Height, Deduct and Waste fields; fieldZoneOptOut the fields whose zones and views it ignores. Fields themselves are defined once in the project’s list (manage_takeoff_fields). ' +
  fullAppText(
    'A condition holds no pricing: its objects reach an estimate through the work items on its family’s tab of the takeoff sheet (+ Work item, or in the cost book’s takeoff template with the book open), and one in no family is on Unsorted. ',
  ) +
  'Returns its id, name, folder, its family (extra: true in a family marked Extras; unsorted: true in none) and what its family gives it; with dryRun the whole condition.'

export const MOVE_OUT_OF_UNSORTED_TEXT =
  'WB22, WE23: moves conditions on Unsorted, those in no family (at the top level or right in a plain folder; `conditionIds`, or all: true for every one but the Defaults) into `family`, one undo step, every measurement kept. A condition takes the family’s values, keeping its own inputs and formulas beside them, with what differs marked as an override (`keeps`); resetToFamily on edit_condition takes the family’s. A rule that changes what is measured stays too.' +
  fullAppText(
    ' Its objects then reach an estimate through the work items on that family’s tab of the takeoff sheet.',
  ) +
  ' A condition a family gives values is refused: ' +
  (PDF_ONLY
    ? 'use move_to_family'
    : 'moving between families shows its $ effect first (move_to_family)') +
  '. dryRun: true gives what each would take and keep.'

export const MOVE_TO_FAMILY_TEXT =
  'WB32, WB42: moves work to another family, one undo step. conditionIds: whole conditions, in a family or not; what they inherited comes from the new family' +
  fullAppText(', so the bids move') +
  '. rows ({ markupId, zones? }): chosen rows go to the condition named conditionName in the family (made if none), or conditionId; a row with zones and cut: true is cut at the zone edge, its parts adding up to the markup, else the whole markup goes; zones: [] with cut: true on a count with item values moves its own items only. Every measurement, correction and pass stays; a rule that changes what is measured stays as it was; old input values stay for a move back. ' +
  (PDF_ONLY
    ? 'Pass effectShown: true.'
    : 'A move changes bids: read the “Preview a move to a family” tool first, show its result, and pass effectShown: true.') +
  ' A Default stays out of families.'

export const MANAGE_FOLDERS_TEXT =
  'The families of the Conditions panel (WB75: one word for a person, “Family”; this tool and its fields keep “folder”, the saved name; a folder with `family` is a family, with its own tab of the takeoff sheet' +
  fullAppText(', whose work items take its conditions to an estimate') +
  '). Families and conditions by id, prefix, name or path. action "create" (name, parentId; with `family`, a project-only family with those values in one undo step' +
  fullAppText(': it holds no link until Add to the book') +
  '), "rename" (folderId, name), "delete" (folderId; its contents move up a level), "move" (conditionIds and folderIds, into parentId, before beforeId; a condition moved out of a family keeps its values), "family" (CF-1: folderId with `family`, the values every condition in it takes unless it overrides them: extra (true: Extras of the family above, “Decks › Extras”; leave it out to clear it), fieldDefaults (field → value or { formula }), fieldZoneOptOut, hiddenQuantities, guideEntryIds, shadeBySize (a color: the conditions take shades of it by size), scheduleKinds (CF-5: beam, column, footing, slab-on-grade, deck: where those takeoffs put new conditions); replaces what it gives' +
  fullAppText(', keeping the class its cost book template gave it') +
  '; null removes it all and the folder is plain again; one undo step updates every condition of it). Families nest at most 3 deep; the nearest family with a value wins.'

export const TAKEOFF_SETUP_TEXT =
  'The takeoff’s organization: families (`folders`, each with what it gives under `family`, `family.extra` when it is marked Extras; each family has its tab of the takeoff sheet' +
  fullAppText(
    ', whose work items take its conditions to an estimate; they are set up in the cost book’s takeoff template, where the agent can add and edit them with the book open',
  ) +
  '), conditions, fields (the project’s field list), zones, saved views and saved scales. Short by default (Q5): conditions as id, name, kind, folder and objectCount, fields as id, name, kind and choices, the zone count, saved scales as id, name and ratio, no Summary setup. `detail: "full"` gives conditions with their appearance, quantities and field defaults, every field with its settings, the zones, the Summary’s setup and the saved scales in full (`summary: false` is the same; `summary: true` the short form). `fields` (e.g. ["id", "name", "quantities"]) keeps only those fields of each condition; `compact: true` writes the conditions as { columns, rows } under `conditions`.'

export const EFFECT_SHOWN_TEXT = PDF_ONLY
  ? 'Always true.'
  : 'The preview’s $ effect per bid was shown first.'
