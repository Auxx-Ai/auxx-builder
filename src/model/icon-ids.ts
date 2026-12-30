/**
 * Every type icon in the editor, React-free: catalog items, floors, view types, view components and
 * view overlays. `src/ui/icons/type-icons.tsx` maps each id to its one Lucide icon; nothing else
 * maps types to icons.
 */
export const ICON_IDS = [
  // Catalog items
  'wall',
  'door',
  'garage-door',
  'window',
  'joist-zone',
  'joist',
  'column',
  'beam',
  // A square in a square: a footing with its pedestal in plan (schema 88).
  'foundation',
  'car',
  'cabinet',
  'shelf',
  'workbench',
  'box',
  'lift',
  // Model records without a catalog definition
  'floor',
  'cut-opening',
  'roof',
  // Fascias, gutters and ridge caps: the colour icons of batch 36.
  'fascia',
  'gutter',
  'ridge-cap',
  // Ceilings (`CEILINGS_SCHEMA`).
  'ceiling',
  'gridline',
  'level',
  'coordinate-point',
  'underlay',
  'photo-camera',
  'scope-box',
  // Match lines: a frame split by a dashed line.
  'match-line',
  // Elevation marks: the colour icon `elevation` (batch 06).
  'elevation-mark',
  // Railings (schema 109): a fence.
  'railing',
  // Stairs (schema 112): a stairwell door (Lucide's only stair glyph; ST-4 kept it).
  'stair',
  // Toposolids (schema 128): a mountain.
  'toposolid',
  // Pipe fittings: the tee.
  'pipe-fitting',
  // Plumbing fixtures (FX14): the close-coupled toilet.
  'plumbing-fixture',
  // HVAC and electrical categories (batch 22 drawings).
  'duct-fitting',
  'air-terminal',
  'mechanical-equipment',
  'conduit-fitting',
  'electrical-device',
  'lighting-fixture',
  'electrical-equipment',
  // View types (`SavedViewType`)
  'floor-plan',
  'ceiling-plan',
  'area-plan',
  'isometric',
  'section',
  // Elevations: sections whose type's view family is `elevation`, under their own browser heading
  // (colour icon `elevations-view`, batch 06). Not a saved view type.
  'elevation-view',
  'sheet',
  'schedule',
  'family-editor',
  'detail',
  // View components (`ViewComponentType`)
  'linear-dimension',
  'angular-dimension',
  'radius-dimension',
  'diameter-dimension',
  'arc-length-dimension',
  'spatial-dimension',
  'detail-line',
  'filled-region',
  'text',
  'elevation',
  'coordinate',
  'tag',
  'slope',
  'demolition-legend',
  'symbol',
  'viewport',
  'schedule-block',
  // A small section of a joist with a cross (detail components, schema 51).
  'detail-component',
  // A line with an arrow to either side (reference lines of the family editor, schema 56).
  'reference-line',
  // Contour labels (schema 128): a tag across the contours.
  'contour-label',
  // View references: a plan cut by a match line with the reference tag at the line.
  'view-reference',
  // `RASTER_IMAGES_SCHEMA`: a placed raster image.
  'image',
  // revit-cad-import.md RCI4: a CAD drawing in one view (drawn with the underlay's icon).
  'cad',
  // revit-legends-import.md LG1, LG2: a legend view and a legend component (colour icons
  // `legend-view` and `legend-component`, batch 25).
  'legend',
  'legend-component',
  // view-titles.md TOS7, TOS12: a viewport type (colour icon `view-title`, batch 26).
  'viewport-type',
  // Plan regions: drawn with the View range colour icon.
  'plan-region',
  // Span direction tags: the colour icon `span-direction` (batch 05).
  'span-direction',
  // Model text: the colour icon `model-text` (batch 01, Variant A).
  'model-text',
  // Structural connections: the colour icon `structural-connection` (batch 01).
  'structural-connection',
  'steel-plate',
  // Structural rebar: the colour icon `rebar` (batch 30).
  'rebar',
  // Rebar types: bar, hook and cover types and shapes (batch 30).
  'rebar-bar-type',
  'rebar-hook-type',
  'rebar-cover',
  'rebar-shape',
  // Area and path reinforcement: colour icons (batch 30).
  'area-reinforcement',
  'path-reinforcement',
  // Rebar documentation annotations.
  'area-reinforcement-symbol',
  'path-reinforcement-symbol',
  'multi-rebar',
  'rebar-bending-detail',
  // Folder headings of the Project browser (their own ids, not type icons)
  'objects-folder',
  'views-folder',
  // View overlays
  'grid',
  'label',
  'warning',
] as const
export type IconId = (typeof ICON_IDS)[number]
