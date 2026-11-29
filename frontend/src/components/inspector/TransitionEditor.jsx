import { EASINGS, TRANSITION_LABELS, TRANSITION_TYPES, transitionSettings } from '../../engine/keyframes'
import { RangeField, Select } from './fields'

export default function TransitionEditor({ clip, onPreview, onPatch }) {
  const settings = transitionSettings(clip)
  const set = (patch) => onPatch({ transition: patch })

  return (
    <div className="stack">
      <Select
        label="Incoming transition"
        value={settings.type}
        onChange={(value) => set({ type: value })}
        hint="Applied over the first seconds of this clip, above the layer beneath."
      >
        {TRANSITION_TYPES.map((type) => (
          <option key={type} value={type}>
            {TRANSITION_LABELS[type]}
          </option>
        ))}
      </Select>
      {settings.type !== 'none' && (
        <>
          <RangeField
            label="Duration"
            value={settings.duration}
            min={0.05}
            max={Math.max(0.5, Math.min(5, clip.duration))}
            step={0.05}
            format={(value) => `${value.toFixed(2)}s`}
            onPreview={(value) => onPreview({ transition: { duration: value } })}
            onCommit={(value) => onPatch({ transition: { duration: value } })}
          />
          <Select label="Easing" value={settings.easing} onChange={(value) => set({ easing: value })}>
            {EASINGS.map((easing) => (
              <option key={easing} value={easing}>
                {easing === 'none' ? 'Linear' : easing}
              </option>
            ))}
          </Select>
        </>
      )}
    </div>
  )
}
