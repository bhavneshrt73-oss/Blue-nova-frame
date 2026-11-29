import { formatTimecode, projectRange } from '../../engine/timeline'
import { Field, Section } from './fields'

const RESOLUTIONS = [
  { label: '1280 × 720 · 16:9', width: 1280, height: 720 },
  { label: '1920 × 1080 · 16:9', width: 1920, height: 1080 },
  { label: '1080 × 1920 · 9:16', width: 1080, height: 1920 },
  { label: '1080 × 1080 · 1:1', width: 1080, height: 1080 },
]

const FPS_OPTIONS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]

export default function SequenceInspector({
  project,
  tracks,
  playhead,
  onPatchProject,
  onSetIn,
  onSetOut,
  onClearRange,
  onAddMarker,
  onPatchMarker,
  onDeleteMarker,
  onSeek,
}) {
  const markers = project.markers || []
  const { start, stop } = projectRange(project, tracks)
  const clips = tracks.reduce((sum, track) => sum + (track.clips?.length || 0), 0)

  return (
    <>
      <div className="inspector-title">
        <span className="dot video" />
        <span className="inspector-name">Sequence</span>
      </div>

      <Section title="Format">
        <Field label="Resolution">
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
        </Field>
        <div className="field-row">
          <Field label="Frame rate">
            <select value={project.fps} onChange={(event) => onPatchProject({ fps: Number(event.target.value) })}>
              {FPS_OPTIONS.map((fps) => (
                <option key={fps} value={fps}>
                  {fps} fps
                </option>
              ))}
            </select>
          </Field>
          <Field label="Background">
            <input
              type="color"
              value={project.background || '#000000'}
              onChange={(event) => onPatchProject({ background: event.target.value })}
            />
          </Field>
        </div>
        <div className="meta-grid">
          <div>
            <dt>Tracks</dt>
            <dd>{tracks.length}</dd>
          </div>
          <div>
            <dt>Clips</dt>
            <dd>{clips}</dd>
          </div>
        </div>
      </Section>

      <Section title="Playback range">
        <div className="range-readout">
          <span>{formatTimecode(start, project.fps)}</span>
          <span className="muted-note">→</span>
          <span>{formatTimecode(stop, project.fps)}</span>
        </div>
        <div className="chip-row">
          <button className="tl-btn" onClick={() => onSetIn(playhead)} title="Set in point at playhead">
            Set in
          </button>
          <button className="tl-btn" onClick={() => onSetOut(playhead)} title="Set out point at playhead">
            Set out
          </button>
          <button className="tl-btn ghost" onClick={onClearRange} title="Use the whole timeline">
            Clear
          </button>
        </div>
      </Section>

      <Section
        title="Markers"
        right={
          <button className="mini-btn" onClick={() => onAddMarker(playhead)} title="Add marker at playhead">
            + Add
          </button>
        }
      >
        {!markers.length && <p className="muted-note">No markers yet. Press M to drop one.</p>}
        {markers.map((marker) => (
          <div className="marker-row" key={marker.id} data-testid={`marker-row-${marker.id}`}>
            <input
              type="color"
              value={marker.color || '#fbbf24'}
              onChange={(event) => onPatchMarker(marker.id, { color: event.target.value })}
              aria-label="Marker color"
            />
            <input
              type="text"
              defaultValue={marker.label}
              key={marker.label}
              onBlur={(event) => {
                const value = event.target.value.trim()
                if (value && value !== marker.label) onPatchMarker(marker.id, { label: value })
              }}
              aria-label="Marker label"
            />
            <input
              type="number"
              step="0.1"
              min="0"
              defaultValue={marker.time}
              key={marker.time}
              onBlur={(event) => onPatchMarker(marker.id, { time: Number(event.target.value) })}
              aria-label="Marker time"
            />
            <button className="mini-btn" onClick={() => onSeek(marker.time)} title="Jump to marker">
              Go
            </button>
            <button className="mini-btn danger" onClick={() => onDeleteMarker(marker.id)} title="Delete marker">
              ×
            </button>
          </div>
        ))}
      </Section>

      <Section title="Shortcuts">
        <dl className="shortcut-list">
          <div><dt>Space</dt><dd>play / pause</dd></div>
          <div><dt>S</dt><dd>split at playhead</dd></div>
          <div><dt>D</dt><dd>duplicate clip</dd></div>
          <div><dt>Del</dt><dd>delete clip</dd></div>
          <div><dt>Shift+Del</dt><dd>ripple delete</dd></div>
          <div><dt>Alt+drag</dt><dd>slip source</dd></div>
          <div><dt>Ctrl+drag</dt><dd>slide edit</dd></div>
          <div><dt>I / O</dt><dd>set in / out</dd></div>
          <div><dt>M</dt><dd>add marker</dd></div>
          <div><dt>N</dt><dd>toggle snapping</dd></div>
          <div><dt>← / →</dt><dd>step one frame</dd></div>
          <div><dt>Ctrl+Z</dt><dd>undo</dd></div>
        </dl>
      </Section>
    </>
  )
}
