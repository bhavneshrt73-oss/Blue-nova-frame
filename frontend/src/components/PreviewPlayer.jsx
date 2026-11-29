import { useEffect, useMemo, useRef } from 'react'
import { activeAudioClips, activeTextClips, formatTimecode, topVideoClip } from '../engine/timeline'

function AudioLayer({ clip, playhead, playing }) {
  const ref = useRef(null)
  const speed = clip.speed || 1
  const expected = clip.in_point + (playhead - clip.start) * speed
  const desired = useRef(expected)
  desired.current = expected

  useEffect(() => {
    const node = ref.current
    if (!node) return
    node.playbackRate = speed
    node.volume = Math.max(0, Math.min(1, clip.volume ?? 1))
    try {
      node.currentTime = Math.max(0, expected)
    } catch {
      /* metadata not ready yet */
    }
    if (playing) node.play().catch(() => {})
  }, [clip.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (playing) node.play().catch(() => {})
    else node.pause()
  }, [playing, clip.id])

  useEffect(() => {
    const node = ref.current
    if (!node || playing) return
    try {
      node.currentTime = Math.max(0, expected)
    } catch {
      /* ignore */
    }
  }, [playhead, playing, clip.id]) // eslint-disable-line react-hooks/exhaustive-deps

  return <audio ref={ref} src={`/media/${clip.asset_id}`} preload="auto" />
}

export default function PreviewPlayer({ project, tracks, playhead, playing, total, onToggle, onSeek }) {
  const videoRef = useRef(null)
  const active = useMemo(() => topVideoClip(tracks, playhead), [tracks, playhead])
  const videoClip = active && active.kind === 'video' ? active : null
  const imageClip = active && active.kind === 'image' ? active : null
  const audioClips = useMemo(() => activeAudioClips(tracks, playhead), [tracks, playhead])
  const textClips = useMemo(() => activeTextClips(tracks, playhead), [tracks, playhead])

  const activeId = videoClip?.id || null
  const speed = videoClip?.speed || 1
  const expected = videoClip ? videoClip.in_point + (playhead - videoClip.start) * speed : 0
  const desired = useRef(expected)
  desired.current = expected

  // A new clip became active: load its source and seek to the right frame.
  useEffect(() => {
    const node = videoRef.current
    if (!node) return
    if (!videoClip) {
      node.pause()
      return
    }
    const src = `/media/${videoClip.asset_id}`
    if (!node.getAttribute('src') || !node.src.endsWith(src)) node.src = src
    node.playbackRate = speed
    node.volume = Math.max(0, Math.min(1, videoClip.volume ?? 1))
    node.muted = (videoClip.volume ?? 1) <= 0
    const seek = () => {
      try {
        node.currentTime = Math.max(0, desired.current)
      } catch {
        /* ignore */
      }
    }
    if (node.readyState >= 1) seek()
    else node.addEventListener('loadedmetadata', seek, { once: true })
    if (playing) node.play().catch(() => {})
  }, [activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Transport state.
  useEffect(() => {
    const node = videoRef.current
    if (!node || !videoClip) return
    if (playing) node.play().catch(() => {})
    else node.pause()
  }, [playing, activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Scrubbing while paused.
  useEffect(() => {
    const node = videoRef.current
    if (!node || !videoClip || playing) return
    try {
      node.currentTime = Math.max(0, expected)
    } catch {
      /* ignore */
    }
  }, [playhead, playing, activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Correct playback drift against the timeline clock.
  useEffect(() => {
    if (!playing || !videoClip) return undefined
    const id = setInterval(() => {
      const node = videoRef.current
      if (!node) return
      if (Math.abs(node.currentTime - desired.current) > 0.3) {
        try {
          node.currentTime = Math.max(0, desired.current)
        } catch {
          /* ignore */
        }
      }
    }, 200)
    return () => clearInterval(id)
  }, [playing, activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const pct = total > 0 ? Math.min(100, (playhead / total) * 100) : 0

  const seekTo = (clientX, element) => {
    const rect = element.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    onSeek(ratio * total)
  }

  const beginScrub = (event) => {
    event.preventDefault()
    const bar = event.currentTarget
    seekTo(event.clientX, bar)
    const move = (ev) => seekTo(ev.clientX, bar)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <section className="preview">
      <div className="stage-wrap">
        <div
          className="stage"
          style={{
            '--stage-ar': project.width / project.height,
            background: project.background || '#000',
          }}
        >
          <video ref={videoRef} className="stage-media" playsInline />
          {imageClip && <img className="stage-media" src={`/media/${imageClip.asset_id}`} alt="" />}
          {textClips.map((clip) => {
            const style = clip.style || {}
            const size = style.font_size || 64
            return (
              <div
                key={clip.id}
                className="text-overlay"
                style={{
                  left: `${(style.x ?? 0.5) * 100}%`,
                  top: `${(style.y ?? 0.82) * 100}%`,
                  color: style.color || '#fff',
                  fontSize: `${((size / project.height) * 100).toFixed(3)}cqh`,
                }}
              >
                {clip.text}
              </div>
            )
          })}
          {!active && !textClips.length && <div className="stage-empty">No clip at playhead</div>}
        </div>
      </div>

      <div className="transport">
        <button className="transport-btn" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? (
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
              <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
            </svg>
          )}
        </button>
        <span className="timecode" data-testid="playhead-time">
          {formatTimecode(playhead, project.fps)}
        </span>
        <span className="transport-total">/ {formatTimecode(total, project.fps)}</span>
        <div
          className="scrub"
          onPointerDown={beginScrub}
          role="slider"
          aria-label="Seek"
          aria-valuenow={Math.round(playhead)}
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          tabIndex={0}
        >
          <div className="scrub-track">
            <div className="scrub-fill" style={{ width: `${pct}%` }} />
            <div className="scrub-head" style={{ left: `${pct}%` }} />
          </div>
        </div>
      </div>

      <div className="audio-layers">
        {audioClips.map((clip) => (
          <AudioLayer key={clip.id} clip={clip} playhead={playhead} playing={playing} />
        ))}
      </div>
    </section>
  )
}
