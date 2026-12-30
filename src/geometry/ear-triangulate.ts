/**
 * Fast pure-TypeScript polygon triangulation with holes (O(N log N) via doubly-linked circular
 * rings, Eberly horizontal-ray hole bridging, and Morton / Z-order spatial indexing for large
 * polygons). Pure and rendering-independent.
 */
import type { Point2 } from './vec2'

const INDEX_THRESHOLD = 80

interface RingNode {
  readonly point: Point2
  readonly x: number
  readonly y: number
  prev: RingNode
  next: RingNode
  morton: number
  prevZ: RingNode | null
  nextZ: RingNode | null
}

/** Twice the signed area of triangle `(a, b, c)`. Positive when counterclockwise. */
const orient = (a: Point2, b: Point2, c: Point2): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

/** Whether `p` lies inside or on the boundary of counterclockwise triangle `(a, b, c)`. */
const inCcwTriangle = (a: Point2, b: Point2, c: Point2, p: Point2): boolean =>
  orient(a, b, p) >= 0 && orient(b, c, p) >= 0 && orient(c, a, p) >= 0

/** Fast coordinate proximity check matching `EPS`. */
const sameCoord = (a: Point2, b: Point2, eps: number): boolean =>
  Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps

/** Twice the signed area of a closed polygon ring. Positive for CCW, negative for CW. */
function signedArea2(ring: readonly Point2[]): number {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j].x * ring[i].y - ring[i].x * ring[j].y
  }
  return sum
}

/** Builds a circular doubly-linked list from a deduplicated ring. */
function buildRing(points: readonly Point2[]): RingNode | null {
  const n = points.length
  if (n < 3) return null
  let first: RingNode | null = null
  let last: RingNode | null = null
  for (let i = 0; i < n; i += 1) {
    const pt = points[i]
    const node = {
      point: pt,
      x: pt.x,
      y: pt.y,
      prev: null as unknown as RingNode,
      next: null as unknown as RingNode,
      morton: 0,
      prevZ: null,
      nextZ: null,
    }
    if (!first) {
      first = node
      last = node
      node.prev = node
      node.next = node
    } else {
      node.prev = last!
      node.next = first
      last!.next = node
      first.prev = node
      last = node
    }
  }
  return first
}

/** Unlinks `node` from the circular ring and from the Morton chain if present. */
function unlinkNode(node: RingNode): void {
  node.prev.next = node.next
  node.next.prev = node.prev
  if (node.prevZ) node.prevZ.nextZ = node.nextZ
  if (node.nextZ) node.nextZ.prevZ = node.prevZ
  node.prevZ = null
  node.nextZ = null
}

/** Counts vertices in a circular ring. */
function ringLength(start: RingNode): number {
  let count = 0
  let p = start
  do {
    count += 1
    p = p.next
  } while (p !== start)
  return count
}

/**
 * Whether ray `v -> target` lies within the interior angular sector of CCW ring vertex `v`.
 * For a convex corner, `target` must be left of both incident edges; for a reflex corner, left of
 * at least one.
 */
function inInteriorSector(v: RingNode, target: Point2): boolean {
  const turnAtV = orient(v.prev, v, v.next)
  const leftPrev = orient(v.prev, v, target)
  const leftNext = orient(v, v.next, target)
  return turnAtV >= 0 ? leftPrev >= 0 && leftNext >= 0 : leftPrev >= 0 || leftNext >= 0
}

/** Whether the interior sector of `a` contains the interior sector of `b` at a shared vertex. */
function sectorContains(a: RingNode, b: RingNode): boolean {
  return orient(a.prev, a, b.prev) < 0 && orient(b.next, a, a.next) < 0
}

