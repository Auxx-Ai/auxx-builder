/**
 * The shared swatch set: a fixed set of border, fill and text colors that look right together on a
 * drawing. Conditions, markup types and measurement types of the PDF app take them
 * (`src/pdf/takeoff/swatches.ts`), and the design app's Color by assigns them to field values
 * (`src/model/color-by.ts`). Here in `config` so both apps read one list without the design app
 * importing the PDF app.
 *
 * Six rows of the same twelve hues, each row a variation: Base (open-color shade 7), Dark (shade
 * 9), Light (shade 5), then the three again Muted (OKLCH chroma × 0.4).
 */
export interface ConditionSwatch {
  /** Lowercase `#rrggbb`, as every color below. */
  stroke: string
  fill: string
  text: string
}

const swatch = (stroke: string, fill: string, text: string): ConditionSwatch =>
  Object.freeze({ stroke, fill, text })

/** In the order a new condition takes them; the dialog shows them in rows of `SWATCH_COLUMNS`. */
export const CONDITION_SWATCHES: readonly ConditionSwatch[] = Object.freeze([
  // Base
  swatch('#1c7ed6', '#74c0fc', '#1971c2'), // blue
  swatch('#f76707', '#ffc078', '#cc4e0b'), // orange
  swatch('#37b24d', '#8ce99a', '#278539'), // green
  swatch('#ae3ec9', '#e599f7', '#9c36b5'), // grape
  swatch('#f03e3e', '#ff8787', '#e03131'), // red
  swatch('#1098ad', '#66d9e8', '#0c8296'), // cyan
  swatch('#f59f00', '#ffe066', '#ad6500'), // yellow
  swatch('#7048e8', '#b197fc', '#6741d9'), // violet
  swatch('#74b816', '#c0eb75', '#50830c'), // lime
  swatch('#d6336c', '#f783ac', '#c2255c'), // pink
  swatch('#0ca678', '#63e6be', '#088660'), // teal
  swatch('#4263eb', '#91a7ff', '#3b5bdb'), // indigo
  // Dark
  swatch('#1864ab', '#a5d8ff', '#135089'), // dark blue
  swatch('#d9480f', '#ffd8a8', '#ae3a0c'), // dark orange
  swatch('#2b8a3e', '#b2f2bb', '#226e32'), // dark green
  swatch('#862e9c', '#eebefa', '#6b257d'), // dark grape
  swatch('#c92a2a', '#ffa8a8', '#a12222'), // dark red
  swatch('#0b7285', '#99e9f2', '#095b6a'), // dark cyan
  swatch('#e67700', '#ffec99', '#b45d00'), // dark yellow
  swatch('#5f3dc4', '#d0bfff', '#4c319d'), // dark violet
  swatch('#5c940d', '#d8f5a2', '#4a760a'), // dark lime
  swatch('#a61e4d', '#fcc2d7', '#85183e'), // dark pink
  swatch('#087f5b', '#96f2d7', '#066649'), // dark teal
  swatch('#364fc7', '#bac8ff', '#2b3f9f'), // dark indigo
  // Light
  swatch('#339af0', '#add6fe', '#0078c8'), // light blue
  swatch('#ff922b', '#ffc396', '#b25f02'), // light orange
  swatch('#51cf66', '#a5e3aa', '#03862d'), // light green
  swatch('#cc5de8', '#f0bafe', '#b242cd'), // light grape
  swatch('#ff6b6b', '#febfbb', '#d04045'), // light red
  swatch('#22b8cf', '#9eddea', '#018091'), // light cyan
  swatch('#fcc419', '#ebce89', '#947102'), // light yellow
  swatch('#845ef7', '#cfcafe', '#6e43db'), // light violet
  swatch('#94d82d', '#b9e092', '#568304'), // light lime
  swatch('#f06595', '#ffbbcd', '#c94174'), // light pink
  swatch('#20c997', '#9de3c5', '#028764'), // light teal
  swatch('#5c7cfa', '#bfd0fe', '#4763de'), // light indigo
  // Muted
  swatch('#607fa1', '#c1d3e8', '#496888'), // muted blue
  swatch('#c38b72', '#eac9ba', '#9c674f'), // muted orange
  swatch('#7aa37d', '#c1d8c2', '#577e5a'), // muted green
  swatch('#90699b', '#dfc8e6', '#785283'), // muted grape
  swatch('#b8756f', '#efc6c1', '#9e5e58'), // muted red
  swatch('#6a8f97', '#c0d5da', '#53777f'), // muted cyan
  swatch('#d0ae86', '#e1ceb8', '#8e6e48'), // muted yellow
  swatch('#6d66a1', '#cfccf1', '#574f88'), // muted violet
  swatch('#90ac7a', '#c7d7bb', '#647e4e'), // muted lime
  swatch('#a56876', '#ecc6cd', '#8c515f'), // muted pink
  swatch('#6f9885', '#c0d7cc', '#557d6b'), // muted teal
  swatch('#5f71a5', '#c4d0f0', '#495a8c'), // muted indigo
  // Muted dark
  swatch('#4c6580', '#c3d3e4', '#364f68'), // muted dark blue
  swatch('#a8705f', '#ebc8be', '#8f5949'), // muted dark orange
  swatch('#5e7e61', '#c4d7c5', '#48674b'), // muted dark green
  swatch('#6f5077', '#ddc9e2', '#583a60'), // muted dark grape
  swatch('#995e58', '#ecc7c2', '#804742'), // muted dark red
  swatch('#4f6b72', '#c4d4d9', '#39545b'), // muted dark cyan
  swatch('#bb8f71', '#e5cbba', '#956b4e'), // muted dark yellow
  swatch('#5c5688', '#cfcded', '#464070'), // muted dark violet
  swatch('#738a61', '#c8d6be', '#5c724a'), // muted dark lime
  swatch('#7f4d57', '#e8c7cd', '#673741'), // muted dark pink
  swatch('#547465', '#c3d6cd', '#3e5d4f'), // muted dark teal
  swatch('#4d5d8a', '#c5d1ed', '#384772'), // muted dark indigo
  // Muted light
  swatch('#7699ba', '#c0d4e7', '#567897'), // muted light blue
  swatch('#d3a788', '#e5cbba', '#966e50'), // muted light orange
  swatch('#93be96', '#c1d9c2', '#57805b'), // muted light green
  swatch('#ad84b7', '#dfc7e5', '#8e6698'), // muted light grape
  swatch('#cc908d', '#ebc7c5', '#9f6664'), // muted light red
  swatch('#82adb6', '#bed6db', '#537c85'), // muted light cyan
  swatch('#e0cb9a', '#dbd0b6', '#887446'), // muted light yellow
  swatch('#8078b2', '#d0ccef', '#696199'), // muted light violet
  swatch('#afcb94', '#c7d7b9', '#647d4a'), // muted light lime
  swatch('#c28a99', '#e8c7cf', '#9c6675'), // muted light pink
  swatch('#88b9a4', '#bed8cc', '#4f7f6b'), // muted light teal
  swatch('#7687b7', '#c6d1ed', '#5f6f9e'), // muted light indigo
])
