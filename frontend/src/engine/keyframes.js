export const DEFAULT_TRANSFORM = {
  positionX: 0,
  positionY: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
}

export const DEFAULT_TRANSITION = { type: 'none', duration: 0.5, easing: 'none' }

export const ANIMATABLE = [
  'opacity',
  'positionX',
  'positionY',
  'scaleX',
  'scaleY',
  'rotation',
  'volume',
]

export const ANIMATABLE_LABELS = {
  opacity: 'Opacity',
  positionX: 'Position X',
  positionY: 'Position Y',
  scaleX: 'Scale X',
  scaleY: 'Scale Y',
  rotation: 'Rotation',
  volume: 'Volume',
}

export const TRANSITION_TYPES = [
  'none',
  'dissolve',
  'fade',
  'wipeleft',
  'wiperight',
  'slideleft',
  'slideright',
]

export const TRANSITION_LABELS = {
  none: 'None',
  dissolve: 'Cross dissolve',
  fade: 'Fade from black',
  wipeleft: 'Wipe left',
  wiperight: 'Wipe right',
  slideleft: 'Slide left',
  slideright: 'Slide right',
}

export const EASINGS = ['none', 'ease-in', 'ease-out', 'ease-in-out']
export const INTERPOLATIONS = ['linear', 'hold']

export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'softlight',
  'hardlight',
  'difference',
  'addition',
  'darken',
  'lighten',
]

export const CSS_BLEND = {
  normal: 'normal',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  softlight: 'soft-light',
  hardlight: 'hard-light',
  difference: 'difference',
  addition: 'plus-lighter',
  darken: 'darken',
  lighten: 'lighten',
}

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

export const ease = (u, easing) => {
  const value = clamp(u, 0, 1)
  if (easing === 'ease-in') return value * value
  if (easing === 'ease-out') return 1 - (1 - value) * (1 - value)
  if (easing === 'ease-in-out') return value * value * (3 - 2 * value)
  return value
}

const sortedRows = (keyframes, prop) =>
  [...((keyframes || {})[prop] || [])]
    .map((row) => ({
      time: Number(row.time),
      value: Number(row.value),
      interpolation: row.interpolation || 'linear',
      easing: row.easing || 'none',
    }))
    .filter((row) => Number.isFinite(row.time) && Number.isFinite(row.value))
    .sort((a, b) => a.time - b.time)

export const evaluateKeyframes = (keyframes, prop, time, fallback) => {
  const rows = sortedRows(keyframes, prop)
  if (!rows.length) return Number(fallback)
  if (time <= rows[0].time) return rows[0].value
  if (time >= rows[rows.length - 1].time) return rows[rows.length - 1].value
  for (let i = 0; i < rows.length - 1; i += 1) {
    const left = rows[i]
    const right = rows[i + 1]
    if (time < left.time || time > right.time) continue
    const span = right.time - left.time
    if (span <= 1e-9 || left.interpolation === 'hold') return left.value
    const u = ease((time - left.time) / span, left.easing)
    return left.value + (right.value - left.value) * u
  }
  return rows[rows.length - 1].value
}

export const clipLocalTime = (clip, time) =>
  clamp(time - clip.start, 0, clip.duration)

export const clipSourceTime = (clip, time) => {
  const local = clipLocalTime(clip, time)
  const speed = Math.max(0.05, clip.speed || 1)
  const inPoint = Math.max(0, clip.in_point || 0)
  if (clip.reverse) return inPoint + (clip.duration - local) * speed
  return inPoint + local * speed
}

export const evaluateTransform = (clip, time) => {
  const base = { ...DEFAULT_TRANSFORM, ...(clip.transform || {}) }
  const local = clipLocalTime(clip, time)
  const result = {}
  Object.keys(DEFAULT_TRANSFORM).forEach((key) => {
    result[key] = evaluateKeyframes(clip.keyframes, key, local, base[key])
  })
  return result
}

export const transitionSettings = (clip) => ({
  ...DEFAULT_TRANSITION,
  ...(clip.transition || {}),
})

export const transitionProgress = (clip, time) => {
  const settings = transitionSettings(clip)
  const duration = Number(settings.duration) || 0
  if (settings.type === 'none' || duration <= 0) return 1
  const local = clipLocalTime(clip, time)
  return ease(clamp(local / duration, 0, 1), settings.easing)
}

export const clipFadeGain = (clip, time) => {
  const local = clipLocalTime(clip, time)
  const duration = Math.max(0, clip.duration)
  const fadeIn = Math.max(0, clip.fade_in || 0)
  const fadeOut = Math.max(0, clip.fade_out || 0)
  let gain = 1
  if (fadeIn > 0 && local < fadeIn) gain *= clamp(local / fadeIn, 0, 1)
  if (fadeOut > 0 && local > duration - fadeOut) {
    gain *= clamp((duration - local) / fadeOut, 0, 1)
  }
  return gain
}

export const clipVolume = (clip, time) => {
  const local = clipLocalTime(clip, time)
  const base = clip.volume ?? 1
  const animated = evaluateKeyframes(clip.keyframes, 'volume', local, base)
  return Math.max(0, animated) * clipFadeGain(clip, time)
}

export const hasSolo = (tracks) =>
  tracks.some((track) => track.kind === 'audio' && track.solo)

export const trackGain = (track, anySolo) => {
  if (!track.enabled || track.muted) return 0
  if (anySolo && !track.solo) return 0
  return Math.max(0, track.volume ?? 1)
}

export const layerAlpha = (clip, track, time) => {
  const transform = evaluateTransform(clip, time)
  let alpha = transform.opacity * (track.opacity ?? 1)
  const settings = transitionSettings(clip)
  if (
    (settings.type === 'dissolve' || settings.type === 'fade') &&
    Number(settings.duration) > 0
  ) {
    alpha *= transitionProgress(clip, time)
  }
  return clamp(alpha, 0, 1)
}

export const layerTransform = (clip, track, time) => {
  const transform = evaluateTransform(clip, time)
  const settings = transitionSettings(clip)
  let slide = 0
  if (settings.type === 'slideleft' || settings.type === 'slideright') {
    const progress = transitionProgress(clip, time)
    slide = (settings.type === 'slideleft' ? -1 : 1) * (1 - progress) * 100
  }
  const x = transform.positionX * 100 + slide
  const y = transform.positionY * 100
  return `translate(${x}%, ${y}%) scale(${transform.scaleX}, ${transform.scaleY}) rotate(${transform.rotation}deg)`
}

export const layerClipPath = (clip, time) => {
  const settings = transitionSettings(clip)
  if (Number(settings.duration) <= 0) return undefined
  const progress = transitionProgress(clip, time)
  if (settings.type === 'wipeleft') return `inset(0 ${(1 - progress) * 100}% 0 0)`
  if (settings.type === 'wiperight') return `inset(0 0 0 ${(1 - progress) * 100}%)`
  return undefined
}

export const transitionTail = (clip, next) => {
  if (!next) return 0
  const settings = transitionSettings(next)
  if (settings.type === 'none' || Number(settings.duration) <= 0) return 0
  if (Math.abs(next.start - (clip.start + clip.duration)) > 0.05) return 0
  return Math.min(Number(settings.duration), next.duration)
}