/** Removes consecutive duplicate points and collinear/zero-area spikes around the ring. */
function cleanRing(start: RingNode | null, eps: number, areaEps: number): RingNode | null {
  if (!start) return null
  let head = start
  let p = start
  let changed = true
  while (changed) {
    changed = false
    let stop = head
    p = head
    do {
      if (p.next === p || p.next.next === p) return null
      if (
        sameCoord(p, p.next, eps) ||
        (Math.abs(orient(p.prev, p, p.next)) <= areaEps &&
          !sameCoord(p.prev, p.next, eps) &&
          // Only drop collinear vertex if it lies on the segment between prev and next, or forms a spike.
          (p.x - p.prev.x) * (p.next.x - p.x) + (p.y - p.prev.y) * (p.next.y - p.y) >= 0)
      ) {
        const next = p.next
        unlinkNode(p)
        if (p === head) head = next
        if (p === stop) stop = next
        p = next
        changed = true
        if (p === p.next || p === p.next.next) return null
        continue
      }
      if (sameCoord(p.prev, p.next, eps)) {
        // Zero-width spike: remove `p` and `p.next`
        const after = p.next.next
        unlinkNode(p.next)
        unlinkNode(p)
        if (p === head || p.next === head) head = after
        stop = after
        p = after
        changed = true
        if (p === p.next || p === p.next.next) return null
        continue
      }
      p = p.next
    } while (p !== stop)
  }
  return head
}

/** Finds the leftmost vertex of a hole ring (minimum X, tie-break minimum Y). */
function leftmostVertex(hole: RingNode): RingNode {
  let best = hole
  let p = hole.next
  while (p !== hole) {
    if (p.x < best.x || (p.x === best.x && p.y < best.y)) best = p
    p = p.next
  }
  return best
}

/**
 * Eberly horizontal-ray bridge finder: casts a `-X` ray from hole's leftmost vertex `h` to find a
 * mutually visible vertex on `outer` in O(N) time.
 */
function findBridgeVertex(h: RingNode, outer: RingNode, eps: number): RingNode | null {
  const hx = h.x
  const hy = h.y
  let bestX = -Infinity
  let candidate: RingNode | null = null

  let p = outer
  do {
    const q = p.next
    // For a CCW outer ring, a `-X` ray from an interior point exits across a downward edge.
    if (hy <= p.y && hy >= q.y && p.y !== q.y) {
      const x = p.x + ((hy - p.y) * (q.x - p.x)) / (q.y - p.y)
      if (x <= hx + eps && x > bestX) {
        bestX = x
        if (Math.abs(hy - p.y) <= eps && Math.abs(x - p.x) <= eps) candidate = p
        else if (Math.abs(hy - q.y) <= eps && Math.abs(x - q.x) <= eps) candidate = q
        else candidate = p.x < q.x ? p : q
      } else if (x <= hx + eps && Math.abs(x - bestX) <= eps && candidate) {
        if (Math.abs(hy - p.y) <= eps && Math.abs(x - p.x) <= eps && inInteriorSector(p, h)) {
          candidate = p
        } else if (
          Math.abs(hy - q.y) <= eps &&
          Math.abs(x - q.x) <= eps &&
          inInteriorSector(q, h)
        ) {
          candidate = q
        }
      }
    }
    p = q
  } while (p !== outer)

  if (!candidate) return null

  // If the hole vertex touches the outer ring at `candidate`, pick the copy whose sector sees `h`.
  if (bestX >= hx - eps) {
    if (!inInteriorSector(candidate, h)) {
      let scan = candidate.next
      while (scan !== candidate) {
        if (sameCoord(scan, candidate, eps) && inInteriorSector(scan, h)) {
          candidate = scan
          break
        }
        scan = scan.next
      }
    }
    return candidate
  }

  // Check if any reflex vertex of `outer` lies inside triangle (H, M, candidate).
  // If so, the one with minimum angle from the `-X` ray is guaranteed visible from `h`.
  const stop = candidate
  const mx = bestX
  const hitPoint: Point2 = { x: mx, y: hy }
  const triA = h
  const triB = hy < candidate.y ? candidate : hitPoint
  const triC = hy < candidate.y ? hitPoint : candidate
  const minX = Math.min(candidate.x, mx)
  const minY = Math.min(candidate.y, hy)
  const maxY = Math.max(candidate.y, hy)

  let best: RingNode = candidate
  let bestTan = Infinity

  // Ensure `candidate` itself has the right sector if duplicated at a previous bridge.
  if (!inInteriorSector(best, h)) {
    let scan = best.next
    while (scan !== best) {
      if (sameCoord(scan, best, eps) && inInteriorSector(scan, h)) {
        best = scan
        break
      }
      scan = scan.next
    }
  }

  p = stop.next
  while (p !== stop) {
    if (
      p.x >= minX - eps &&
      p.x <= hx + eps &&
      p.y >= minY - eps &&
      p.y <= maxY + eps &&
      !sameCoord(p, h, eps) &&
      inCcwTriangle(triA, triB, triC, p) &&
      inInteriorSector(p, h)
    ) {
      const dx = hx - p.x
      const tan = dx > 0 ? Math.abs(hy - p.y) / dx : Infinity
      if (
        tan < bestTan ||
        (tan === bestTan &&
          (p.x > best.x || (p.x === best.x && sameCoord(p, best, eps) && sectorContains(p, best))))
      ) {
        // Only reflex or flat vertices (or the ray hit itself) can intrude into (H, M, candidate).
        if (orient(p.prev, p, p.next) <= 0 || sameCoord(p, candidate, eps)) {
          best = p
          bestTan = tan
        }
      }
    }
    p = p.next
  }

  return best
}

