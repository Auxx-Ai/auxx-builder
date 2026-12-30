import { describe, expect, it } from 'vitest'
import type { Detection, ImportFile, ImportProduct, ImportSource } from './contract'
import { extensionOf } from './contract'
import {
  composeSources,
  detectSources,
  type ImportSourceEntry,
  importQuestions,
  loadSource,
  readSources,
  uniqueImportFiles,
} from './registry'
import { TAKEOFF_SOURCES } from './takeoff-sources'

const file = (name: string, text = ''): ImportFile => ({
  name,
  bytes: new TextEncoder().encode(text),
})

/** A source that claims its extension, and by content files starting with `magic`. */
function entry(
  id: string,
  extension: string,
  produces: ImportProduct,
  magic?: string,
): ImportSourceEntry<string> {
  const info = {
    id,
    vendor: id,
    label: `${id} file (${extension})`,
    extensions: [extension],
    produces,
  }
  const decoder = new TextDecoder()
  const source: ImportSource<string> = {
    ...info,
    detect: (files) => ({
      claims: files.flatMap((f): Detection['claims'] => {
        if (magic && decoder.decode(f.bytes).startsWith(magic))
          return [{ file: f.name, confidence: 'content' as const }]
        if (extensionOf(f.name) === extension)
          return [{ file: f.name, confidence: 'extension' as const }]
        return []
      }),
    }),
    questions: (files) =>
      files.map((f) => ({
        id: `${id}:${f.name}`,
        kind: 'flag' as const,
        label: f.name,
        default: true,
      })),
    read: (files) => files.map((f) => `${id}:${f.name}`),
  }
  return { ...info, loadDetect: async () => source.detect, load: async () => source }
}

const SOURCES = [
  entry('alpha', '.a', 'cost-data', 'ALPHA'),
  entry('beta', '.b', 'cost-data'),
  entry('takeoff', '.a', 'takeoff'),
]

describe('the shared import registry', () => {
  it('gives a file to the most confident claim, then to the earlier source', async () => {
    const files = [file('one.a'), file('two.b', 'ALPHA'), file('three.c')]
    const { groups, unclaimed } = await detectSources(files, SOURCES)
    expect(groups.map((g) => [g.source.id, g.source.produces, g.files.map((f) => f.name)])).toEqual(
      [['alpha', 'cost-data', ['one.a', 'two.b']]],
    )
    expect(unclaimed.map((u) => u.reason)).toEqual([
      'No import source reads this file. Readable: alpha file (.a), beta file (.b), takeoff file (.a).',
    ])
  })

  it('asks only the sources of one product when given', async () => {
    const files = [file('one.a'), file('two.b')]
    const takeoff = await detectSources(files, SOURCES, 'takeoff')
    expect(takeoff.groups.map((g) => [g.source.id, g.files.map((f) => f.name)])).toEqual([
      ['takeoff', ['one.a']],
    ])
    expect(takeoff.unclaimed[0]?.reason).toBe(
      'No import source reads this file. Readable: takeoff file (.a).',
    )
  })

  it('asks the questions and reads through the loaded sources', async () => {
    const files = [file('one.a'), file('two.b')]
    const detection = await detectSources(files, SOURCES, 'cost-data')
    expect((await importQuestions(detection, SOURCES)).map((q) => q.id)).toEqual([
      'alpha:one.a',
      'beta:two.b',
    ])
    const progress: string[] = []
    const stamped: string[] = []
    const packages = await readSources(
      detection.groups.map((g) => ({ sourceId: g.source.id, files: g.files })),
      {},
      SOURCES,
      {
        onProgress: (done, total, name) => progress.push(`${done}/${total} ${name}`),
        onPackage: (pkg, f) => stamped.push(`${pkg}<-${f.name}`),
      },
    )
    expect(packages).toEqual(['alpha:one.a', 'beta:two.b'])
    expect(progress).toEqual(['1/2 one.a', '2/2 two.b'])
    expect(stamped).toEqual(['alpha:one.a<-one.a', 'beta:two.b<-two.b'])
    await expect(loadSource('nope', SOURCES)).rejects.toThrow(/No import source/)
  })

  it('composes lists with unique ids; the takeoff list holds OST', async () => {
    expect(TAKEOFF_SOURCES.map((s) => [s.id, s.produces])).toContainEqual(['ost', 'takeoff'])
    const ost = await loadSource('ost', TAKEOFF_SOURCES)
    expect(ost.extensions).toEqual(['.mdb'])
    expect(composeSources(SOURCES.slice(0, 2), SOURCES.slice(2)).map((s) => s.id)).toEqual([
      'alpha',
      'beta',
      'takeoff',
    ])
    expect(() => composeSources(SOURCES, SOURCES)).toThrow(/Two import sources/)
  })

  it('names files with the same name by their path, then by number', () => {
    const named = uniqueImportFiles([
      { ...file('Tower.est'), path: '2018/Tower.est' },
      { ...file('Tower.est'), path: '2019/Tower.est' },
      file('Tower.est'),
    ])
    expect(named.map((f) => f.name)).toEqual(['Tower.est', '2019/Tower.est', 'Tower (2).est'])
  })
})
