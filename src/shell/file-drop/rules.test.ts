import { afterEach, describe, expect, it } from 'vitest'
import { setFeatureFlag } from '../../config/feature-flags'
import { sourceExtensions } from '../../import/registry'
import { TAKEOFF_SOURCES } from '../../import/takeoff-sources'
import {
  assignDrop,
  carriesFiles,
  DragDepth,
  dragMayFit,
  dropCardText,
  droppedFilePath,
  fileDropKind,
  guessDrag,
  guessOfFiles,
  leavesWindow,
  listNames,
  openLabel,
  refusedMessage,
  TAKEOFF_PROJECT_EXTENSIONS,
} from './rules'

afterEach(() => setFeatureFlag('ifcImport', undefined))

const file = (name: string, type = '') => ({ name, type })

describe('file kinds', () => {
  it('reads .auxx, PDFs and images by name, then by type', () => {
    expect(fileDropKind(file('Garage.AUXX', 'application/zip'))).toBe('auxx')
    expect(fileDropKind(file('Office.RTE'))).toBe('rvt')
    expect(fileDropKind(file('A-101.pdf'))).toBe('pdf')
    expect(fileDropKind(file('scan', 'application/pdf'))).toBe('pdf')
    expect(fileDropKind(file('photo.HEIC'))).toBe('image')
    expect(fileDropKind(file('plan', 'image/png'))).toBe('image')
    expect(fileDropKind(file('report.docx', 'application/msword'))).toBeNull()
    // A text file only by name: the targets that take it pair it with a Revit family (DFE2).
    expect(fileDropKind(file('notes.txt', 'text/plain'))).toBe('txt')
    expect(fileDropKind(file('notes', 'text/plain'))).toBeNull()
  })

  it("reads takeoff projects by the takeoff sources' extensions", () => {
    expect([...TAKEOFF_PROJECT_EXTENSIONS].sort()).toEqual(sourceExtensions(TAKEOFF_SOURCES).sort())
    expect(fileDropKind(file('Block 12E - OST.MDB'))).toBe('takeoff')
    expect(fileDropKind(file('bid.mdb', 'application/x-msaccess'))).toBe('takeoff')
    expect(guessDrag(['application/x-msaccess', ''])).toEqual(['takeoff', 'unknown'])
    expect(dragMayFit(['takeoff'], ['unknown'])).toBe(true)
    // Browsers list a Revit project with no type while dragging.
    expect(dragMayFit(['rvt'], ['unknown'])).toBe(true)
    expect(dragMayFit(['pdf', 'image'], ['unknown'])).toBe(false)
    expect(dragMayFit(['pdf'], ['takeoff'])).toBe(false)
    expect(openLabel(['takeoff'])).toBe('Import takeoff project')
    const split = assignDrop([file('bid.mdb'), file('A.pdf')], [], { accepts: ['pdf', 'takeoff'] })
    expect(split.fallback.map((entry) => entry.name)).toEqual(['bid.mdb', 'A.pdf'])
  })

  it('takes only drags that carry files', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['application/x-auxx-presentation'])).toBe(false)
    expect(carriesFiles(undefined)).toBe(false)
  })
})