/** Splices a CW hole ring into the CCW outer ring by adding a pair of bridge edges `b <-> h`. */
function spliceBridge(b: RingNode, h: RingNode): RingNode {
  const bCopy: RingNode = {
    point: b.point,
    x: b.x,
    y: b.y,
    prev: null as unknown as RingNode,
    next: b.next,
    morton: 0,
    prevZ: null,
    nextZ: null,
  }
  const hCopy: RingNode = {
    point: h.point,
    x: h.x,
    y: h.y,
    prev: h.prev,
    next: bCopy,
    morton: 0,
    prevZ: null,
    nextZ: null,
  }
  bCopy.prev = hCopy
  b.next.prev = bCopy
  h.prev.next = hCopy

  b.next = h
  h.prev = b

  return bCopy
}

/** Bridges all CW holes into the CCW outer ring in left-to-right order. */
function bridgeAllHoles(
  outer: RingNode,
  holes: readonly Point2[][],
  eps: number,
  areaEps: number,
): RingNode | null {
  const queue: RingNode[] = []
  for (const hole of holes) {
    if (hole.length < 3) continue
    const area2 = signedArea2(hole)
    if (Math.abs(area2) <= areaEps) continue
    const cwHole = area2 > 0 ? [...hole].reverse() : hole
    const ring = buildRing(cwHole)
    if (ring) queue.push(leftmostVertex(ring))
  }
  if (!queue.length) return outer

  queue.sort((a, b) => a.x - b.x || a.y - b.y)

  let current: RingNode | null = outer
  for (const holeLeft of queue) {
    if (!current) return null
    const bridge = findBridgeVertex(holeLeft, current, eps)
    if (!bridge) continue
    const after = spliceBridge(bridge, holeLeft)
    // Remove zero-length edges at the bridge if the hole touched the outer ring.
    if (sameCoord(bridge, bridge.next, eps)) {
      const next = bridge.next
      unlinkNode(next)
    }
    if (sameCoord(after.prev, after, eps)) {
      const prev = after.prev
      if (prev === current) current = after
      unlinkNode(prev)
    }
  }
  return cleanRing(current, eps, areaEps)
}

