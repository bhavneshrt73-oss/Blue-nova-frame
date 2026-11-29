import { useState } from 'react'
import { EFFECT_BY_TYPE, EFFECT_CATALOG, effectDefaults } from '../../engine/effects'
import { RangeField } from './fields'

const newId = () => Math.random().toString(36).slice(2, 10)

export default function EffectsEditor({ clip, onPreview, onPatch }) {
  const effects = clip.effects || []
  const [choice, setChoice] = useState('brightness')

  const commit = (next) => onPatch({ effects: next })
  const preview = (next) => onPreview({ effects: next })

  const withParam = (index, value) =>
    effects.map((effect, i) =>
      i === index ? { ...effect, params: { ...(effect.params || {}), value } } : effect
    )

  const move = (index, direction) => {
    const target = index + direction
    if (target < 0 || target >= effects.length) return
    const next = [...effects]
    ;[next[index], next[target]] = [next[target], next[index]]
    commit(next)
  }

  return (
    <div className="stack">
      <div className="add-row">
        <select value={choice} onChange={(event) => setChoice(event.target.value)} aria-label="Effect type">
          {EFFECT_CATALOG.map((effect) => (
            <option key={effect.type} value={effect.type}>
              {effect.label}
            </option>
          ))}
        </select>
        <button
          className="tl-btn"
          onClick={() =>
            commit([
              ...effects,
              { id: newId(), type: choice, enabled: true, params: effectDefaults(choice) },
            ])
          }
        >
          Add effect
        </button>
      </div>

      {!effects.length && <p className="muted-note">No effects. Add one above.</p>}

      {effects.map((effect, index) => {
        const spec = EFFECT_BY_TYPE[effect.type] || EFFECT_BY_TYPE.brightness
        const value = Number(effect.params?.value ?? spec.default)
        return (
          <div className={`effect-row ${effect.enabled === false ? 'off' : ''}`} key={effect.id || index}>
            <div className="effect-head">
              <strong>{spec.label}</strong>
              <div className="effect-actions">
                <button
                  className={`mini-btn ${effect.enabled === false ? '' : 'active'}`}
                  onClick={() =>
                    commit(
                      effects.map((row, i) =>
                        i === index ? { ...row, enabled: row.enabled === false } : row
                      )
                    )
                  }
                  title={effect.enabled === false ? 'Enable effect' : 'Bypass effect'}
                >
                  {effect.enabled === false ? 'Off' : 'On'}
                </button>
                <button className="mini-btn" onClick={() => move(index, -1)} disabled={index === 0} title="Move up">
                  ↑
                </button>
                <button
                  className="mini-btn"
                  onClick={() => move(index, 1)}
                  disabled={index === effects.length - 1}
                  title="Move down"
                >
                  ↓
                </button>
                <button
                  className="mini-btn danger"
                  onClick={() => commit(effects.filter((_, i) => i !== index))}
                  title="Remove effect"
                >
                  ×
                </button>
              </div>
            </div>
            <RangeField
              value={value}
              min={spec.min}
              max={spec.max}
              step={spec.step}
              format={(next) => Number(next).toFixed(2)}
              onPreview={(next) => preview(withParam(index, next))}
              onCommit={(next) => commit(withParam(index, next))}
            />
          </div>
        )
      })}
    </div>
  )
}
