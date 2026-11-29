import { useMemo, useRef, useState } from 'react'
import { clipEnd, formatShort } from '../engine/timeline'

const HEAD_WIDTH = 108
const TAIL = 220
const MIN_DURATION = 0.1
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const round = (value) => Math.round(value * 100) / 100

function computePatch(mode, clip, delta, assetDuration) {
  const speed = clip.speed || 1
  if (mode === 'move') {
    return { start: round(Math.max(0, clip.start + delta)) }
  }
  if (mode === 'in') {
    const minDelta = -Math.min(clip.start, (clip.in_point || 0) / speed)
    const maxDelta = clip.duration - MIN_DURATION
    const d = clamp(delta, minDelta, maxDelta)
    return {
      start: round(clip.start + d),
      duration: round(clip.duration - d),
      in_point: round(Math.max(0, (clip.in_point || 0) + d * speed)),
    }
  }
  const hasSource = clip.kind === 'video' || clip.kind === 'audio'
  const maxDuration =
    hasSource && assetDuration
      ? Math.max(MIN_DURATION, (assetDuration - (clip.in_point || 0)) / speed)
      : Number.POSITIVE_INFINITY
  return { duration: round(clamp(clip.duration + delta, MIN_DURATION, maxDuration)) }
}

function Waveform({ peaks }) {
  if (!peaks || !peaks.length) return null
  const width = peaks.length
  return (
    <svg className="clip-wave" viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true">
      {peaks.map((peak, index) => {
        const height = Math.max(1.5, peak * 92)
        return <rect key={index} x={index} y={50 - height / 2} width={0.85} height={height} rx={0.4} />
      })}
    </svg>
  )
}

