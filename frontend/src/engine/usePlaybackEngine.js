import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Transport clock for the timeline. Advances the playhead with
 * requestAnimationFrame while playing and clamps at the timeline end.
 */
export function usePlaybackEngine(total) {
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const totalRef = useRef(total)
  totalRef.current = total

  useEffect(() => {
    if (!playing) return undefined
    let raf = 0
    let last = performance.now()
    const tick = (now) => {
      const dt = (now - last) / 1000
      last = now
      setPlayhead((prev) => Math.min(totalRef.current, prev + dt))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  useEffect(() => {
    if (playing && playhead >= total - 1e-4) setPlaying(false)
  }, [playhead, playing, total])

  const seek = useCallback(
    (time) => setPlayhead(Math.max(0, Math.min(totalRef.current, time))),
    []
  )

  const play = useCallback(() => {
    setPlayhead((prev) => (prev >= totalRef.current - 1e-4 ? 0 : prev))
    setPlaying(true)
  }, [])

  const pause = useCallback(() => setPlaying(false), [])
  const toggle = useCallback(() => (playing ? pause() : play()), [playing, pause, play])

  return { playhead, playing, play, pause, toggle, seek }
}
