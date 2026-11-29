import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Transport clock for the timeline. Advances the playhead with
 * requestAnimationFrame, honours the project in/out range and can loop it.
 */
export function usePlaybackEngine(total, { inPoint = 0, outPoint = null, loop = false } = {}) {
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const totalRef = useRef(total)
  const rangeRef = useRef({ inPoint, outPoint, loop })
  totalRef.current = total
  rangeRef.current = { inPoint, outPoint, loop }

  const bounds = useCallback(() => {
    const end = Math.min(totalRef.current, rangeRef.current.outPoint ?? totalRef.current)
    const start = Math.max(0, Math.min(rangeRef.current.inPoint || 0, end - 0.05))
    return { start, end }
  }, [])

  useEffect(() => {
    if (!playing) return undefined
    let raf = 0
    let last = performance.now()
    const tick = (now) => {
      const dt = (now - last) / 1000
      last = now
      const { end } = bounds()
      setPlayhead((prev) => Math.min(end, prev + dt))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, bounds])

  useEffect(() => {
    if (!playing) return
    const { start, end } = bounds()
    if (playhead >= end - 1e-4) {
      if (rangeRef.current.loop) setPlayhead(start)
      else {
        setPlayhead(end)
        setPlaying(false)
      }
    }
  }, [playhead, playing, bounds])

  const seek = useCallback(
    (time) => setPlayhead(Math.max(0, Math.min(totalRef.current, time))),
    []
  )

  const play = useCallback(() => {
    const { start, end } = bounds()
    setPlayhead((prev) => (prev >= end - 1e-4 || prev < start - 1e-4 ? start : prev))
    setPlaying(true)
  }, [bounds])

  const pause = useCallback(() => setPlaying(false), [])
  const toggle = useCallback(() => (playing ? pause() : play()), [playing, pause, play])

  return { playhead, playing, play, pause, toggle, seek }
}
