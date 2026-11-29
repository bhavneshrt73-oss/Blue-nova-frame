import { useEffect, useState } from 'react'

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

export function Section({ title, children, right }) {
  return (
    <section className="inspector-section">
      <div className="section-head">
        <h3 className="section-title">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  )
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      {label && <span>{label}</span>}
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  )
}

export function NumberField({ label, value, min, max, step = 0.1, onCommit }) {
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setDraft(value)
  }, [value, focused])
  const commit = () => {
    setFocused(false)
    const parsed = Number(draft)
    if (Number.isFinite(parsed)) {
      const next = clamp(parsed, min ?? -Infinity, max ?? Infinity)
      setDraft(next)
      onCommit(next)
    } else {
      setDraft(value)
    }
  }
  return (
    <Field label={label}>
      <input
        type="number"
        value={draft}
        step={step}
        min={min}
        max={max}
        onFocus={() => setFocused(true)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </Field>
  )
}

export function RangeField({
  label,
  value,
  min,
  max,
  step = 0.01,
  format,
  onPreview,
  onCommit,
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const shown = format ? format(draft) : draft
  return (
    <Field label={label == null ? null : `${label} · ${shown}`}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(event) => {
          const next = Number(event.target.value)
          setDraft(next)
          onPreview?.(next)
        }}
        onPointerUp={() => onCommit(draft)}
        onKeyUp={() => onCommit(draft)}
      />
    </Field>
  )
}

export function Toggle({ label, checked, onChange, title, tone }) {
  return (
    <button
      className={`chip-toggle ${checked ? 'active' : ''} ${tone || ''}`}
      onClick={onChange}
      title={title || label}
      aria-pressed={checked}
    >
      {label}
    </button>
  )
}

export function Select({ label, value, onChange, children, hint }) {
  return (
    <Field label={label} hint={hint}>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </Field>
  )
}

export function Percent(value) {
  return `${Math.round(value * 100)}%`
}