/** Interleaves two 15-bit non-negative integers into a 30-bit Morton / Z-order code. */
function mortonCode(x: number, y: number, minX: number, minY: number, invSize: number): number {
  let ix = Math.floor((x - minX) * invSize)
  let iy = Math.floor((y - minY) * invSize)
  if (ix < 0) ix = 0
  else if (ix > 32767) ix = 32767
  if (iy < 0) iy = 0
  else if (iy > 32767) iy = 32767

  ix = (ix | (ix << 8)) & 0x00ff00ff
  ix = (ix | (ix << 4)) & 0x0f0f0f0f
  ix = (ix | (ix << 2)) & 0x33333333
  ix = (ix | (ix << 1)) & 0x55555555

  iy = (iy | (iy << 8)) & 0x00ff00ff
  iy = (iy | (iy << 4)) & 0x0f0f0f0f
  iy = (iy | (iy << 2)) & 0x33333333
  iy = (iy | (iy << 1)) & 0x55555555

  return ix | (iy << 1)
}

/** Bottom-up O(N log N) merge sort of a doubly-linked `prevZ`/`nextZ` chain by `morton`. */
function sortMortonList(head: RingNode | null): RingNode | null {
  let list = head
  let inSize = 1

  while (true) {
    let p = list
    list = null
    let tail: RingNode | null = null
    let numMerges = 0

    while (p) {
      numMerges += 1
      let q: RingNode | null = p
      let pSize = 0
      for (let i = 0; i < inSize; i += 1) {
        pSize += 1
        q = q.nextZ
        if (!q) break
      }
      let qSize = inSize

      while (pSize > 0 || (qSize > 0 && q)) {
        let e: RingNode
        if (pSize !== 0 && (qSize === 0 || !q || p!.morton <= q.morton)) {
          e = p!
          p = p!.nextZ
          pSize -= 1
        } else {
          e = q!
          q = q!.nextZ
          qSize -= 1
        }
        if (tail) tail.nextZ = e
        else list = e
        e.prevZ = tail
        tail = e
      }
      p = q
    }

    if (tail) tail.nextZ = null
    if (numMerges <= 1) return list
    inSize *= 2
  }
}

/** Assigns Morton codes and builds the sorted `prevZ`/`nextZ` doubly-linked chain. */
function indexRing(start: RingNode, minX: number, minY: number, invSize: number): void {
  let p = start
  do {
    p.morton = mortonCode(p.x, p.y, minX, minY, invSize)
    p.prevZ = p.prev
    p.nextZ = p.next
    p = p.next
  } while (p !== start)
  start.prevZ!.nextZ = null
  start.prevZ = null
  sortMortonList(start)
}

/** Checks whether candidate ear `(ear.prev, ear, ear.next)` is valid (linear scan for small rings). */
function isEarLinear(ear: RingNode, eps: number, areaEps: number): boolean {
  const a = ear.prev
  const b = ear
  const c = ear.next
  if (orient(a, b, c) <= areaEps) return false

  const minX = Math.min(a.x, b.x, c.x)
  const minY = Math.min(a.y, b.y, c.y)
  const maxX = Math.max(a.x, b.x, c.x)
  const maxY = Math.max(a.y, b.y, c.y)

  let p = c.next
  while (p !== a) {
    if (
      p.x >= minX &&
      p.x <= maxX &&
      p.y >= minY &&
      p.y <= maxY &&
      !sameCoord(p, a, eps) &&
      !sameCoord(p, b, eps) &&
      !sameCoord(p, c, eps) &&
      orient(p.prev, p, p.next) <= areaEps &&
      inCcwTriangle(a, b, c, p)
    ) {
      return false
    }
    p = p.next
  }
  return true
}

