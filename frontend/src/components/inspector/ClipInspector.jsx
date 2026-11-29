import { clipSourceTime } from '../../engine/keyframes'
import EffectsEditor from './EffectsEditor'
import KeyframeEditor from './KeyframeEditor'
import TransformEditor from './TransformEditor'
import TransitionEditor from './TransitionEditor'
import { Field, NumberField, Percent, RangeField, Section, Toggle } from './fields'

export default function ClipInspector({ clip, asset, playhead, onPreview, onPatch }) {
  const source = clipSourceTime(clip, Math.max(clip.start, Math.min(playhead, clip.start + clip.duration)))
  const style = clip.style || {}
  const isText = clip.kind === 'text'

  return (
    <>
      <div className="inspector-title">
        <span className={`dot ${clip.kind}`} />
        <span className="inspector-name">{isText ? 'Text clip' : asset?.name || clip.name}</span>
      </div>

      <div className="chip-row">
        <Toggle
          label={clip.enabled ? 'Enabled' : 'Disabled'}
          checked={clip.enabled}
          onChange={() => onPatch({ enabled: !clip.enabled })}
          title="Include this clip in playback and export"
        />
        <Toggle
          label={clip.locked ? 'Locked' : 'Unlocked'}
          checked={clip.locked}
          tone="warn"
          onChange={() => onPatch({ locked: !clip.locked })}
          title="Prevent timeline edits"
        />
        {clip.reverse && <span className="chip">reversed</span>}
      </div>

      <Section title="Timing">
        <div className="field-row">
          <NumberField label="Start" value={clip.start} min={0} step={0.1} onCommit={(value) => onPatch({ start: value })} />
          <NumberField
            label="Duration"
            value={clip.duration}
            min={0.1}
            step={0.1}
            onCommit={(value) => onPatch({ duration: value })}
          />
        </div>
        {!isText && (
          <>
            <div className="field-row">
              <NumberField
                label="In point"
                value={clip.in_point}
                min={0}
                step={0.1}
                onCommit={(value) => onPatch({ in_point: value })}
              />
              <Field label="Source at playhead">
                <span className="readout">{source.toFixed(2)}s</span>
              </Field>
            </div>
            <RangeField
              label="Speed"
              value={clip.speed}
              min={0.05}
              max={8}
              step={0.05}
              format={(value) => `${value.toFixed(2)}×`}
              onPreview={(value) => onPreview({ speed: value })}
              onCommit={(value) => onPatch({ speed: value })}
            />
            <div className="chip-row">
              <Toggle
                label="Reverse"
                checked={!!clip.reverse}
                onChange={() => onPatch({ reverse: !clip.reverse })}
                title="Play the source backwards"
              />
            </div>
          </>
        )}
      </Section>

      {isText && (
        <Section title="Text">
          <Field label="Content">
            <textarea
              rows={2}
              value={clip.text || ''}
              onChange={(event) => onPreview({ text: event.target.value })}
              onBlur={(event) => onPatch({ text: event.target.value })}
            />
          </Field>
          <RangeField
            label="Font size"
            value={style.font_size || 64}
            min={12}
            max={220}
            step={1}
            format={(value) => `${Math.round(value)}px`}
            onPreview={(value) => onPreview({ style: { font_size: value } })}
            onCommit={(value) => onPatch({ style: { font_size: value } })}
          />
          <Field label="Color">
            <input
              type="color"
              value={style.color || '#ffffff'}
              onChange={(event) => onPatch({ style: { color: event.target.value } })}
            />
          </Field>
          <div className="field-row">
            <RangeField
              label="X"
              value={style.x ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              format={Percent}
              onPreview={(value) => onPreview({ style: { x: value } })}
              onCommit={(value) => onPatch({ style: { x: value } })}
            />
            <RangeField
              label="Y"
              value={style.y ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              format={Percent}
              onPreview={(value) => onPreview({ style: { y: value } })}
              onCommit={(value) => onPatch({ style: { y: value } })}
            />
          </div>
        </Section>
      )}

      <Section title="Transform">
        <TransformEditor clip={clip} onPreview={onPreview} onPatch={onPatch} />
      </Section>

      <Section title="Transition">
        <TransitionEditor clip={clip} onPreview={onPreview} onPatch={onPatch} />
      </Section>

      <Section title="Effects">
        <EffectsEditor clip={clip} onPreview={onPreview} onPatch={onPatch} />
      </Section>

      {!isText && (
        <Section title="Audio">
          <RangeField
            label="Volume"
            value={clip.volume ?? 1}
            min={0}
            max={2}
            step={0.01}
            format={Percent}
            onPreview={(value) => onPreview({ volume: value })}
            onCommit={(value) => onPatch({ volume: value })}
          />
          <RangeField
            label="Pan"
            value={clip.pan ?? 0}
            min={-1}
            max={1}
            step={0.01}
            format={(value) =>
              Math.abs(value) < 0.01 ? 'center' : `${value < 0 ? 'L' : 'R'} ${Math.round(Math.abs(value) * 100)}`
            }
            onPreview={(value) => onPreview({ pan: value })}
            onCommit={(value) => onPatch({ pan: value })}
          />
          <div className="field-row">
            <RangeField
              label="Fade in"
              value={clip.fade_in ?? 0}
              min={0}
              max={Math.max(0.1, Math.min(5, clip.duration))}
              step={0.05}
              format={(value) => `${value.toFixed(2)}s`}
              onPreview={(value) => onPreview({ fade_in: value })}
              onCommit={(value) => onPatch({ fade_in: value })}
            />
            <RangeField
              label="Fade out"
              value={clip.fade_out ?? 0}
              min={0}
              max={Math.max(0.1, Math.min(5, clip.duration))}
              step={0.05}
              format={(value) => `${value.toFixed(2)}s`}
              onPreview={(value) => onPreview({ fade_out: value })}
              onCommit={(value) => onPatch({ fade_out: value })}
            />
          </div>
        </Section>
      )}

      <Section title="Animation">
        <KeyframeEditor clip={clip} playhead={playhead} onPatch={onPatch} />
      </Section>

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
  )
}
