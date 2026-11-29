export const clipEnd = (clip) => clip.start + clip.duration

export const allClips = (tracks) => tracks.flatMap((track) => track.clips)

export const totalDuration = (tracks) => {
  const ends = allClips(tracks).map(clipEnd)
  return Math.max(1, ...ends, 1)
}

export const isActive = (clip, time) => time >= clip.start - 1e-6 && time < clipEnd(clip) - 1e-6

// Topmost video clip at a given time: higher track position wins.
export const topVideoClip = (tracks, time) => {
  const ordered = tracks
    .filter((track) => track.kind === 'video')
    .sort((a, b) => (a.position || 0) - (b.position || 0))
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const clip = ordered[i].clips.find((c) => isActive(c, time))
    if (clip) return clip
  }
  return null
}

export const activeAudioClips = (tracks, time) =>
  tracks
    .filter((track) => track.kind === 'audio')
    .flatMap((track) => track.clips.filter((clip) => isActive(clip, time)))

export const activeTextClips = (tracks, time) =>
  tracks
    .filter((track) => track.kind === 'text')
    .flatMap((track) => track.clips.filter((clip) => isActive(clip, time)))

// Timeline row order: video (top layer first), then text, then audio.
export const displayTracks = (tracks) => {
  const rank = (kind) => (kind === 'video' ? 0 : kind === 'text' ? 1 : 2)
  return [...tracks].sort(
    (a, b) => rank(a.kind) - rank(b.kind) || (b.position || 0) - (a.position || 0)
  )
}

export const defaultClipDuration = (asset) => {
  if (!asset) return 4
  if (asset.kind === 'image') return 5
  return Math.max(0.5, asset.duration || 4)
}

// First free slot on a track at/after the requested time.
export const freeStart = (track, desired, duration) => {
  let start = Math.max(0, desired)
  const sorted = [...(track?.clips || [])].sort((a, b) => a.start - b.start)
  let moved = true
  while (moved) {
    moved = false
    for (const clip of sorted) {
      if (start < clipEnd(clip) - 1e-4 && start + duration > clip.start + 1e-4) {
        start = clipEnd(clip)
        moved = true
      }
    }
  }
  return start
}

export const formatTimecode = (seconds, fps = 30) => {
  const safe = Math.max(0, seconds || 0)
  const totalFrames = Math.round(safe * fps)
  const f = totalFrames % Math.round(fps)
  const totalSeconds = Math.floor(totalFrames / Math.round(fps))
  const s = totalSeconds % 60
  const m = Math.floor(totalSeconds / 60) % 60
  const h = Math.floor(totalSeconds / 3600)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}`
}

export const formatShort = (seconds) => {
  const safe = Math.max(0, seconds || 0)
  const m = Math.floor(safe / 60)
  const s = (safe % 60).toFixed(1)
  return `${m}:${s.padStart(4, '0')}`
}