/** Checks whether candidate ear `(ear.prev, ear, ear.next)` is valid using the Morton index. */
function isEarIndexed(
  ear: RingNode,
  minX: number,
  minY: number,
  invSize: number,
  eps: number,
  areaEps: number,
): boolean {
  const a = ear.prev
  const b = ear
  const c = ear.next
  if (orient(a, b, c) <= areaEps) return false

  const triMinX = Math.min(a.x, b.x, c.x)
  const triMinY = Math.min(a.y, b.y, c.y)
  const triMaxX = Math.max(a.x, b.x, c.x)
  const triMaxY = Math.max(a.y, b.y, c.y)

  const minZ = mortonCode(triMinX, triMinY, minX, minY, invSize)
  const maxZ = mortonCode(triMaxX, triMaxY, minX, minY, invSize)

  let p = ear.prevZ
  let n = ear.nextZ

  while (p && p.morton >= minZ && n && n.morton <= maxZ) {
    if (
      p !== a &&
      p !== c &&
      p.x >= triMinX &&
      p.x <= triMaxX &&
      p.y >= triMinY &&
      p.y <= triMaxY &&
      !sameCoord(p, a, eps) &&
      !sameCoord(p, b, eps) &&
      !sameCoord(p, c, eps) &&
      orient(p.prev, p, p.next) <= areaEps &&
      inCcwTriangle(a, b, c, p)
    ) {
      return false
    }
    p = p.prevZ

    if (
      n !== a &&
      n !== c &&
      n.x >= triMinX &&
      n.x <= triMaxX &&
      n.y >= triMinY &&
      n.y <= triMaxY &&
      !sameCoord(n, a, eps) &&
      !sameCoord(n, b, eps) &&
      !sameCoord(n, c, eps) &&
      orient(n.prev, n, n.next) <= areaEps &&
      inCcwTriangle(a, b, c, n)
    ) {
      return false
    }
    n = n.nextZ
  }

  while (p && p.morton >= minZ) {
    if (
      p !== a &&
      p !== c &&
      p.x >= triMinX &&
      p.x <= triMaxX &&
      p.y >= triMinY &&
      p.y <= triMaxY &&
      !sameCoord(p, a, eps) &&
      !sameCoord(p, b, eps) &&
      !sameCoord(p, c, eps) &&
      orient(p.prev, p, p.next) <= areaEps &&
      inCcwTriangle(a, b, c, p)
    ) {
      return false
    }
    p = p.prevZ
  }

  while (n && n.morton <= maxZ) {
    if (
      n !== a &&
      n !== c &&
      n.x >= triMinX &&
      n.x <= triMaxX &&
      n.y >= triMinY &&
      n.y <= triMaxY &&
      !sameCoord(n, a, eps) &&
      !sameCoord(n, b, eps) &&
      !sameCoord(n, c, eps) &&
      orient(n.prev, n, n.next) <= areaEps &&
      inCcwTriangle(a, b, c, n)
    ) {
      return false
    }
    n = n.nextZ
  }

  return true
}

/** Whether segments `(a, b)` and `(c, d)` properly intersect (or overlap). */
function segmentsIntersect(a: Point2, b: Point2, c: Point2, d: Point2, eps: number): boolean {
  const o1 = Math.sign(orient(a, b, c))
  const o2 = Math.sign(orient(a, b, d))
  const o3 = Math.sign(orient(c, d, a))
  const o4 = Math.sign(orient(c, d, b))
  if (o1 !== o2 && o3 !== o4) return true
  if (o1 === 0 && onSegment(a, c, b, eps)) return true
  if (o2 === 0 && onSegment(a, d, b, eps)) return true
  if (o3 === 0 && onSegment(c, a, d, eps)) return true
  if (o4 === 0 && onSegment(c, b, d, eps)) return true
  return false
}

function onSegment(a: Point2, p: Point2, b: Point2, eps: number): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  )
}

/** Checks if the midpoint of diagonal `(a, b)` lies inside the ring (even-odd ray test). */
function midpointInsideRing(a: RingNode, b: RingNode): boolean {
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  let inside = false
  let p = a
  do {
    const q = p.next
    if (
      p.y > my !== q.y > my &&
      q.y !== p.y &&
      mx < ((q.x - p.x) * (my - p.y)) / (q.y - p.y) + p.x
    ) {
      inside = !inside
    }
    p = q
  } while (p !== a)
  return inside
}

