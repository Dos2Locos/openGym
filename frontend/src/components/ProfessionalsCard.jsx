import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { useUI } from '../store/useUI.js'
import { confirmSheet } from '../sheets.jsx'
import { Button, Row, Section, Switch } from './ui.jsx'
import { passwordError } from './PasswordAuth.jsx'
import HealthNotice from './HealthNotice.jsx'
import ProfessionalAccess from './ProfessionalAccess.jsx'

// Settings → Account → Professionals (B3). Here the athlete, and only the athlete, decides who
// reads what: a request from an admin gives nothing until it is accepted, and accepting ticks no
// scope for you. Everything goes through /api/me/pro; offline, nothing is sent.

export const SCOPE_INFO = [
  { id: 'training', title: () => t('Training'), text: () => t('Your routines and your latest sessions: exercises, sets, weights and reps. Not your notes, photos, weight or measurements.') },
  { id: 'health', title: () => t('Health'), text: () => t('The health data you record, such as injuries and limitations. It needs your explicit agreement.') }
]

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false
const scopeText = scopes => scopes?.length ? scopes.map(s => SCOPE_INFO.find(x => x.id === s)?.title() || s).join(' · ') : t('Nothing shared yet')

/**
 * The sheet where scopes are chosen: accepting, changing, or redeeming. Nothing starts ticked.
 * Ticking Health opens the health notice (X1), which has to be accepted with its own empty tick,
 * and the declaration of being of age if the account never made it; a link that already shares
 * Health under the current notice asks for nothing more.
 */
