import {
  type BufferGeometry,
  Float32BufferAttribute,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
} from 'three'

/**
 * Set explicit start/end distances for each independent segment. Distances are cumulative
 * inside the source polyline and restart at its boundary, so batching preserves dash phase.
 * Works with both widened LineSegmentsGeometry and native hairline BufferGeometry.
 */
export function setSegmentLineDistances(
  geometry: BufferGeometry,
  distances: readonly number[],
): void {
  const starts = geometry.getAttribute('instanceStart')
  const expected = starts ? starts.count * 2 : geometry.getAttribute('position').count
  if (distances.length !== expected || distances.length % 2 !== 0) {
    throw new RangeError('Segment line distances require one start/end pair per segment')
  }
  for (let i = 0; i < distances.length; i += 2) {
    const start = distances[i],
      end = distances[i + 1]
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
      throw new RangeError('Segment line distances must be finite and increase within each segment')
    }
  }
  if (starts) {
    const buffer = new InstancedInterleavedBuffer(new Float32Array(distances), 2, 1)
    geometry.setAttribute('instanceDistanceStart', new InterleavedBufferAttribute(buffer, 1, 0))
    geometry.setAttribute('instanceDistanceEnd', new InterleavedBufferAttribute(buffer, 1, 1))
  } else {
    geometry.setAttribute('lineDistance', new Float32BufferAttribute(distances, 1))
  }
}
