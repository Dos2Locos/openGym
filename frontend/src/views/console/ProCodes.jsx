import { useEffect, useState } from 'react'
import { useUI } from '../../store/useUI.js'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { confirmSheet } from '../../sheets.jsx'
import { Button } from '../../components/ui.jsx'
import { PageHeader, DataTable, ErrorState, Loading, EmptyState, Pill } from './ui.jsx'

// A professional's codes. The full value exists only in the response that creates it: it is shown
// once, in a locked sheet, and the list afterwards has only the last four characters.

function NewCodeSheet({ code, expiresAt, maxUses, close }) {
  const toast = useUI(s => s.toast)
  const copy = () => { navigator.clipboard?.writeText(code).catch(() => {}); toast(t('Copied')) }
  return <>
    <h3>{t('Your new code')}</h3>
    <div className="adm-lead">
      {t('Give it to the athlete. They enter it in Settings and choose what to share, if anything. It works until {0}', new Date(expiresAt).toLocaleString())}
      {maxUses ? ' · ' + t('{0} uses', maxUses) : ''}. {t('It will not be shown again.')}
    </div>
    <button className="adm-code" style={{ fontSize: 22, width: '100%', padding: '14px 0' }} onClick={copy} aria-label={t('Copy code')}>{code}</button>
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}

export default function ProCodes() {
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [days, setDays] = useState(14)
  const [uses, setUses] = useState('')
  const load = () => api('/api/pro/codes').then(r => { setRows(r.codes || []); setError(null) }).catch(e => setError(e.message || t('Could not load')))
  useEffect(() => { load() }, [])

  const create = () => api('/api/pro/codes', { method: 'POST', body: JSON.stringify({ days: Number(days), maxUses: uses ? Number(uses) : null }) })
    .then(r => { load(); openSheet(done => <NewCodeSheet {...r.code} close={done} />, { locked: true }) })
    .catch(e => toast(e.message))
  const revoke = c => confirmSheet({
    title: t('Revoke the code ending {0}?', c.last4),
    message: t('Nobody can use it from now on. Athletes who already linked with it stay linked.'),
    confirmText: t('Revoke'), danger: true,
    onConfirm: () => api('/api/pro/codes/' + encodeURIComponent(c.id), { method: 'DELETE' }).then(() => { toast(t('Code revoked')); load() }).catch(e => toast(e.message))
  })

  const columns = [
    { key: 'code', label: t('Code'), primary: true, render: c => <span className="adm-code">…{c.last4}</span> },
    { key: 'expires', label: t('Expires'), render: c => new Date(c.expiresAt).toLocaleDateString() },
    { key: 'uses', label: t('Uses'), align: 'end', render: c => c.maxUses ? c.uses + ' / ' + c.maxUses : String(c.uses) },
    { key: 'state', label: t('State'), render: c => c.active ? <Pill tone="acc">{t('active')}</Pill> : <Pill>{t('inactive')}</Pill> },
    { key: 'act', label: '', align: 'end', render: c => c.active && <Button size="sm" variant="danger" onClick={e => { e.stopPropagation(); revoke(c) }}>{t('Revoke')}</Button> }
  ]
  return <>
    <PageHeader title={t('Link codes')} sub={t('A code lets an athlete link with you. They choose what to share.')} />
    <section className="con-panel">
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
        <label>{t('Valid for (days)')}<input type="number" min="1" max="30" value={days} onChange={e => setDays(e.target.value)} /></label>
        <label>{t('Maximum uses (optional)')}<input type="number" min="1" value={uses} onChange={e => setUses(e.target.value)} /></label>
        <Button variant="primary" icon="plus" onClick={create}>{t('Make a code')}</Button>
      </div>
    </section>
    {error && <ErrorState message={error} onRetry={load} stale={!!rows} />}
    {!rows && !error && <Loading />}
    {rows && (rows.length === 0
      ? <EmptyState icon="qr" title={t('No codes yet')}>{t('Make one above and give it to an athlete.')}</EmptyState>
      : <div className="con-tablewrap"><DataTable columns={columns} rows={rows} rowKey={c => c.id} /></div>)}
  </>
}
