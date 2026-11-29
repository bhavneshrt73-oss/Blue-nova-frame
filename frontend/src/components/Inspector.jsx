import { useEffect, useRef, useState } from 'react'

const RESOLUTIONS = [
  { label: '1280 × 720 · 16:9', width: 1280, height: 720 },
  { label: '1920 × 1080 · 16:9', width: 1920, height: 1080 },
  { label: '1080 × 1920 · 9:16', width: 1080, height: 1920 },
  { label: '1080 × 1080 · 1:1', width: 1080, height: 1080 },
]

const FPS_OPTIONS = [24, 25, 30, 50, 60]

export default function Inspector({ project, clip, asset, onPatchClip, onPatchProject }) {
  const [form, setForm] = useState(null)
  const bodyRef = useRef(null)
  const syncedId = useRef(null)

  // Re-sync when the selection changes or the clip is edited elsewhere (a
  // timeline drag or split), but never clobber a field the user is typing in.
  useEffect(() => {
    if (!clip) {
      setForm(null)
      syncedId.current = null
      return
    }
    const focused = bodyRef.current?.contains(document.activeElement)
    if (focused && syncedId.current === clip.id) return
    syncedId.current = clip.id
    setForm({ ...clip, style: { ...(clip.style || {}) } })
  }, [
    clip?.id,
    clip?.start,
    clip?.duration,
    clip?.in_point,
    clip?.speed,
    clip?.volume,
    clip?.text,
    JSON.stringify(clip?.style || {}),
  ]) // eslint-disable-line react-hooks/exhaustive-deps

  const commit = (patch) => onPatchClip(clip.id, patch)
  const setField = (key, value) => setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  const setStyle = (key, value) =>
    setForm((prev) => (prev ? { ...prev, style: { ...prev.style, [key]: value } } : prev))

  return (
    <aside className="inspector">
      <div className="panel-head">
        <h2>Inspector</h2>
      </div>

      <div className="inspector-body" ref={bodyRef}>
        {form ? (
          <>
            <div className="inspector-title">
              <span className={`dot ${form.kind}`} />
              <span>{form.kind === 'text' ? 'Text clip' : asset?.name || 'Clip'}</span>
            </div>

            {form.kind === 'text' && (
              <>
                <label className="field">
                  <span>Text</span>
                  <textarea
                    rows={2}
                    value={form.text || ''}
                    onChange={(event) => setField('text', event.target.value)}
                    onBlur={(event) => commit({ text: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Font size · {Math.round(form.style?.font_size || 64)}px</span>
                  <input
                    type="range"
                    min="16"
                    max="220"
                    value={form.style?.font_size || 64}
                    onChange={(event) => setStyle('font_size', Number(event.target.value))}
                    onPointerUp={() => commit({ style: { font_size: form.style?.font_size } })}
                  />
                </label>
                <div className="field-row">
                  <label className="field">
                    <span>Color</span>
                    <input
                      type="color"
                      value={form.style?.color || '#ffffff'}
                      onChange={(event) => {
                        setStyle('color', event.target.value)
                        commit({ style: { color: event.target.value } })
                      }}
                    />
                  </label>
                  <label className="field">
                    <span>X · {Math.round((form.style?.x ?? 0.5) * 100)}%</span>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      value={form.style?.x ?? 0.5}
                      onChange={(event) => setStyle('x', Number(event.target.value))}
                      onPointerUp={() => commit({ style: { x: form.style?.x } })}
                    />
                  </label>
                </div>
                <label className="field">
                  <span>Y · {Math.round((form.style?.y ?? 0.5) * 100)}%</span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={form.style?.y ?? 0.5}
                    onChange={(event) => setStyle('y', Number(event.target.value))}
                    onPointerUp={() => commit({ style: { y: form.style?.y } })}
                  />
                </label>
              </>
            )}

            <div className="field-row">
              <label className="field">
                <span>Start</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={form.start}
                  onChange={(event) => setField('start', Number(event.target.value))}
                  onBlur={() => commit({ start: Number(form.start) })}
                />
              </label>
              <label className="field">
                <span>Duration</span>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={form.duration}
                  onChange={(event) => setField('duration', Number(event.target.value))}
                  onBlur={() => commit({ duration: Number(form.duration) })}
                />
              </label>
            </div>

            {form.kind !== 'text' && (
              <div className="field-row">
                <label className="field">
                  <span>In point</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={form.in_point}
                    onChange={(event) => setField('in_point', Number(event.target.value))}
                    onBlur={() => commit({ in_point: Number(form.in_point) })}
                  />
                </label>
                <label className="field">
                  <span>Speed · {form.speed}×</span>
                  <input
                    type="range"
                    min="0.25"
                    max="4"
                    step="0.05"
                    value={form.speed}
                    onChange={(event) => setField('speed', Number(event.target.value))}
                    onPointerUp={() => commit({ speed: Number(form.speed) })}
                  />
                </label>
              </div>
            )}

            {form.kind !== 'text' && (
              <label className="field">
                <span>Volume · {Math.round((form.volume ?? 1) * 100)}%</span>
                <input
                  type="range"
                  min="0"
                  max="1.5"
                  step="0.01"
                  value={form.volume ?? 1}
                  onChange={(event) => setField('volume', Number(event.target.value))}
                  onPointerUp={() => commit({ volume: Number(form.volume) })}
                />
              </label>
            )}

            {asset && (
              <dl className="meta-grid">
                <div>
                  <dt>Source</dt>
                  <dd>{asset.kind}</dd>
                </div>
                <div>
                  <dt>Length</dt>
                  <dd>{asset.duration.toFixed(2)}s</dd>
                </div>
                {asset.width > 0 && (
                  <div>
                    <dt>Frame</dt>
                    <dd>
                      {asset.width}×{asset.height}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Audio</dt>
                  <dd>{asset.has_audio ? 'yes' : 'no'}</dd>
                </div>
              </dl>
            )}
          </>
        ) : (
          <p className="inspector-empty">Select a clip on the timeline to trim, retime and adjust it.</p>
        )}

        <div className="divider" />

        <h3 className="section-title">Sequence</h3>
        <label className="field">
          <span>Resolution</span>
          <select
            value={`${project.width}x${project.height}`}
            onChange={(event) => {
              const [width, height] = event.target.value.split('x').map(Number)
              onPatchProject({ width, height })
            }}
          >
            {RESOLUTIONS.map((option) => (
              <option key={option.label} value={`${option.width}x${option.height}`}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Frame rate</span>
          <select
            value={Math.round(project.fps)}
            onChange={(event) => onPatchProject({ fps: Number(event.target.value) })}
          >
            {FPS_OPTIONS.map((fps) => (
              <option key={fps} value={fps}>
                {fps} fps
              </option>
            ))}
          </select>
        </label>
      </div>
    </aside>
  )
}
