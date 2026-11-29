import { useState } from 'react'
import {
  ANIMATABLE,
  ANIMATABLE_LABELS,
  DEFAULT_TRANSFORM,
  EASINGS,
  clipLocalTime,
  evaluateKeyframes,
} from '../../engine/keyframes'
import { Field } from './fields'

const propsFor = (kind) => {
  if (kind === 'audio') return ['volume']
  if (kind === 'text') return ['opacity', 'positionX', 'positionY', 'scaleX', 'scaleY', 'rotation']
  return ANIMATABLE
}

const round = (value) => Math.round(value * 100) / 100

const baseValue = (clip, prop) => {
  if (prop === 'volume') return clip.volume ?? 1
  return { ...DEFAULT_TRANSFORM, ...(clip.transform || {}) }[prop]
}

export default function KeyframeEditor({ clip, playhead, onPatch }) {
  const [requested, setRequested] = useState('opacity')
  const available = propsFor(clip.kind)
  const prop = available.includes(requested) ? requested : available[0]
  const keyframes = clip.keyframes || {}
  const rows = [...(keyframes[prop] || [])].sort((a, b) => a.time - b.time)
  const local = clipLocalTime(clip, playhead)
  const current = evaluateKeyframes(keyframes, prop, local, baseValue(clip, prop))
  const inClip = playhead >= clip.start - 1e-4 && playhead <= clip.start + clip.duration + 1e-4

  const commitRows = (nextRows) => {
    const next = { ...keyframes }
    if (nextRows.length) next[prop] = [...nextRows].sort((a, b) => a.time - b.time)
    else delete next[prop]
    onPatch({ keyframes: next })
  }

  const add = () => {
    commitRows([
      ...rows,
      { time: round(local), value: round(current), interpolation: 'linear', easing: 'none' },
    ])
  }

  const update = (index, patch) => {
    commitRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  return (
    <div className="stack">
      <div className="add-row">
        <select value={prop} onChange={(event) => setRequested(event.target.value)} aria-label="Animated property">
          {available.map((key) => (
            <option key={key} value={key}>
              {ANIMATABLE_LABELS[key]}
            </option>
          ))}
        </select>
        <button className="tl-btn" onClick={add} disabled={!inClip} title={inClip ? 'Add a keyframe at the playhead' : 'Move the playhead inside the clip'}>
          + Keyframe
        </button>
      </div>

      <p className="muted-note">
        {inClip
          ? `At playhead: ${current.toFixed(3)} · t+${local.toFixed(2)}s`
          : 'Playhead is outside this clip.'}
      </p>

      {!rows.length && <p className="muted-note">No keyframes for this property.</p>}

      {rows.map((row, index) => (
        <div className="kf-row" key={`${row.time}-${index}`}>
          <Field label="Time">
            <input
              type="number"
              step="0.1"
              min="0"
              max={clip.duration}
              value={row.time}
              onChange={(event) => update(index, { time: Math.max(0, Number(event.target.value)) })}
            />
          </Field>
          <Field label="Value">
            <input
              type="number"
              step="0.01"
              value={row.value}
              onChange={(event) => update(index, { value: Number(event.target.value) })}
            />
          </Field>
          <Field label="Interp.">
            <select
              value={row.interpolation || 'linear'}
              onChange={(event) => update(index, { interpolation: event.target.value })}
            >
              <option value="linear">Linear</option>
              <option value="hold">Hold</option>
            </select>
          </Field>
          <Field label="Easing">
            <select
              value={row.easing || 'none'}
              onChange={(event) => update(index, { easing: event.target.value })}
            >
              {EASINGS.map((easing) => (
                <option key={easing} value={easing}>
                  {easing === 'none' ? 'Linear' : easing}
                </option>
              ))}
            </select>
          </Field>
          <button
            className="mini-btn danger kf-delete"
            onClick={() => commitRows(rows.filter((_, i) => i !== index))}
            title="Delete keyframe"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
