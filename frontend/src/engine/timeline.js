import { transitionSettings, transitionTail } from './keyframes'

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
    .filter((track) => track.kind === 'audio' && track.enabled && !track.muted)
    .flatMap((track) => track.clips.filter((clip) => clip.enabled && isActive(clip, time)))

/** Audio sources at a time: audio tracks plus the audio of video clips. */
export const activeMediaAudioClips = (tracks, time) =>
  tracks
    .filter(
      (track) =>
        (track.kind === 'audio' || track.kind === 'video') && track.enabled && !track.muted
    )
    .flatMap((track) =>
      track.clips
        .filter(
          (clip) =>
            clip.enabled &&
            clip.asset_id &&
            (clip.kind === 'audio' || clip.kind === 'video') &&
            isActive(clip, time)
        )
        .map((clip) => ({ clip, track }))
    )

export const activeTextClips = (tracks, time) =>
  tracks
    .filter((track) => track.kind === 'text' && track.visible && track.enabled)
    .flatMap((track) => track.clips.filter((clip) => clip.enabled && isActive(clip, time)))

/** Visual layers at a time, bottom first, including transition tails. */
export const visualLayers = (tracks, time) => {
  const ordered = tracks
    .filter((track) => (track.kind === 'video' || track.kind === 'text') && track.visible && track.enabled)
    .sort(
      (a, b) =>
        (a.kind === 'video' ? 0 : 1) - (b.kind === 'video' ? 0 : 1) ||
        (a.position || 0) - (b.position || 0)
    )
  const layers = []
  for (const track of ordered) {
    const clips = track.clips
      .filter((clip) => clip.enabled)
      .sort((a, b) => a.start - b.start)
    clips.forEach((clip, index) => {
      const local = time - clip.start
      if (local >= 0 && local < clip.duration) {
        layers.push({ clip, track, local, frozen: false })
        return
      }
      const next = clips[index + 1]
      if (!next || !next.enabled) return
      const settings = transitionSettings(next)
      if (settings.type === 'none') return
      if (Math.abs(next.start - (clip.start + clip.duration)) > 0.05) return
      if (time >= next.start && time < next.start + Number(settings.duration)) {
        layers.push({
          clip,
          track,
          local: Math.max(0, clip.duration - 0.001),
          frozen: true,
        })
      }
    })
  }
  return layers
}

export const transitionTailFor = (clip, next) => transitionTail(clip, next)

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
  const rate = Math.max(1, Math.round(fps || 30))
  const safe = Math.max(0, seconds || 0)
  const totalFrames = Math.round(safe * rate)
  const f = totalFrames % rate
  const totalSeconds = Math.floor(totalFrames / rate)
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

export const projectRange = (project, tracks) => {
  const end = totalDuration(tracks)
  const start = Math.max(0, Math.min(project?.in_point || 0, end))
  const out = project?.out_point
  const stop = out == null ? end : Math.max(start + 0.05, Math.min(out, end))
  return { start, stop, duration: Math.max(0.05, stop - start) }
}
