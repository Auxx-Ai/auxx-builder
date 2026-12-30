import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assignDrop, dragMayFit } from '../../../shell/file-drop/rules'
import {
  type ExtraFileDrops,
  registerExtraFileDrops,
} from '../../../shell/ui/file-drop/extra-drops'
import { projectHomeDropTarget } from '../../../ui/project-home-drop'
import { createFileDropDefault } from './file-drop-default'

const file = (name: string) => new File([new Uint8Array(1)], name)
const at = { clientX: 1, clientY: 2, target: null }

/** The PDF app's default and Project home, as they are built after a registration. */
function places() {
  const openFiles = vi.fn()
  const drop = vi.fn()
  return {
    app: createFileDropDefault({ documentFiles: undefined, openTakeoffImport: vi.fn(), openFiles }),
    home: projectHomeDropTarget({ projectId: 'p1', name: 'Tower', showMenu: vi.fn(), drop }),
    openFiles,
    drop,
  }
}

describe('the extra dropped file kinds', () => {
  beforeEach(() => registerExtraFileDrops(null))

  it('are refused where nothing is registered', () => {
    const { app, home } = places()
    const files = ['a.rvt', 'b.rfa', 'c.dwg'].map(file)
    for (const target of [app, home]) {
      expect(assignDrop(files, [], target).refused).toEqual(files)
      expect(dragMayFit(target.accepts, ['dwg'])).toBe(false)
    }
  })

  it('go to what is registered, and the other files to the place', () => {
    const taken: string[] = []
    const take = {
      kinds: ['dwg'] as const,
      label: () => null,
      drop: (files: File[]) => {
        taken.push(...files.filter((one) => one.name.endsWith('.dwg')).map((one) => one.name))
        return files.filter((one) => !one.name.endsWith('.dwg'))
      },
    }
    registerExtraFileDrops({ app: take, project: take } satisfies ExtraFileDrops)
    const { app, home, openFiles, drop } = places()
    const image = file('photo.png')
    app.onDrop([file('site.dwg'), image], at)
    home.onDrop([file('grid.dwg'), image], at)
    expect(taken).toEqual(['site.dwg', 'grid.dwg'])
    expect(openFiles).toHaveBeenCalledWith([image])
    expect(drop).toHaveBeenCalledWith([image])
  })
})
