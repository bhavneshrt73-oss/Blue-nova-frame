import { useEffect, useMemo, useRef } from 'react'
import { applyMediaAudio, detachMedia, ensureAudioContext } from '../engine/audioGraph'
import { effectsToCss, vignetteOpacity } from '../engine/effects'
import {
  CSS_BLEND,
  clipSourceTime,
  clipVolume,
  hasSolo,
  layerAlpha,
  layerClipPath,
  layerTransform,
  trackGain,
} from '../engine/keyframes'
import {
  activeMediaAudioClips,
  formatTimecode,
  projectRange,
  visualLayers,
} from '../engine/timeline'

function MediaLayer({ layer, playhead, playing, project, anySolo, index }) {
  const { clip, track, frozen } = layer
  const ref = useRef(null)
  const desired = useRef(0)
  const speed = Math.max(0.05, clip.speed || 1)
  const sourceTime = clipSourceTime(clip, playhead)
  desired.current = sourceTime
  const src = clip.asset_id ? `/media/${clip.asset_id}` : null

  useEffect(() => {
    const node = ref.current
    if (!node || !src) return
    if (!node.getAttribute('src') || !node.src.endsWith(src)) node.src = src
    node.playbackRate = speed
    const seek = () => {
      try {
        node.currentTime = Math.max(0, desired.current)
      } catch {
        /* metadata not ready */
      }
    }
    if (node.readyState >= 1) seek()
    else node.addEventListener('loadedmetadata', seek, { once: true })
  }, [src, speed])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (playing && !frozen && !clip.reverse) node.play().catch(() => {})
    else node.pause()
  }, [playing, frozen, clip.reverse, src])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (!playing || clip.reverse || frozen) {
      try {
        node.currentTime = Math.max(0, desired.current)
      } catch {
        /* ignore */
      }
    }
  }, [playhead, playing, clip.reverse, frozen])

  useEffect(() => {
    if (!playing || frozen || clip.reverse) return undefined
    const id = setInterval(() => {
      const node = ref.current
      if (!node) return
      if (Math.abs(node.currentTime - desired.current) > 0.25) {
        try {
          node.currentTime = Math.max(0, desired.current)
        } catch {
          /* ignore */
        }
      }
    }, 250)
    return () => clearInterval(id)
  }, [playing, frozen, clip.reverse])

  const evalTime = frozen ? clip.start + clip.duration - 0.001 : playhead
  const alpha = layerAlpha(clip, track, evalTime)
  const transform = layerTransform(clip, track, evalTime)
  const filter = effectsToCss(clip.effects)
  const vignette = vignetteOpacity(clip.effects)
  const clipPath = layerClipPath(clip, evalTime)
  const blend = CSS_BLEND[track.blend_mode] || 'normal'
  const opacity = alpha

  if (!src) return null

  return (
    <div
      className="preview-layer"
      style={{
        opacity,
        transform,
        filter,
        clipPath,
        mixBlendMode: blend,
        zIndex: index + 1,
      }}
      data-testid={`layer-${clip.id}`}
    >
      {clip.kind === 'image' ? (
        <img className="layer-media" src={src} alt="" draggable={false} />
      ) : (
        <video
          ref={ref}
          className="layer-media"
          playsInline
          muted
          preload="auto"
          poster=""
        />
      )}
      {vignette > 0 && (
        <div className="preview-vignette" style={{ opacity: vignette }} aria-hidden="true" />
      )}
    </div>
  )
}

function TextLayer({ layer, playhead, project, index }) {
  const { clip, track, frozen } = layer
  const style = clip.style || {}
  const evalTime = frozen ? clip.start + clip.duration - 0.001 : playhead
  const alpha = layerAlpha(clip, track, evalTime)
  const transform = layerTransform(clip, track, evalTime)
  const filter = effectsToCss(clip.effects)
  const vignette = vignetteOpacity(clip.effects)
  const clipPath = layerClipPath(clip, evalTime)
  const blend = CSS_BLEND[track.blend_mode] || 'normal'
  const size = style.font_size || 64

  return (
    <div
      className="preview-layer"
      style={{
        opacity: alpha,
        transform,
        filter,
        clipPath,
        mixBlendMode: blend,
        zIndex: index + 1,
      }}
      data-testid={`layer-${clip.id}`}
    >
      <div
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
      {vignette > 0 && (
        <div className="preview-vignette" style={{ opacity: vignette }} aria-hidden="true" />
      )}
    </div>
  )
}