function ScopeSheet({ title, lead, initial = [], standing = false, notice, proName, withCode, confirmText, onSubmit, close }) {
  const [scopes, setScopes] = useState(initial)
  const [code, setCode] = useState('')
  const [agree, setAgree] = useState(false)
  const [ofAge, setOfAge] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const flip = id => setScopes(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  const adult = !!notice?.adult
  const needsNotice = scopes.includes('health') && !standing
  const incomplete = needsNotice && (!agree || (!adult && !ofAge))
  const go = async () => {
    if (offline()) { setErr(t('This needs a connection.')); return }
    setBusy(true); setErr('')
    try {
      await onSubmit({ scopes, ...(withCode ? { code } : {}), ...(needsNotice ? { healthNotice: notice?.version, ...(adult ? {} : { adult: true }) } : {}) })
      close()
    } catch (e) {
      setErr(e?.status === 429 ? passwordError(e) : e?.data?.code === 'adult' ? t('Sharing health data needs you to declare that you are of legal age.') : (e?.message || t('Could not save')))
      setBusy(false)
    }
  }
  return <>
    <h3>{title}</h3>
    <div className="adm-lead">{lead}</div>
    {withCode && <input className="input" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={code}
      placeholder={t('Code')} aria-label={t('Code')} onChange={e => setCode(e.target.value)} />}
    <Section>
      {SCOPE_INFO.map(x => <Row key={x.id} title={x.title()} subtitle={x.text()}>
        <Switch checked={scopes.includes(x.id)} disabled={x.disabled} onChange={() => flip(x.id)} aria-label={x.title()} />
      </Row>)}
    </Section>
    {needsNotice && <HealthNotice name={proName || t('this professional')} adult={adult} agree={agree} setAgree={setAgree} ofAge={ofAge} setOfAge={setOfAge} />}
    {err && <div role="alert" style={{ color: 'var(--red)', margin: '8px 0' }}>{err}</div>}
    <Button variant="primary" disabled={busy || incomplete || (withCode && !code.trim())} onClick={go}>{confirmText}</Button>
    <Button onClick={close}>{t('Cancel')}</Button>
  </>
}

export default function ProfessionalsCard() {
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const [d, setD] = useState(null)
  const [error, setError] = useState(false)
  const load = () => api('/api/me/pro').then(r => { setD(r); setError(false) }).catch(() => setError(true))
  useEffect(() => { load() }, [])

  const needs = () => { if (offline()) { toast(t('This needs a connection.')); return true } return false }
  const patch = (l, body) => api('/api/me/pro/links/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify(body) })
  const notice = d?.healthNotice
  const accept = l => { if (!needs()) openSheet(close => <ScopeSheet close={close} notice={notice} proName={l.professional.name} title={t('{0} asks to link with you', l.professional.name)}
    lead={t('Nothing is shared until you choose. Tick what you are happy to share; you can change it or end the link whenever you like.')}
    confirmText={t('Accept')} onSubmit={({ scopes, ...more }) => patch(l, { scopes, ...more }).then(() => { toast(t('Linked with {0}', l.professional.name)); load() })} />) }
  const change = l => { if (!needs()) openSheet(close => <ScopeSheet close={close} notice={notice} proName={l.professional.name} title={t('What {0} can see', l.professional.name)}
    lead={t('Unticking something stops it at once. The link stays.')} initial={l.scopes} standing={!!l.healthStanding}
    confirmText={t('Save')} onSubmit={({ scopes, ...more }) => patch(l, { scopes, ...more }).then(() => { toast(t('Saved')); load() })} />) }
  const redeem = () => { if (!needs()) openSheet(close => <ScopeSheet close={close} notice={notice} withCode title={t('Link with a code')}
    lead={t('A professional gave you a code. Entering it links you with them, and you choose what they can see.')}
    confirmText={t('Link')} onSubmit={({ scopes, code, ...more }) => api('/api/me/pro/redeem', { method: 'POST', body: JSON.stringify({ code, scopes, ...more }) }).then(() => { toast(t('Linked')); load() })} />) }
  // One gesture and a short confirmation: taking Health back asks for no more than giving it did.
  const stopHealth = l => { if (!needs()) confirmSheet({
    title: t('Stop sharing health data with {0}?', l.professional.name),
    message: t('They lose access to it now, on their very next request. The rest of the link stays.'),
    confirmText: t('Stop sharing'), danger: true,
    onConfirm: () => patch(l, { scopes: l.scopes.filter(x => x !== 'health') }).then(() => { toast(t('Health data is no longer shared')); load() }).catch(e => toast(e.message)) }) }
  const seen = () => openSheet(close => <ProfessionalAccess close={close} />)
  const end = (l, pending) => { if (!needs()) confirmSheet({
    title: pending ? t('Decline the request from {0}?', l.professional.name) : t('End the link with {0}?', l.professional.name),
    message: pending ? t('They will be told it was declined.') : t('They stop seeing your data now. Entries already in your access record stay.'),
    confirmText: pending ? t('Decline') : t('End the link'), danger: true,
    onConfirm: () => api('/api/me/pro/links/' + encodeURIComponent(l.id), { method: 'DELETE' }).then(() => { toast(pending ? t('Request declined') : t('Link ended')); load() }).catch(e => toast(e.message)) }) }

  const links = d?.links || []
  const pending = links.filter(l => l.status === 'pending')
  const active = links.filter(l => l.status === 'active')
  return <Section title={t('Professionals')}
    footer={t('A professional sees only what you tick here, only while the link lasts, and each reading is recorded. Nobody can link you without your answer.')}>
    {error && !d && <Row icon="warning" iconTint="var(--orange)" title={t('Could not load')} accessory="chevron" onClick={load} />}
    {pending.map(l => <Row key={l.id} icon="personCircle" iconTint="var(--orange)" title={t('{0} asks to link with you', l.professional.name)}
      subtitle={t('Nothing is shared until you accept.')}>
      <Button size="sm" variant="primary" onClick={() => accept(l)}>{t('Review')}</Button>
      <Button size="sm" onClick={() => end(l, true)}>{t('Decline')}</Button>
    </Row>)}
    {active.map(l => <Row key={l.id} icon="person" iconTint="var(--blue)" title={l.professional.name}
      subtitle={scopeText(l.scopes) + (l.scopes.includes('health') && !l.healthStanding ? ' · ' + t('Health: waiting for your agreement') : '')}>
      {l.scopes.includes('health') && <Button size="sm" onClick={() => stopHealth(l)}>{t('Stop sharing health')}</Button>}
      <Button size="sm" onClick={() => change(l)}>{l.scopes.includes('health') && !l.healthStanding ? t('Review') : t('Change')}</Button>
      <Button size="sm" variant="danger" onClick={() => end(l, false)}>{t('End')}</Button>
    </Row>)}
    {(d?.ended || []).map(l => <Row key={l.id} icon="info" iconTint="var(--grey)" title={t('{0} ended the link', l.professional.name)} />)}
    {d && !links.length && !(d.ended || []).length && <Row icon="info" iconTint="var(--grey)" title={t('No professionals linked')} />}
    <Row icon="qr" iconTint="var(--acc)" title={t('Link with a code')} subtitle={t('A professional gave you a code.')} accessory="chevron" onClick={redeem} />
    <Row icon="shield" iconTint="var(--indigo)" title={t('Who has seen my data')} subtitle={t('Every reading by a professional, and a download of it.')} accessory="chevron" onClick={seen} />
  </Section>
}
