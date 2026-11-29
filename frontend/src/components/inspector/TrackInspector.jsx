import { BLEND_MODES } from '../../engine/keyframes'
import { Field, Percent, RangeField, Section, Select, Toggle } from './fields'

export default function TrackInspector({ track, onPreview, onPatch, onDelete }) {
  const clipCount = track.clips?.length || 0

  return (
    <>
      <div className="inspector-title">
        <span className={`dot ${track.kind}`} />
        <span className="inspector-name">{track.name}</span>
        <span className="chip">{track.kind}</span>
      </div>

      <div className="chip-row">
        <Toggle
          label="Visible"
          checked={track.visible}
          onChange={() => onPatch({ visible: !track.visible })}
          title="Show the track's visual output"
        />
        <Toggle
          label="Enabled"
          checked={track.enabled}
          onChange={() => onPatch({ enabled: !track.enabled })}
          title="Include the track in playback and export"
        />
        <Toggle
          label="Locked"
          checked={track.locked}
          tone="warn"
          onChange={() => onPatch({ locked: !track.locked })}
          title="Prevent edits on this track"
        />
        <Toggle
          label="Muted"
          checked={track.muted}
          tone="danger"
          onChange={() => onPatch({ muted: !track.muted })}
          title="Silence the track"
        />
        {track.kind === 'audio' && (
          <Toggle
            label="Solo"
            checked={track.solo}
            tone="ok"
            onChange={() => onPatch({ solo: !track.solo })}
            title="Isolate this audio track"
          />
        )}
      </div>

      <Section title="Track">
        <Field label="Name">
          <input
            type="text"
            defaultValue={track.name}
            key={track.name}
            onBlur={(event) => {
              const value = event.target.value.trim()
              if (value && value !== track.name) onPatch({ name: value })
            }}
          />
        </Field>
        {track.kind !== 'audio' && (
          <RangeField
            label="Opacity"
            value={track.opacity ?? 1}
            min={0}
            max={1}
            step={0.01}
            format={Percent}
            onPreview={(value) => onPreview({ opacity: value })}
            onCommit={(value) => onPatch({ opacity: value })}
          />
        )}
        {track.kind !== 'audio' && (
          <Select
            label="Blend mode"
            value={track.blend_mode || 'normal'}
            onChange={(value) => onPatch({ blend_mode: value })}
            hint="Composited in both the preview and the ffmpeg export."
          >
            {BLEND_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </Select>
        )}
        <RangeField
          label="Volume"
          value={track.volume ?? 1}
          min={0}
          max={2}
          step={0.01}
          format={Percent}
          onPreview={(value) => onPreview({ volume: value })}
          onCommit={(value) => onPatch({ volume: value })}
        />
        <RangeField
          label="Height"
          value={track.height ?? 58}
          min={40}
          max={140}
          step={1}
          format={(value) => `${Math.round(value)}px`}
          onPreview={(value) => onPreview({ height: value })}
          onCommit={(value) => onPatch({ height: value })}
        />
      </Section>

      <Section title="Contents">
        <div className="meta-grid">
          <div>
            <dt>Clips</dt>
            <dd>{clipCount}</dd>
          </div>
          <div>
            <dt>Stack</dt>
            <dd>#{track.position}</dd>
          </div>
        </div>
        <button className="tl-btn danger block" onClick={onDelete}>
          Delete track
        </button>
      </Section>
    </>
  )
}