function AudioLayer({ clip, track, playhead, playing, anySolo }) {
  const ref = useRef(null)
  const desired = useRef(0)
  const speed = Math.max(0.05, clip.speed || 1)
  const sourceTime = clipSourceTime(clip, playhead)
  desired.current = sourceTime
  const src = clip.asset_id ? `/media/${clip.asset_id}` : null
  const gain = clipVolume(clip, playhead) * trackGain(track, anySolo)

  useEffect(() => {
    const node = ref.current
    if (!node || !src) return
    if (!node.getAttribute('src') || !node.src.endsWith(src)) node.src = src
    node.playbackRate = speed
    try {
      node.currentTime = Math.max(0, desired.current)
    } catch {
      /* metadata not ready */
    }
  }, [src, speed])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (playing && !clip.reverse) {
      ensureAudioContext()
      node.play().catch(() => {})
    } else {
      node.pause()
    }
  }, [playing, clip.reverse, src])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (!playing || clip.reverse) {
      try {
        node.currentTime = Math.max(0, desired.current)
      } catch {
        /* ignore */
      }
    }
  }, [playhead, playing, clip.reverse])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    applyMediaAudio(node, gain, clip.pan || 0)
  }, [gain, clip.pan, src])

  useEffect(() => {
    const node = ref.current
    return () => detachMedia(node)
  }, [])

  if (!src) return null
  return <audio ref={ref} preload="auto" />
}

export default function PreviewPlayer({
  project,
  tracks,
  playhead,
  playing,
  total,
  loop,
  onToggle,
  onSeek,
  onToggleLoop,
}) {
  const anySolo = useMemo(() => hasSolo(tracks), [tracks])
  const layers = useMemo(() => visualLayers(tracks, playhead), [tracks, playhead])
  const audioClips = useMemo(
    () => activeMediaAudioClips(tracks, playhead),
    [tracks, playhead]
  )
  const { start, stop } = useMemo(() => projectRange(project, tracks), [project, tracks])

  useEffect(() => {
    if (playing) ensureAudioContext()
  }, [playing])

  const pct = total > 0 ? Math.min(100, (playhead / total) * 100) : 0
  const inPct = total > 0 ? Math.min(100, (start / total) * 100) : 0
  const outPct = total > 0 ? Math.min(100, (stop / total) * 100) : 100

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
          data-testid="preview-stage"
        >
          {layers.map((layer, index) =>
            layer.clip.kind === 'text' ? (
              <TextLayer
                key={layer.clip.id}
                layer={layer}
                playhead={playhead}
                project={project}
                index={index}
              />
            ) : (
              <MediaLayer
                key={layer.clip.id}
                layer={layer}
                playhead={playhead}
                playing={playing}
                project={project}
                anySolo={anySolo}
                index={index}
              />
            )
          )}
          {!layers.length && <div className="stage-empty">No clip at playhead</div>}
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
            <div className="scrub-range" style={{ left: `${inPct}%`, width: `${Math.max(0, outPct - inPct)}%` }} />
            <div className="scrub-fill" style={{ width: `${pct}%` }} />
            <div className="scrub-head" style={{ left: `${pct}%` }} />
          </div>
        </div>
        <button
          className={`transport-btn small ${loop ? 'active' : ''}`}
          onClick={onToggleLoop}
          aria-label="Loop playback range"
          title="Loop the in/out range (L)"
        >
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path
              d="M7 7h9a3 3 0 0 1 0 6h-1M17 17H8a3 3 0 0 1 0-6h1"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <path d="M9 4 6 7l3 3M15 14l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      <div className="audio-layers">
        {audioClips.map(({ clip, track }) => (
          <AudioLayer
            key={`${clip.id}-${clip.start}`}
            clip={clip}
            track={track}
            playhead={playhead}
            playing={playing}
            anySolo={anySolo}
          />
        ))}
      </div>
    </section>
  )
}