describe('guesses while dragging', () => {
  it('guesses from MIME types: an .auxx reads as no type or a zip', () => {
    expect(
      guessDrag(['application/pdf', 'image/jpeg', '', 'application/zip', 'text/plain']),
    ).toEqual(['pdf', 'image', 'unknown', 'unknown', 'other'])
  })

  it('reads the Auxx types as an .auxx: the desktop app declares application/x-auxx on macOS', () => {
    expect(guessDrag(['application/x-auxx', 'application/vnd.auxx.design+zip'])).toEqual([
      'auxx',
      'auxx',
    ])
    expect(dragMayFit(['auxx', 'pdf'], guessDrag(['application/x-auxx']))).toBe(true)
    expect(dragMayFit(['pdf'], guessDrag(['application/x-auxx']))).toBe(false)
  })

  it('a target may take a drag with an item of its kinds; unknown items only where .auxx is taken', () => {
    expect(dragMayFit(['pdf', 'image'], guessDrag(['application/pdf']))).toBe(true)
    expect(dragMayFit(['image'], guessDrag(['application/pdf']))).toBe(false)
    expect(dragMayFit(['pdf'], guessDrag(['']))).toBe(false)
    expect(dragMayFit(['auxx'], guessDrag(['']))).toBe(true)
    expect(dragMayFit(['auxx', 'pdf', 'image'], guessDrag(['text/plain']))).toBe(false)
    // A browser that lists no items: the drop decides.
    expect(dragMayFit(['pdf'], [])).toBe(true)
  })

  it('labels the overlay as precisely as the types allow', () => {
    expect(openLabel(guessDrag(['application/pdf']))).toBe('Open PDF')
    expect(openLabel(guessDrag(['application/pdf', 'application/pdf']))).toBe('Open 2 PDFs')
    expect(openLabel(guessDrag(['image/png']), 'Add as underlay')).toBe('Add as underlay')
    expect(openLabel(guessDrag(['', 'application/pdf', 'image/png']))).toBe('Open 3 files')
    expect(openLabel(guessDrag(['']))).toBe('Open file')
    expect(dropCardText('Open PDF')).toBe('Drop to open PDF')
    expect(dropCardText('Drop for options')).toBe('Drop for options')
    expect(dropCardText("Can't open this file here")).toBe("Can't open this file here")
  })
})

describe('splitting a drop', () => {
  const canvas = { accepts: ['pdf', 'image'] as const }
  const pages = { accepts: ['image'] as const }
  const app = { accepts: ['auxx', 'pdf', 'image'] as const }

  it('the innermost target that takes a kind wins; the app takes the rest; others are refused', () => {
    const files = [
      file('A-101.pdf'),
      file('photo.png'),
      file('Garage.auxx'),
      file('report.docx'),
      file('notes.txt'),
    ]
    const assigned = assignDrop(files, [pages, canvas], app)
    expect(assigned.byTarget.map((taken) => taken.map((f) => f.name))).toEqual([
      ['photo.png'],
      ['A-101.pdf'],
    ])
    expect(assigned.fallback.map((f) => f.name)).toEqual(['Garage.auxx'])
    expect(assigned.refused.map((f) => f.name)).toEqual(['report.docx', 'notes.txt'])
    expect(refusedMessage(assigned.refused)).toBe("Can't open report.docx and notes.txt")
  })

  it('without an app default (a modal dialog), what no target takes is refused', () => {
    const assigned = assignDrop([file('A-101.pdf'), file('photo.png')], [pages], null)
    expect(assigned.byTarget[0].map((f) => f.name)).toEqual(['photo.png'])
    expect(assigned.refused.map((f) => f.name)).toEqual(['A-101.pdf'])
  })

  it("names a refusing target's reason, read from the dropped files' kinds", () => {
    expect(refusedMessage([file('photo.png')], 'Drop PDFs to add them as drawings')).toBe(
      "Can't open photo.png: Drop PDFs to add them as drawings",
    )
    expect(guessOfFiles([file('Tower.mdb'), file('photo.png'), file('notes.txt')])).toEqual([
      'takeoff',
      'image',
      'txt',
    ])
  })

  it('names lists as prose', () => {
    expect(listNames(['a'])).toBe('a')
    expect(listNames(['a', 'b', 'c'])).toBe('a, b and c')
  })
})

describe('the enter/leave count', () => {
  it('stays over the window while more elements were entered than left', () => {
    const depth = new DragDepth()
    expect(depth.enter()).toBe(true)
    expect(depth.enter()).toBe(false)
    expect(depth.leave()).toBe(false)
    expect(depth.active).toBe(true)
    expect(depth.leave()).toBe(true)
    expect(depth.active).toBe(false)
    // A leave with nothing entered does not end anything.
    expect(depth.leave()).toBe(false)
  })

  it('a leave out of the window ends the drag at once', () => {
    const depth = new DragDepth()
    depth.enter()
    depth.enter()
    depth.enter()
    expect(depth.leave(true)).toBe(true)
    expect(depth.enter()).toBe(true)
    depth.reset()
    expect(depth.active).toBe(false)
  })

  it('a leave with no element next and the point outside leaves the window', () => {
    expect(leavesWindow({ clientX: 0, clientY: 300, relatedTarget: null }, 800, 600)).toBe(true)
    expect(leavesWindow({ clientX: 400, clientY: 300, relatedTarget: null }, 800, 600)).toBe(false)
    expect(leavesWindow({ clientX: 0, clientY: 300, relatedTarget: {} }, 800, 600)).toBe(false)
  })

  it('reads a CSV of survey points as a points file (site-and-toposolid.md TS12)', () => {
    expect(fileDropKind({ name: 'site survey.CSV', type: '' })).toBe('csv')
    expect(fileDropKind({ name: 'points', type: 'text/csv' })).toBe('csv')
    expect(guessDrag(['text/csv'])).toEqual(['csv'])
    expect(dragMayFit(['pdf', 'image'], ['csv'])).toBe(false)
  })
})