export default function Timeline({
  tracks,
  assetsById,
  total,
  playhead,
  pps,
  selectedId,
  onSeek,
  onSelect,
  onPatchClip,
  onDeleteClip,
  onSplitClip,
  onAddTrack,
  onDeleteTrack,
  onDropAsset,
  onZoom,
}) {
  const [drag, setDrag] = useState(null)
  const dragPatch = useRef(null)

  const tickStep = pps >= 140 ? 1 : pps >= 70 ? 2 : pps >= 35 ? 5 : 10
  const ticks = useMemo(() => {
    const list = []
    for (let t = 0; t <= total + tickStep; t += tickStep) list.push(round(t))
    return list
  }, [total, tickStep])

  const laneWidth = total * pps + TAIL

  const beginClipDrag = (event, clip, mode) => {
    event.preventDefault()
    event.stopPropagation()
    onSelect(clip.id)
    const startX = event.clientX
    const assetDuration = assetsById[clip.asset_id]?.duration
    const origin = { ...clip }
    dragPatch.current = null
    setDrag({ id: clip.id, mode, patch: {} })

    const move = (ev) => {
      const delta = (ev.clientX - startX) / pps
      const patch = computePatch(mode, origin, delta, assetDuration)
      dragPatch.current = patch
      setDrag({ id: clip.id, mode, patch })
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      if (dragPatch.current) onPatchClip(clip.id, dragPatch.current)
      dragPatch.current = null
      setDrag(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
  }

  const seekFromEvent = (event, element) => {
    const rect = element.getBoundingClientRect()
    const x = event.clientX - rect.left
    onSeek(clamp(x / pps, 0, total))
  }

  const beginRulerScrub = (event) => {
    event.preventDefault()
    const bar = event.currentTarget
    seekFromEvent(event, bar)
    const move = (ev) => seekFromEvent(ev, bar)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const handleDrop = (event, track) => {
    event.preventDefault()
    const assetId = event.dataTransfer.getData('text/asset-id')
    if (!assetId) return
    const rect = event.currentTarget.getBoundingClientRect()
    const time = clamp((event.clientX - rect.left) / pps, 0, total + 60)
    onDropAsset(assetId, track.id, Math.max(0, Math.round(time * 100) / 100))
  }

  return (
    <section className="timeline">
      <div className="timeline-toolbar">
        <div className="tl-group">
          <button className="tl-btn" onClick={onSplitClip} disabled={!selectedId} title="Split selected clip at playhead (S)">
            Split
          </button>
          <button
            className="tl-btn"
            onClick={() => selectedId && onDeleteClip(selectedId)}
            disabled={!selectedId}
            title="Delete selected clip (Del)"
          >
            Delete
          </button>
        </div>
        <div className="tl-group">
          <button className="tl-btn ghost" onClick={() => onAddTrack('video')}>
            + Video track
          </button>
          <button className="tl-btn ghost" onClick={() => onAddTrack('text')}>
            + Text track
          </button>
          <button className="tl-btn ghost" onClick={() => onAddTrack('audio')}>
            + Audio track
          </button>
        </div>
        <div className="tl-group zoom">
          <button className="tl-btn ghost" onClick={() => onZoom(-1)} aria-label="Zoom out">
            −
          </button>
          <span className="zoom-label">{Math.round(pps)} px/s</span>
          <button className="tl-btn ghost" onClick={() => onZoom(1)} aria-label="Zoom in">
            +
          </button>
        </div>
      </div>

      <div className="timeline-scroll">
        <div className="timeline-inner" style={{ width: HEAD_WIDTH + laneWidth }}>
          <div className="ruler-row">
            <div className="track-head ruler-head">
              <span>TC</span>
              <span className="ruler-duration">{formatShort(total)}</span>
            </div>
            <div className="ruler" onPointerDown={beginRulerScrub} style={{ width: laneWidth }}>
              {ticks.map((tick) => (
                <div key={tick} className="tick" style={{ left: tick * pps }}>
                  <span>{formatShort(tick)}</span>
                </div>
              ))}
              <div className="playhead-head" style={{ left: playhead * pps }} />
            </div>
          </div>

          {tracks.map((track) => (
            <div className="track-row" key={track.id}>
              <div className="track-head">
                <span className={`track-badge ${track.kind}`}>{track.name}</span>
                <span className="track-kind">{track.kind}</span>
                <button
                  className="icon-btn"
                  onClick={() => onDeleteTrack(track.id)}
                  title="Delete track"
                  aria-label={`Delete track ${track.name}`}
                >
                  ×
                </button>
              </div>
              <div
                className="track-lane"
                style={{ width: laneWidth }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => handleDrop(event, track)}
                onPointerDown={(event) => {
                  if (event.target === event.currentTarget) {
                    onSelect(null)
                    seekFromEvent(event, event.currentTarget)
                  }
                }}
              >
                {track.clips.map((clip) => {
                  const patch = drag && drag.id === clip.id ? drag.patch : null
                  const view = patch ? { ...clip, ...patch } : clip
                  const asset = assetsById[clip.asset_id]
                  const left = view.start * pps
                  const width = Math.max(6, view.duration * pps)
                  const selected = selectedId === clip.id
                  return (
                    <div
                      key={clip.id}
                      className={`clip ${clip.kind} ${selected ? 'selected' : ''}`}
                      style={{
                        left,
                        width,
                        backgroundImage:
                          clip.kind === 'video' && asset?.thumb_url
                            ? `url(${asset.thumb_url})`
                            : undefined,
                      }}
                      onPointerDown={(event) => beginClipDrag(event, clip, 'move')}
                      data-testid={`clip-${clip.id}`}
                    >
                      <div
                        className="clip-handle left"
                        onPointerDown={(event) => beginClipDrag(event, clip, 'in')}
                      />
                      {clip.kind === 'audio' && <Waveform peaks={asset?.waveform} />}
                      <div className="clip-label">
                        <span className="clip-name">{clip.kind === 'text' ? clip.text : clip.name}</span>
                        <span className="clip-meta">
                          {view.duration.toFixed(1)}s
                          {view.speed !== 1 ? ` · ${view.speed}×` : ''}
                        </span>
                      </div>
                      <div
                        className="clip-handle right"
                        onPointerDown={(event) => beginClipDrag(event, clip, 'out')}
                      />
                    </div>
                  )
                })}
                {!track.clips.length && <div className="lane-empty">Drop media here</div>}
                <div className="playhead-line" style={{ left: playhead * pps }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
