let context = null
const nodes = new WeakMap()

export const ensureAudioContext = () => {
  if (typeof window === 'undefined') return null
  if (!context) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext
    if (!AudioCtor) return null
    try {
      context = new AudioCtor()
    } catch {
      return null
    }
  }
  if (context.state === 'suspended') context.resume().catch(() => {})
  return context
}

const mediaNode = (element) => {
  if (!element) return null
  if (nodes.has(element)) return nodes.get(element)
  const ctx = ensureAudioContext()
  if (!ctx) return null
  try {
    const source = ctx.createMediaElementSource(element)
    const gain = ctx.createGain()
    source.connect(gain)
    let panner = null
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner()
      gain.connect(panner)
      panner.connect(ctx.destination)
    } else {
      gain.connect(ctx.destination)
    }
    const node = { source, gain, panner }
    nodes.set(element, node)
    return node
  } catch {
    return null
  }
}

/**
 * Route a media element through one gain + stereo panner. Falls back to the
 * element's own volume when Web Audio is unavailable.
 */
export const applyMediaAudio = (element, gainValue, panValue) => {
  if (!element) return
  const gain = Math.max(0, Math.min(4, Number(gainValue) || 0))
  const pan = Math.max(-1, Math.min(1, Number(panValue) || 0))
  const node = mediaNode(element)
  if (node) {
    element.volume = 1
    node.gain.gain.value = gain
    if (node.panner) node.panner.pan.value = pan
  } else {
    element.volume = Math.max(0, Math.min(1, gain))
  }
}

/** Disconnect a media element's graph when its layer unmounts. */
export const detachMedia = (element) => {
  const node = nodes.get(element)
  if (!node) return
  try {
    node.source.disconnect()
    node.gain.disconnect()
    if (node.panner) node.panner.disconnect()
  } catch {
    /* already disconnected */
  }
  nodes.delete(element)
}