describe('IFC files', () => {
  it('are a kind of their own only while the import is on, listed with no type in a drag', () => {
    const names = ['Tower.IFC', 'tower.ifczip']
    setFeatureFlag('ifcImport', false)
    for (const name of names) expect(fileDropKind(file(name)), name).toBeNull()
    setFeatureFlag('ifcImport', true)
    for (const name of names) expect(fileDropKind(file(name)), name).toBe('ifc')
    expect(fileDropKind(file('tower.ifcxml'))).toBeNull()
    expect(dragMayFit(['ifc'], guessDrag(['']))).toBe(true)
  })
})

describe('AutoCAD drawings', () => {
  it('reads a .dwg by its name, and by its types before images', () => {
    expect(fileDropKind(file('Site Plan.DWG'))).toBe('dwg')
    expect(fileDropKind(file('plan.dwg', 'application/octet-stream'))).toBe('dwg')
    // Some systems type a drawing as an image: it is still no image to the apps.
    expect(fileDropKind(file('plan.dwg', 'image/vnd.dwg'))).toBe('dwg')
    expect(fileDropKind(file('download', 'image/vnd.dwg'))).toBe('dwg')
    expect(fileDropKind(file('plan.dxf'))).toBeNull()
  })

  it('a drag of a drawing may fit only a target that takes drawings', () => {
    expect(guessDrag(['image/vnd.dwg'])).toEqual(['dwg'])
    expect(dragMayFit(['dwg'], guessDrag(['image/vnd.dwg']))).toBe(true)
    expect(dragMayFit(['image'], guessDrag(['image/vnd.dwg']))).toBe(false)
    // Most systems give a .dwg no type while dragging.
    expect(dragMayFit(['dwg'], guessDrag(['']))).toBe(true)
  })

  it('goes to the target that takes drawings, else is refused', () => {
    const drop = [file('plan.dwg'), file('scan.png', 'image/png')]
    const split = assignDrop(drop, [{ accepts: ['dwg'] }], { accepts: ['image'] })
    expect(split.byTarget[0].map((f) => f.name)).toEqual(['plan.dwg'])
    expect(split.fallback.map((f) => f.name)).toEqual(['scan.png'])
    expect(assignDrop([file('plan.dwg')], [], { accepts: ['image', 'pdf'] }).refused).toHaveLength(
      1,
    )
  })
})

describe('paths within a drop', () => {
  it('reads a dropped folder file by its path, a picked folder file by its relative path', () => {
    expect(droppedFilePath({ ...file('base.dwg'), path: '/Site/xrefs/base.dwg' })).toBe(
      'Site/xrefs/base.dwg',
    )
    expect(droppedFilePath({ ...file('base.dwg'), webkitRelativePath: 'Site\\base.dwg' })).toBe(
      'Site/base.dwg',
    )
    // A file by itself, and an empty relative path (an ordinary picker's file).
    expect(droppedFilePath(file('plan.dwg'))).toBe('plan.dwg')
    expect(droppedFilePath({ ...file('plan.dwg'), webkitRelativePath: '' })).toBe('plan.dwg')
  })

  it('does not take a path on a disk for a place in the drop', () => {
    expect(droppedFilePath({ ...file('plan.dwg'), path: 'C:\\Jobs\\plan.dwg' })).toBe('plan.dwg')
    expect(droppedFilePath({ ...file('plan.dwg'), path: '\\\\server\\plan.dwg' })).toBe('plan.dwg')
  })
})
