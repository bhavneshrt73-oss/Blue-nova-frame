import { clipEnd } from './timeline'

/** Every time a dragged edge can align to: clip edges, playhead, markers, range. */
export const collectSnapTargets = ({
  tracks = [],
  playhead = 0,
  markers = [],
  inPoint = 0,
  outPoint = null,
  excludeClipId = null,
  total = 0,
}) => {
  const targets = [0, playhead, inPoint, total]
  if (outPoint != null) targets.push(outPoint)
  for (const marker of markers) targets.push(marker.time)
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.id === excludeClipId) continue
      targets.push(clip.start, clipEnd(clip))
    }
  }
  return targets.filter((value) => Number.isFinite(value))
}

export const nearestTarget = (value, targets, tolerance) => {
  let best = null
  let bestDistance = Infinity
  for (const target of targets) {
    const distance = Math.abs(target - value)
    if (distance <= tolerance && distance < bestDistance) {
      best = target
      bestDistance = distance
    }
  }
  return best
}

/** Snap a moving clip by either edge; returns the adjusted start and guide time. */
export const snapMove = (start, duration, targets, pps, thresholdPx = 9) => {
  if (!pps) return { start, guide: null }
  const tolerance = thresholdPx / pps
  const startTarget = nearestTarget(start, targets, tolerance)
  const endTarget = nearestTarget(start + duration, targets, tolerance)
  const startDistance = startTarget == null ? Infinity : Math.abs(startTarget - start)
  const endDistance = endTarget == null ? Infinity : Math.abs(endTarget - (start + duration))
  if (startTarget != null && startDistance <= endDistance) {
    return { start: startTarget, guide: startTarget }
  }
  if (endTarget != null) {
    return { start: endTarget - duration, guide: endTarget }
  }
  return { start, guide: null }
}

/** Snap one moving edge (trim in/out) to the nearest target. */
export const snapEdge = (value, targets, pps, thresholdPx = 9) => {
  if (!pps) return { value, guide: null }
  const target = nearestTarget(value, targets, thresholdPx / pps)
  return target == null ? { value, guide: null } : { value: target, guide: target }
}
