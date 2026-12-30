/**
 * The import registry machinery, shared by every app: detection, unique file names, questions and
 * reading over a list of source entries. Detection loads each source's small `detect` module only,
 * and the reader loads on demand, so a new program adds no weight until its files are dropped.
 *
 * The lists are the apps'. This folder imports neither app, so each app passes its entries: the
 * Estimator's cost data sources stay in `src/estimator/import/sources/` (they read with its cells
 * and xlsx code; `IMPORT_SOURCES` there), and the takeoff sources live in
 * `src/import/sources/<vendor>/` (`TAKEOFF_SOURCES` in `takeoff-sources.ts`, OST since `OI-2`; a
 * module of its own, so the cost data paths, headless ones included, never bundle a takeoff
 * reader). A window-wide list (the file drop) is `composeSources(costData, TAKEOFF_SOURCES)`, filtered per
 * use by `produces`. To add a program: a folder with `detect.ts` (`detect(files)`, headers only)
 * and `index.ts` (`source: ImportSource<P>`), then one entry in its app's list.
 */
import type {
  Detection,
  ImportAnswers,
  ImportFile,
  ImportProduct,
  ImportQuestion,
  ImportSource,
  ImportSourceInfo,
} from './contract'

export interface ImportSourceEntry<P, M = never> extends ImportSourceInfo {
  loadDetect(): Promise<(files: readonly ImportFile[]) => Detection>
  load(): Promise<ImportSource<P, M>>
}

/** One list from several, in order (on equal confidence the earlier source takes a file). */
export function composeSources<P, M = never>(
  ...lists: readonly (readonly ImportSourceEntry<P, M>[])[]
): ImportSourceEntry<P, M>[] {
  const all = lists.flat()
  const ids = new Set<string>()
  for (const entry of all) {
    if (ids.has(entry.id)) throw new Error(`Two import sources have the id “${entry.id}”.`)
    ids.add(entry.id)
  }
  return all
}

/** The extensions the sources read, for a file picker's accept list (".est,.xlsx,…"). */
export const sourceExtensions = (sources: readonly ImportSourceInfo[]): string[] => [
  ...new Set(sources.flatMap((entry) => entry.extensions)),
]

/** The source with `id` among `sources`, loaded. */
export async function loadSource<P, M = never>(
  id: string,
  sources: readonly ImportSourceEntry<P, M>[],
): Promise<ImportSource<P, M>> {
  const entry = sources.find((candidate) => candidate.id === id)
  if (!entry) throw new Error(`No import source “${id}”.`)
  const source = await entry.load()
  if (source.id !== entry.id) throw new Error(`The import source “${id}” loaded as “${source.id}”.`)
  return source
}

export interface SourceDetection {
  /** The files each source takes, in registry order; only sources that take a file. */
  groups: { source: ImportSourceInfo; files: ImportFile[]; summary?: string }[]
  /** Files no source takes, with the reason. */
  unclaimed: { file: ImportFile; reason: string }[]
}

const RANK = { content: 2, extension: 1 } as const

/** The reason for a file no source claims or refuses, naming what the sources read. */
export const noSourceReason = (sources: readonly ImportSourceInfo[]): string =>
  sources.length
    ? `No import source reads this file. Readable: ${sources.map((s) => s.label).join(', ')}.`
    : 'No import source reads this file.'

/**
 * Which source reads each file: every source (of `produces`, when given) is asked, and a file
 * goes to the most confident claim (its content over its extension), then to the earlier source.
 * A file no source claims is returned with the reason (a source's refusal, or none reads it).
 */
export async function detectSources<P, M = never>(
  files: readonly ImportFile[],
  sources: readonly ImportSourceEntry<P, M>[],
  produces?: ImportProduct,
): Promise<SourceDetection> {
  const asked = produces ? sources.filter((entry) => entry.produces === produces) : sources
  const noSource = noSourceReason(asked)
  const detections = await Promise.all(
    asked.map(async (entry) => ({ entry, detection: (await entry.loadDetect())(files) })),
  )
  const groups: SourceDetection['groups'] = []
  const unclaimed: SourceDetection['unclaimed'] = []
  const taken = new Map<ImportFile, number>()
  for (const file of files) {
    let best: { index: number; rank: number } | undefined
    detections.forEach(({ detection }, index) => {
      const claim = detection.claims.find((entry) => entry.file === file.name)
      if (!claim) return
      const rank = RANK[claim.confidence]
      if (!best || rank > best.rank) best = { index, rank }
    })
    if (best) taken.set(file, best.index)
    else
      unclaimed.push({
        file,
        reason:
          detections
            .flatMap(({ detection }) => detection.refusals ?? [])
            .find((refusal) => refusal.file === file.name)?.reason ?? noSource,
      })
  }
  detections.forEach(({ entry, detection }, index) => {
    const mine = files.filter((file) => taken.get(file) === index)
    if (!mine.length) return
    const { id, vendor, label, extensions, produces: product } = entry
    groups.push({
      source: { id, vendor, label, extensions, produces: product },
      files: mine,
      ...(detection.summary ? { summary: detection.summary } : {}),
    })
  })
  return { groups, unclaimed }
}

/**
 * Files with unique names: detection, questions and packages name files by `name`, so a file whose
 * name another file already has (two folders of a dropped folder) is named by its path instead
 * ("2019/Tower.est"), and again with a number if needed.
 */
export function uniqueImportFiles(files: readonly ImportFile[]): ImportFile[] {
  const seen = new Set<string>()
  return files.map((file) => {
    let name = file.name
    if (seen.has(name) && file.path) name = file.path.replace(/^\/+/, '')
    for (let n = 2; seen.has(name); n++) name = file.name.replace(/(\.[^.]*)?$/, ` (${n})$1`)
    seen.add(name)
    return name === file.name ? file : { ...file, name }
  })
}

/** The questions of every source that takes files, in registry order. */
export async function importQuestions<P, M = never>(
  detection: SourceDetection,
  sources: readonly ImportSourceEntry<P, M>[],
): Promise<ImportQuestion<M>[]> {
  const questions = await Promise.all(
    detection.groups.map(
      async (group) => (await loadSource(group.source.id, sources)).questions?.(group.files) ?? [],
    ),
  )
  return questions.flat()
}

/** One source's files to read. */
export interface SourceSelection {
  sourceId: string
  files: readonly ImportFile[]
}

export interface ReadSourcesOptions<P> {
  /** After each file: `onProgress(done, total, file)`. */
  onProgress?: (done: number, total: number, file: string) => void
  /** Each package with the file it came from (the cost data hook stamps `lastModified`). */
  onPackage?: (pkg: P, file: ImportFile) => void
}

/**
 * The packages of `selections`, read one file at a time so a long harvest reports each file.
 * Pure apart from loading the sources; the apps run it in a worker for many or large files
 * (`src/jobs/`).
 */
export async function readSources<P, M = never>(
  selections: readonly SourceSelection[],
  answers: ImportAnswers<M>,
  sources: readonly ImportSourceEntry<P, M>[],
  options: ReadSourcesOptions<P> = {},
): Promise<P[]> {
  const total = selections.reduce((sum, selection) => sum + selection.files.length, 0)
  const packages: P[] = []
  let done = 0
  for (const selection of selections) {
    const source = await loadSource(selection.sourceId, sources)
    for (const file of selection.files) {
      for (const pkg of source.read([file], answers)) {
        options.onPackage?.(pkg, file)
        packages.push(pkg)
      }
      done++
      options.onProgress?.(done, total, file.name)
    }
  }
  return packages
}
