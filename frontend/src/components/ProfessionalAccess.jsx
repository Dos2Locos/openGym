import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { dateLocale } from '../lib/i18n-core.js'
import { Button, Row, Section } from './ui.jsx'

// Settings → Professionals → “Who has seen my data” (X1): the athlete's own record of every
// professional read, newest first and loaded as asked, with a download of it and of the health
// consents. The server answers only for the signed-in account; nothing here names another.

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false

/** What a route's read means, in words. A route this build does not know reads as the general one. */
export const readWords = route => /\/training$/.test(String(route || ''))
  ? t('Read your routines and latest sessions')
  : /\/health$/.test(String(route || '')) ? t('Read your health data') : t('Read your data')
const scopeWord = s => s === 'health' ? t('Health') : s === 'training' ? t('Training') : String(s || '')
const when = ts => { try { return new Date(ts).toLocaleString(dateLocale()) } catch { return String(ts || '') } }

/** Saves `data` as a file the person can keep. */
function saveFile(name, data) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  a.download = name; a.click(); URL.revokeObjectURL(a.href)
}

export default function ProfessionalAccess({ close }) {
  const [rows, setRows] = useState(null)
  const [next, setNext] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = async before => {
    if (offline()) { setErr(t('This needs a connection.')); return }
    setBusy(true); setErr('')
    try {
      const r = await api('/api/me/pro/access' + (before ? '?before=' + encodeURIComponent(before) : ''))
      setRows(old => [...(before ? old || [] : []), ...(r.entries || [])]); setNext(r.next ?? null)
    } catch (e) { setErr(e?.message || t('Could not load')) }
    setBusy(false)
  }
  useEffect(() => { load() }, [])
  const download = async () => {
    if (offline()) { setErr(t('This needs a connection.')); return }
    setErr('')
    try { saveFile('opengym-who-saw-my-data.json', await api('/api/me/pro/access/export')) }
    catch (e) { setErr(e?.message || t('Could not save')) }
  }
  return <>
    <h3>{t('Who has seen my data')}</h3>
    <div className="adm-lead">{t('Every time a professional you are linked with read something of yours. Newest first.')}</div>
    {err && <div role="alert" style={{ color: 'var(--red)', margin: '8px 0' }}>{err}</div>}
    <Section>
      {rows && !rows.length && <Row icon="info" iconTint="var(--grey)" title={t('Nobody has read your data yet.')} />}
      {(rows || []).map(r => <Row key={r.id} icon="shield" iconTint="var(--blue)" title={r.professionalName || t('A professional')}
        subtitle={[scopeWord(r.scope), readWords(r.route), when(r.ts)].join(' · ')} />)}
    </Section>
    {next != null && <Button disabled={busy} onClick={() => load(next)}>{t('Show more')}</Button>}
    <Button onClick={download}>{t('Download my record')}</Button>
    <div className="dim small" style={{ margin: '6px 0 10px' }}>{t('The file holds these readings and your health agreements, only yours.')}</div>
    <Button onClick={close}>{t('Close')}</Button>
  </>
}
