import { Check } from './ui.jsx'

// A declaration the person makes with a tick that starts empty (X1: the age at sign-up, being of
// age before health is shared, the acceptance of a notice). Tapping the words ticks it too.
export default function Declaration({ checked, onChange, children, hint }) {
  return <div style={{ margin: '12px 0', textAlign: 'start' }}>
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }} onClick={() => onChange(!checked)}>
      <Check checked={checked} onChange={onChange} label={typeof children === 'string' ? children : undefined} />
      <span>{children}</span>
    </div>
    {hint && <div className="dim small" style={{ marginTop: 4, marginInlineStart: 34 }}>{hint}</div>}
  </div>
}