/** Checks if diagonal `(a, b)` is valid for splitting a stuck polygon into two smaller rings. */
function isValidDiagonal(a: RingNode, b: RingNode, eps: number): boolean {
  if (
    a.next === b ||
    a.prev === b ||
    sameCoord(a, b, eps) ||
    !inInteriorSector(a, b) ||
    !inInteriorSector(b, a) ||
    !midpointInsideRing(a, b)
  ) {
    return false
  }
  let p = a
  do {
    const q = p.next
    if (
      p !== a &&
      p !== b &&
      q !== a &&
      q !== b &&
      !sameCoord(p, a, eps) &&
      !sameCoord(p, b, eps) &&
      !sameCoord(q, a, eps) &&
      !sameCoord(q, b, eps) &&
      segmentsIntersect(a, b, p, q, eps)
    ) {
      return false
    }
    p = q
  } while (p !== a)
  return true
}

/** Splits a ring along diagonal `(a, b)` and returns the entry node of the second half. */
function splitRing(a: RingNode, b: RingNode): RingNode {
  const aCopy: RingNode = {
    point: a.point,
    x: a.x,
    y: a.y,
    prev: null as unknown as RingNode,
    next: a.next,
    morton: 0,
    prevZ: null,
    nextZ: null,
  }
  const bCopy: RingNode = {
    point: b.point,
    x: b.x,
    y: b.y,
    prev: b.prev,
    next: aCopy,
    morton: 0,
    prevZ: null,
    nextZ: null,
  }
  aCopy.prev = bCopy
  a.next.prev = aCopy
  b.prev.next = bCopy

  a.next = b
  b.prev = a

  return bCopy
}

/** Attempts to resolve local 4-vertex self-intersections (`a-b` crossing `c-d`). */
function cureLocalIntersections(
  start: RingNode,
  triangles: Point2[][],
  eps: number,
  areaEps: number,
): RingNode {
  let p = start
  do {
    const a = p.prev
    const b = p.next.next
    if (
      !sameCoord(a, b, eps) &&
      segmentsIntersect(a, p, p.next, b, eps) &&
      inInteriorSector(a, b) &&
      inInteriorSector(b, a)
    ) {
      if (orient(a, p, b) > areaEps) {
        triangles.push([a.point, p.point, b.point])
      }
      unlinkNode(p)
      unlinkNode(p.next)
      p = b
      start = b
    }
    p = p.next
  } while (p !== start)
  return p
}

/** Main ear-clipping driver with multi-pass recovery for collinear, pinched, or complex rings. */
function clipRing(
  start: RingNode | null,
  triangles: Point2[][],
  minX: number,
  minY: number,
  invSize: number,
  eps: number,
  areaEps: number,
  pass: number,
): void {
  if (!start) return
  if (pass === 0 && invSize > 0) indexRing(start, minX, minY, invSize)

  let ear: RingNode = start
  let stop: RingNode = start

  while (ear.prev !== ear.next) {
    const prev = ear.prev
    const next = ear.next

    const valid =
      invSize > 0
        ? isEarIndexed(ear, minX, minY, invSize, eps, areaEps)
        : isEarLinear(ear, eps, areaEps)

    if (valid) {
      if (orient(prev, ear, next) > areaEps) {
        triangles.push([prev.point, ear.point, next.point])
      }
      unlinkNode(ear)
      // Advancing by 2 avoids long fan triangulations on curved boundaries.
      ear = next.next
      stop = next.next
      continue
    }

    ear = next

    if (ear === stop) {
      if (pass === 0) {
        const cleaned = cleanRing(ear, eps, areaEps)
        clipRing(cleaned, triangles, minX, minY, invSize, eps, areaEps, 1)
      } else if (pass === 1) {
        const cured = cureLocalIntersections(ear, triangles, eps, areaEps)
        const cleaned = cleanRing(cured, eps, areaEps)
        clipRing(cleaned, triangles, minX, minY, invSize, eps, areaEps, 2)
      } else if (pass === 2) {
        splitAndClip(ear, triangles, minX, minY, invSize, eps, areaEps)
      } else {
        // Final fallback for severely degenerate rings: clip any remaining convex corner.
        clipRemainingConvex(ear, triangles, areaEps)
      }
      return
    }
  }
}

