import { DEFAULT_TRANSFORM } from '../../engine/keyframes'
import { Percent, RangeField } from './fields'

export default function TransformEditor({ clip, onPreview, onPatch }) {
  const transform = { ...DEFAULT_TRANSFORM, ...(clip.transform || {}) }
  const set = (key, value) => onPreview({ transform: { [key]: value } })
  const commit = (key, value) => onPatch({ transform: { [key]: value } })

  return (
    <div className="stack">
      <div className="field-row">
        <RangeField
          label="Position X"
          value={transform.positionX}
          min={-1}
          max={1}
          step={0.01}
          format={Percent}
          onPreview={(value) => set('positionX', value)}
          onCommit={(value) => commit('positionX', value)}
        />
        <RangeField
          label="Position Y"
          value={transform.positionY}
          min={-1}
          max={1}
          step={0.01}
          format={Percent}
          onPreview={(value) => set('positionY', value)}
          onCommit={(value) => commit('positionY', value)}
        />
      </div>
      <div className="field-row">
        <RangeField
          label="Scale X"
          value={transform.scaleX}
          min={0.05}
          max={3}
          step={0.01}
          format={(value) => `${value.toFixed(2)}×`}
          onPreview={(value) => set('scaleX', value)}
          onCommit={(value) => commit('scaleX', value)}
        />
        <RangeField
          label="Scale Y"
          value={transform.scaleY}
          min={0.05}
          max={3}
          step={0.01}
          format={(value) => `${value.toFixed(2)}×`}
          onPreview={(value) => set('scaleY', value)}
          onCommit={(value) => commit('scaleY', value)}
        />
      </div>
      <RangeField
        label="Rotation"
        value={transform.rotation}
        min={-180}
        max={180}
        step={1}
        format={(value) => `${Math.round(value)}°`}
        onPreview={(value) => set('rotation', value)}
        onCommit={(value) => commit('rotation', value)}
      />
      <RangeField
        label="Opacity"
        value={transform.opacity}
        min={0}
        max={1}
        step={0.01}
        format={Percent}
        onPreview={(value) => set('opacity', value)}
        onCommit={(value) => commit('opacity', value)}
      />
    </div>
  )
}
