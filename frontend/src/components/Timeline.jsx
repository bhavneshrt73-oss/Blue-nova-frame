import { useMemo, useRef, useState } from 'react'
import { TRANSITION_LABELS, transitionSettings } from '../engine/keyframes'
import { collectSnapTargets, snapEdge, snapMove } from '../engine/snap'
import { formatShort, formatTimecode } from '../engine/timeline'

const HEAD_WIDTH = 148
const TAIL = 240
const MIN_DURATION = 0.1

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const round = (value) => Math.round(value * 100) / 100

function computePatch(mode, clip, delta, assetDuration, context) {
  const speed = clip.speed || 1
  const { targets, pps, snapEnabled, fps } = context
  const quantize = (value) => (fps ? Math.round(value * fps) / fps : value)

  if (mode === 'slip') {
    const limit =
      assetDuration != null
        ? Math.max(0, assetDuration - clip.duration * speed)
        : Number.POSITIVE_INFINITY
    const inPoint = clamp((clip.in_point || 0) + delta * speed, 0, limit)
    return { patch: { in_point: round(inPoint) }, guide: null }
  }

  if (mode === 'in') {
    const inPoint = clip.in_point || 0
    const sourceUpper = inPoint + clip.duration * speed
    const minDelta = clip.reverse
      ? (assetDuration != null ? (sourceUpper - assetDuration) / speed : -clip.duration)
      : -Math.min(clip.start, inPoint / speed)
    const maxDelta = clip.duration - MIN_DURATION
    let d = clamp(delta, minDelta, maxDelta)
    let guide = null
    if (snapEnabled) {
      const edge = snapEdge(clip.start + d, targets, pps)
      if (edge.guide != null) {
        d = clamp(edge.value - clip.start, minDelta, maxDelta)
        guide = edge.guide
      }
    }
    const patch = {
      start: round(clip.start + d),
      duration: round(clip.duration - d),
    }
    if (!clip.reverse) {
      patch.in_point = round(Math.max(0, inPoint + d * speed))
    }
    return { patch, guide }
  }

  if (mode === 'out') {
    const hasSource = clip.kind === 'video' || clip.kind === 'audio'
    const inPoint = clip.in_point || 0
    const maxDuration = clip.reverse
      ? clip.duration + inPoint / speed
      : hasSource && assetDuration
        ? Math.max(MIN_DURATION, (assetDuration - inPoint) / speed)
        : Number.POSITIVE_INFINITY
    let duration = clamp(clip.duration + delta, MIN_DURATION, maxDuration)
    let guide = null
    if (snapEnabled) {
      const edge = snapEdge(clip.start + duration, targets, pps)
      if (edge.guide != null) {
        duration = clamp(edge.value - clip.start, MIN_DURATION, maxDuration)
        guide = edge.guide
      }
    }
    const patch = { duration: round(duration) }
    if (clip.reverse) {
      const removed = clip.duration - duration
      if (Math.abs(removed) > 1e-6) {
        patch.in_point = round(Math.max(0, inPoint + removed * speed))
      }
    }
    return { patch, guide }
  }

  // move / slide
  let start = Math.max(0, clip.start + delta)
  let guide = null
  if (snapEnabled) {
    const snapped = snapMove(start, clip.duration, targets, pps)
    start = Math.max(0, snapped.start)
    guide = snapped.guide
  }
  return { patch: { start: round(quantize(start)) }, guide, start }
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

function TrackToggle({ active, label, title, onClick, tone }) {
  return (
    <button
      className={`track-toggle ${active ? 'active' : ''} ${tone || ''}`}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
    >
      {label}
    </button>
  )
}

export default function Timeline({
  tracks,
  assetsById,
  total,
  playhead,
  pps,
  fps,
  selectedId,
  selectedTrackId,
  tool,
  snapEnabled,
  markers,
  inPoint,
  outPoint,
  onSeek,
  onSelectClip,
  onSelectTrack,
  onPatchClip,
  onPatchTrack,
  onDeleteClip,
  onRippleDelete,
  onDuplicateClip,
  onReverseClip,
  onSplitAt,
  onSlideClip,
  onAddTrack,
  onDeleteTrack,
  onDropAsset,
  onZoom,
  onToggleSnap,
  onSetTool,
  onAddMarker,
  onSetIn,
  onSetOut,
  onClearRange,
}) {
  const [drag, setDrag] = useState(null)
  const pending = useRef(null)

  const tickStep = useMemo(() => {
    const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120]
    return steps.find((step) => step * pps >= 52) || 300
  }, [pps])

  const ticks = useMemo(() => {
    const list = []
    for (let t = 0; t <= total + tickStep; t += tickStep) list.push(round(t))
    return list
  }, [total, tickStep])

  const laneWidth = total * pps + TAIL
  const rangeStart = Math.max(0, Math.min(inPoint || 0, total))
  const rangeStop = outPoint == null ? total : Math.max(rangeStart, Math.min(outPoint, total))
  const selected = useMemo(() => {
    if (!selectedId) return null
    for (const track of tracks) {
      const found = track.clips.find((clip) => clip.id === selectedId)
      if (found) return found
    }
    return null
  }, [tracks, selectedId])

  const quantize = (value) => (fps ? Math.round(value * fps) / fps : value)

  const beginClipDrag = (event, clip, track, mode) => {
    if (track.locked || clip.locked) return
    event.preventDefault()
    event.stopPropagation()
    onSelectClip(clip.id, track.id)
    const startX = event.clientX
    const assetDuration = assetsById[clip.asset_id]?.duration
    const origin = { ...clip }
    const context = {
      targets: collectSnapTargets({
        tracks,
        playhead,
        markers,
        inPoint,
        outPoint,
        excludeClipId: clip.id,
        total,
      }),
      pps,
      snapEnabled,
      fps,
    }
    pending.current = null
    setDrag({ id: clip.id, mode, patch: {}, guide: null })

    const move = (ev) => {
      const delta = (ev.clientX - startX) / pps
      const result = computePatch(mode, origin, delta, assetDuration, context)
      pending.current = { ...result, delta }
      setDrag({ id: clip.id, mode, patch: result.patch, guide: result.guide })
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      const result = pending.current
      pending.current = null
      setDrag(null)
      if (!result) return
      if (mode === 'slide') {
        const nextStart = result.patch.start ?? origin.start
        const delta = round(nextStart - origin.start)
        if (Math.abs(delta) > 1e-3) onSlideClip(clip.id, delta)
      } else if (Object.keys(result.patch).length) {
        onPatchClip(clip.id, result.patch)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
  }

  const seekFromEvent = (event, element) => {
    const rect = element.getBoundingClientRect()
    const x = event.clientX - rect.left
    onSeek(quantize(clamp(x / pps, 0, total)))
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
    onDropAsset(assetId, track.id, Math.max(0, round(quantize(time))))
  }

  const razorAt = (event, clip) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const time = quantize(clip.start + (event.clientX - rect.left) / pps)
    onSplitAt(clip.id, time)
  }

  return (
    <section className="timeline">
      <div className="timeline-toolbar">
        <div className="tl-group">
          <button
            className={`tl-btn ${tool === 'select' ? 'active' : ''}`}
            onClick={() => onSetTool('select')}
            title="Selection tool (V)"
          >
            Select
          </button>
          <button
            className={`tl-btn ${tool === 'razor' ? 'active' : ''}`}
            onClick={() => onSetTool('razor')}
            title="Razor tool — click a clip to cut it (C)"
          >
            Razor
          </button>
        </div>
        <div className="tl-group">
          <button className="tl-btn" onClick={() => selected && onSplitAt(selected.id, playhead)} disabled={!selected} title="Split selected clip at playhead (S)">
            Split
          </button>
          <button className="tl-btn" onClick={() => selected && onDuplicateClip(selected.id)} disabled={!selected} title="Duplicate selected clip (D)">
            Duplicate
          </button>
          <button className="tl-btn" onClick={() => selected && onRippleDelete(selected.id)} disabled={!selected} title="Delete and close the gap (Shift+Del)">
            Ripple
          </button>
          <button className="tl-btn" onClick={() => selected && onReverseClip(selected.id)} disabled={!selected} title="Reverse clip playback">
            Reverse
          </button>
          <button className="tl-btn danger" onClick={() => selected && onDeleteClip(selected.id)} disabled={!selected} title="Delete selected clip (Del)">
            Delete
          </button>
        </div>
        <div className="tl-group">
          <button
            className={`tl-btn ghost ${snapEnabled ? 'active' : ''}`}
            onClick={onToggleSnap}
            title="Snap to clip edges, playhead, markers and range (N)"
            data-testid="snap-toggle"
          >
            Snap {snapEnabled ? 'on' : 'off'}
          </button>
          <button className="tl-btn ghost" onClick={() => onAddMarker(playhead)} title="Add marker at playhead (M)">
            + Marker
          </button>
          <button className="tl-btn ghost" onClick={() => onSetIn(playhead)} title="Set playback/export in point (I)">
            In
          </button>
          <button className="tl-btn ghost" onClick={() => onSetOut(playhead)} title="Set playback/export out point (O)">
            Out
          </button>
          <button className="tl-btn ghost" onClick={onClearRange} title="Clear in/out range">
            Clear
          </button>
        </div>
        <div className="tl-group">
          <button className="tl-btn ghost" onClick={() => onAddTrack('video')}>
            + Video
          </button>
          <button className="tl-btn ghost" onClick={() => onAddTrack('text')}>
            + Text
          </button>
          <button className="tl-btn ghost" onClick={() => onAddTrack('audio')}>
            + Audio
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
              <span>{formatTimecode(playhead, fps)}</span>
              <span className="ruler-duration">{formatShort(total)}</span>
            </div>
            <div
              className="ruler"
              onPointerDown={beginRulerScrub}
              style={{ width: laneWidth }}
              data-testid="timeline-ruler"
            >
              {rangeStart > 0 && (
                <div className="range-shade" style={{ left: 0, width: rangeStart * pps }} />
              )}
              {rangeStop < total && (
                <div
                  className="range-shade"
                  style={{ left: rangeStop * pps, width: (total - rangeStop) * pps + TAIL }}
                />
              )}
              {ticks.map((tick) => (
                <div key={tick} className="tick" style={{ left: tick * pps }}>
                  <span>{formatShort(tick)}</span>
                </div>
              ))}
              {markers.map((marker) => (
                <button
                  key={marker.id}
                  className="marker-flag"
                  style={{ left: marker.time * pps, borderColor: marker.color, color: marker.color }}
                  title={`${marker.label} · ${formatTimecode(marker.time, fps)}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    onSeek(marker.time)
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                  data-testid={`marker-${marker.id}`}
                >
                  {marker.label}
                </button>
              ))}
              <div className="range-handle in" style={{ left: rangeStart * pps }} />
              <div className="range-handle out" style={{ left: rangeStop * pps }} />
              <div className="playhead-head" style={{ left: playhead * pps }} />
            </div>
          </div>

          {tracks.map((track) => {
            const rowHeight = Math.max(40, Math.min(140, track.height || 58))
            const clipHeight = rowHeight - 12
            return (
              <div className="track-row" key={track.id} style={{ height: rowHeight }}>
                <div className="track-head" style={{ height: rowHeight }}>
                  <button
                    className={`track-name ${selectedTrackId === track.id ? 'selected' : ''} ${track.kind}`}
                    onClick={() => onSelectTrack(track.id)}
                    title="Track settings"
                    data-testid={`track-${track.id}`}
                  >
                    {track.name}
                  </button>
                  <div className="track-toggles">
                    <TrackToggle
                      active={track.visible}
                      label="V"
                      title={track.visible ? 'Hide visual output' : 'Show visual output'}
                      onClick={() => onPatchTrack(track.id, { visible: !track.visible })}
                    />
                    <TrackToggle
                      active={track.locked}
                      label="L"
                      tone="warn"
                      title={track.locked ? 'Unlock track' : 'Lock track'}
                      onClick={() => onPatchTrack(track.id, { locked: !track.locked })}
                    />
                    <TrackToggle
                      active={track.muted}
                      label="M"
                      tone="danger"
                      title={track.muted ? 'Unmute track' : 'Mute track'}
                      onClick={() => onPatchTrack(track.id, { muted: !track.muted })}
                    />
                    {track.kind === 'audio' && (
                      <TrackToggle
                        active={track.solo}
                        label="S"
                        tone="ok"
                        title={track.solo ? 'Unsolo track' : 'Solo track'}
                        onClick={() => onPatchTrack(track.id, { solo: !track.solo })}
                      />
                    )}
                  </div>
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
                  className={`track-lane ${track.locked ? 'locked' : ''}`}
                  style={{ width: laneWidth, height: rowHeight }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => handleDrop(event, track)}
                  onPointerDown={(event) => {
                    if (event.target === event.currentTarget) {
                      onSelectClip(null, null)
                      seekFromEvent(event, event.currentTarget)
                    }
                  }}
                >
                  {rangeStart > 0 && (
                    <div className="range-shade" style={{ left: 0, width: rangeStart * pps }} />
                  )}
                  {rangeStop < total && (
                    <div
                      className="range-shade"
                      style={{ left: rangeStop * pps, width: (total - rangeStop) * pps + TAIL }}
                    />
                  )}
                  {track.clips.map((clip) => {
                    const patch = drag && drag.id === clip.id ? drag.patch : null
                    const view = patch ? { ...clip, ...patch } : clip
                    const asset = assetsById[clip.asset_id]
                    const left = view.start * pps
                    const width = Math.max(6, view.duration * pps)
                    const isSelected = selectedId === clip.id
                    const settings = transitionSettings(clip)
                    const keyframeTimes = [
                      ...new Set(
                        Object.values(clip.keyframes || {})
                          .flat()
                          .map((row) => Math.round(Number(row.time) * 100) / 100)
                          .filter((time) => Number.isFinite(time))
                      ),
                    ]
                    return (
                      <div
                        key={clip.id}
                        className={`clip ${clip.kind} ${isSelected ? 'selected' : ''} ${
                          clip.enabled ? '' : 'disabled'
                        } ${track.locked || clip.locked ? 'locked' : ''}`}
                        style={{
                          left,
                          width,
                          height: clipHeight,
                          backgroundImage:
                            clip.kind === 'video' && asset?.thumb_url
                              ? `url(${asset.thumb_url})`
                              : undefined,
                        }}
                        onPointerDown={(event) => {
                          if (tool === 'razor') {
                            event.preventDefault()
                            event.stopPropagation()
                            onSelectClip(clip.id, track.id)
                            razorAt(event, clip)
                            return
                          }
                          const mode = event.altKey ? 'slip' : event.metaKey || event.ctrlKey ? 'slide' : 'move'
                          beginClipDrag(event, clip, track, mode)
                        }}
                        data-testid={`clip-${clip.id}`}
                      >
                        <div
                          className="clip-handle left"
                          onPointerDown={(event) => beginClipDrag(event, clip, track, 'in')}
                        />
                        {clip.kind === 'audio' && <Waveform peaks={asset?.waveform} />}
                        <div className="clip-label">
                          <span className="clip-name">
                            {clip.kind === 'text' ? clip.text : clip.name}
                          </span>
                          <span className="clip-meta">
                            {view.duration.toFixed(1)}s
                            {view.speed !== 1 ? ` · ${view.speed}×` : ''}
                            {clip.reverse ? ' · rev' : ''}
                          </span>
                        </div>
                        {settings.type !== 'none' && width > 54 && (
                          <span className="clip-transition" title={`${TRANSITION_LABELS[settings.type]} ${settings.duration}s`}>
                            {TRANSITION_LABELS[settings.type]} · {settings.duration}s
                          </span>
                        )}
                        {!!(clip.effects || []).length && width > 46 && (
                          <span className="clip-fx" title={`${clip.effects.length} effect(s)`}>
                            fx {clip.effects.length}
                          </span>
                        )}
                        {!!keyframeTimes.length && width > 30 && (
                          <div className="clip-keyframes" aria-hidden="true">
                            {keyframeTimes.map((time) => (
                              <span
                                key={time}
                                className="kf-diamond"
                                style={{ left: Math.min(width - 5, Math.max(3, time * pps)) }}
                              />
                            ))}
                          </div>
                        )}
                        <div
                          className="clip-handle right"
                          onPointerDown={(event) => beginClipDrag(event, clip, track, 'out')}
                        />
                      </div>
                    )
                  })}
                  {!track.clips.length && <div className="lane-empty">Drop media here</div>}
                  {drag && drag.guide != null && (
                    <div className="snap-guide" style={{ left: drag.guide * pps }} />
                  )}
                  <div className="playhead-line" style={{ left: playhead * pps }} />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