/** Splits a stuck ring across a valid diagonal and triangulates each half. */
function splitAndClip(
  start: RingNode,
  triangles: Point2[][],
  minX: number,
  minY: number,
  invSize: number,
  eps: number,
  areaEps: number,
): void {
  let a = start
  do {
    let b = a.next.next
    while (b !== a.prev) {
      if (isValidDiagonal(a, b, eps)) {
        const other = splitRing(a, b)
        const left = cleanRing(a, eps, areaEps)
        const right = cleanRing(other, eps, areaEps)
        clipRing(left, triangles, minX, minY, invSize, eps, areaEps, 0)
        clipRing(right, triangles, minX, minY, invSize, eps, areaEps, 0)
        return
      }
      b = b.next
    }
    a = a.next
  } while (a !== start)

  // If no valid diagonal exists (e.g. self-intersecting input), drain convex corners safely.
  clipRemainingConvex(start, triangles, areaEps)
}

/** Safe termination fallback when a degenerate ring has no clean ear or diagonal. */
function clipRemainingConvex(start: RingNode, triangles: Point2[][], areaEps: number): void {
  let p = start
  let guard = ringLength(start) * 2
  while (p.prev !== p.next && guard > 0) {
    guard -= 1
    let cut: RingNode | null = null
    let scan = p
    do {
      if (orient(scan.prev, scan, scan.next) > areaEps) {
        cut = scan
        break
      }
      scan = scan.next
    } while (scan !== p)
    if (!cut) break
    triangles.push([cut.prev.point, cut.point, cut.next.point])
    const next = cut.next
    unlinkNode(cut)
    p = next
  }
}

/**
 * Triangulates a counterclockwise outer ring with zero or more clockwise holes into
 * counterclockwise triangles (`Point2[][]`).
 */
export function earTriangulate(
  outer: readonly Point2[],
  holes: readonly Point2[][],
  eps: number,
  areaEps: number,
): Point2[][] {
  if (outer.length < 3) return []
  const outerArea2 = signedArea2(outer)
  if (Math.abs(outerArea2) <= areaEps) return []
  const ccwOuter = outerArea2 < 0 ? [...outer].reverse() : outer

  // Fast path: single triangle with no holes.
  if (ccwOuter.length === 3 && holes.length === 0) {
    return orient(ccwOuter[0], ccwOuter[1], ccwOuter[2]) > areaEps
      ? [[ccwOuter[0], ccwOuter[1], ccwOuter[2]]]
      : []
  }

  let ring = buildRing(ccwOuter)
  if (!ring) return []

  if (holes.length > 0) {
    ring = bridgeAllHoles(ring, holes, eps, areaEps)
  } else {
    ring = cleanRing(ring, eps, areaEps)
  }
  if (!ring) return []

  const totalVertices = ringLength(ring)
  let minX = 0
  let minY = 0
  let invSize = 0

  if (totalVertices > INDEX_THRESHOLD) {
    minX = Infinity
    minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let p = ring
    do {
      if (p.x < minX) minX = p.x
      if (p.y < minY) minY = p.y
      if (p.x > maxX) maxX = p.x
      if (p.y > maxY) maxY = p.y
      p = p.next
    } while (p !== ring)
    const size = Math.max(maxX - minX, maxY - minY)
    invSize = size > 0 ? 32767 / size : 0
  }

  const triangles: Point2[][] = []
  clipRing(ring, triangles, minX, minY, invSize, eps, areaEps, 0)
  return triangles
}
