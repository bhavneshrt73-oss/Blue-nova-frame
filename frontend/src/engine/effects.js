export const EFFECT_CATALOG = [
  { type: 'brightness', label: 'Brightness', min: 0, max: 2, step: 0.01, default: 1 },
  { type: 'contrast', label: 'Contrast', min: 0, max: 2, step: 0.01, default: 1 },
  { type: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.01, default: 1 },
  { type: 'blur', label: 'Gaussian blur', min: 0, max: 40, step: 0.5, default: 4 },
  { type: 'grayscale', label: 'Grayscale', min: 0, max: 1, step: 0.01, default: 1 },
  { type: 'sepia', label: 'Sepia', min: 0, max: 1, step: 0.01, default: 1 },
  { type: 'invert', label: 'Invert', min: 0, max: 1, step: 0.01, default: 1 },
  { type: 'hue', label: 'Hue rotate', min: -180, max: 180, step: 1, default: 30 },
  { type: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.01, default: 0.6 },
]

export const EFFECT_BY_TYPE = Object.fromEntries(
  EFFECT_CATALOG.map((effect) => [effect.type, effect])
)

export const effectDefaults = (type) => {
  const spec = EFFECT_BY_TYPE[type]
  return { value: spec ? spec.default : 1 }
}

export const effectsToCss = (effects) => {
  const filters = []
  for (const effect of effects || []) {
    if (!effect || effect.enabled === false) continue
    const value = Number(effect.params?.value ?? 1)
    switch (effect.type) {
      case 'brightness':
        filters.push(`brightness(${value})`)
        break
      case 'contrast':
        filters.push(`contrast(${value})`)
        break
      case 'saturation':
        filters.push(`saturate(${value})`)
        break
      case 'blur':
        filters.push(`blur(${value}px)`)
        break
      case 'grayscale':
        filters.push(`grayscale(${value})`)
        break
      case 'sepia':
        filters.push(`sepia(${value})`)
        break
      case 'invert':
        filters.push(`invert(${value})`)
        break
      case 'hue':
        filters.push(`hue-rotate(${value}deg)`)
        break
      default:
        break
    }
  }
  return filters.length ? filters.join(' ') : undefined
}

export const vignetteOpacity = (effects) => {
  const effect = (effects || []).find(
    (row) => row && row.enabled !== false && row.type === 'vignette'
  )
  return effect ? Number(effect.params?.value ?? 0) : 0
}
