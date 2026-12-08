import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { fmtDaysAgo, todayISO } from '../../lib/format.js'
import { compareAttention, healthPillState, studentSignals } from '../../lib/student-signals.js'
import { confirmSheet } from '../../sheets.jsx'
import { useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { Button, SearchField } from '../../components/ui.jsx'
import { PageHeader, DataTable, ErrorState, Loading, EmptyState, Pill } from './ui.jsx'
import { ScopePills } from './ProfessionalPage.jsx'
import { HEALTH_READABLE, readsFor } from './pro-reads.js'

// The students who linked with the signed-in professional, and what is worth knowing before
// opening one: when they last trained, how many sessions this week, whether the last one ended
// short. The signals come from the training reading the student allows (one entry in their access
// record per reading, so few, shared with the student page, never polled); what each student shares
// is theirs to choose, shown as they set it.

const SORTS = ['attention', 'name', '-name', 'last', '-last', 'since', '-since']

export function HealthPill({ scopes, healthStanding }) {
  const state = healthPillState({ scopes, healthStanding, readable: HEALTH_READABLE })
  if (state === 'stale') return <Pill tone="warn">{t('Health consent expired')}</Pill>
  if (state === 'unread') return <Pill>{t('Health shared · not readable yet')}</Pill>
  return null
}

const reasonText = (s, since) => {
  if (!s?.reason) return null
  if (s.reason === 'incomplete') return t('Last session incomplete')
  if (s.reason === 'never') return t('Has not trained since linking')
  return t('{0} days without training', s.daysSince)
}

const BY = { admin: () => t('Asked by the administrator'), professional: () => t('Asked by you'), athlete: () => t('Asked by the student') }

export default function ProStudents() {
  const nav = useNavigate()
  const userId = useStore(s => s.user?.id)
  const toast = useUI(s => s.toast)
  const reads = readsFor(userId)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [sig, setSig] = useState({})   // student id -> { state: 'ok' | 'unreadable', training }
  const today = todayISO()
  const load = useCallback(() => api('/api/pro/athletes')
    .then(r => { setData({ athletes: r.athletes || [], pending: r.pending || [] }); setError(null) })
    .catch(e => setError(e.message || t('Could not load'))), [])
  useEffect(() => { load() }, [load])

  // The readings: only students who share training, through the shared cache. They run when the
  // list arrives and on "Refresh", never because of a search or a sort.
  const readAll = useCallback((refresh, athletes) => {
    for (const a of athletes.filter(a => a.scopes.includes('training'))) {
      const id = a.athlete.id
      reads.get(id, { refresh })
        .then(training => setSig(s => ({ ...s, [id]: { state: 'ok', training } })))
        .catch(() => setSig(s => ({ ...s, [id]: { state: 'unreadable' } })))
    }
  }, [reads])
  useEffect(() => { if (data) readAll(false, data.athletes) }, [data, readAll])
  const refresh = () => { setSig({}); if (data) readAll(true, data.athletes); load() }

  const [params, setParams] = useSearchParams()
  const q = params.get('q') || ''
  const sort = SORTS.includes(params.get('s')) ? params.get('s') : 'attention'
  const set = (k, v) => setParams(p => { const n = new URLSearchParams(p); if (v && !(k === 's' && v === 'attention')) n.set(k, v); else n.delete(k); return n }, { replace: true })

  const items = useMemo(() => (data?.athletes || []).map(a => {
    const state = !a.scopes.includes('training') ? 'no-scope' : (sig[a.athlete.id]?.state || 'loading')
    return { ...a, name: a.athlete.name, state, signals: state === 'ok' ? studentSignals(sig[a.athlete.id].training, { linkedSince: a.since, today }) : null }
  }), [data, sig, today])
  const needle = q.trim().toLowerCase()
  const shown = useMemo(() => {
    const dir = sort.startsWith('-') ? -1 : 1
    const key = sort.replace(/^-/, '')
    const cmp = {
      attention: compareAttention,
      name: (a, b) => a.name.localeCompare(b.name),
      last: (a, b) => String(a.signals?.lastDate || '').localeCompare(String(b.signals?.lastDate || '')),
      since: (a, b) => String(a.since).localeCompare(String(b.since))
    }[key]
    return items.filter(r => !needle || r.name.toLowerCase().includes(needle)).sort((a, b) => (key === 'attention' ? 1 : dir) * cmp(a, b))
  }, [items, needle, sort])

  const lastCell = r => r.state === 'no-scope' ? <span className="dim">{t('Does not share their training')}</span>
    : r.state === 'loading' ? <span className="dim">…</span>
    : r.state === 'unreadable' ? <span className="dim">{t('Could not be read')}</span>
    : r.signals.lastDate ? fmtDaysAgo(r.signals.lastDate, today) : <span className="dim">{t('No sessions')}</span>
  const columns = [
    { key: 'name', label: t('Name'), sort: true, primary: true, render: r => <>
      <div className="con-cell-t"><span>{r.name}</span></div>
      {r.signals?.reason && <div className="con-row-s con-why">{reasonText(r.signals)}</div>}
    </> },
    { key: 'scopes', label: t('Shared with you'), render: r => <span className="con-pills">
      <ScopePills scopes={r.scopes.filter(s => s !== 'health')} />
      <HealthPill scopes={r.scopes} healthStanding={r.healthStanding} />
    </span> },
    { key: 'last', label: t('Last session'), sort: true, render: lastCell },
    { key: 'week', label: t('Sessions in 7 days'), align: 'end', render: r => r.signals ? r.signals.sessions7 : '–' },
    { key: 'incomplete', label: t('Incomplete'), render: r => r.signals?.lastSummary?.incomplete ? <Pill tone="warn">{t('Incomplete')}</Pill> : '' },
    { key: 'since', label: t('Linked'), sort: true, render: r => (r.since ? new Date(r.since).toLocaleDateString() : '–') }
  ]

  const cancel = p => confirmSheet({
    title: t('Cancel the request to {0}?', p.athlete.name),
    message: t('{0} will no longer see it in Settings. You can ask again later.', p.athlete.name),
    confirmText: t('Cancel request'), danger: true,
    onConfirm: () => api('/api/pro/links/' + encodeURIComponent(p.linkId) + '?pending=1', { method: 'DELETE' })
      .then(() => { toast(t('Request cancelled')); load() })
      .catch(e => { if (e.status === 404) { toast(t('The link changed. Reloading.')); load() } else toast(e.message || t('Could not load')) })
  })
  const pendingCols = [
    { key: 'name', label: t('Name'), primary: true, render: p => p.athlete.name },
    { key: 'by', label: t('Asked by'), render: p => (BY[p.requestedBy] || BY.athlete)() },
    { key: 'since', label: t('Asked'), render: p => (p.since ? new Date(p.since).toLocaleDateString() : '–') },
    { key: 'act', label: '', align: 'end', render: p => <Button size="sm" onClick={() => cancel(p)}>{t('Cancel request')}</Button> }
  ]

  const reading = items.some(r => r.scopes.includes('training'))
  const none = data && data.athletes.length === 0
  return <>
    <PageHeader title={t('Students')} sub={t('Students who linked with you and chose what to share. You see only that.')}
      actions={<Button size="sm" icon="reset" onClick={refresh}>{t('Refresh')}</Button>} />
    {error && <ErrorState message={error} onRetry={load} stale={!!data} />}
    {!data && !error && <Loading />}
    {data && (none
      ? <EmptyState icon="person" title={t('No students yet')}>{t('Make a code under Link codes and give it to a student. They enter it in Settings and choose what to share.')}</EmptyState>
      : <>
        <div className="con-toolbar">
          <SearchField value={q} placeholder={t('Search by name')} aria-label={t('Search by name')} onChange={e => set('q', e.target.value)} onClear={() => set('q', '')} />
          <select className="con-select" value={sort.replace(/^-/, '') === 'attention' ? 'attention' : sort} aria-label={t('Sort by')} onChange={e => set('s', e.target.value)}>
            <option value="attention">{t('Needs attention')}</option>
            <option value="name">{t('Name')}</option>
            <option value="-last">{t('Last session')}</option>
            <option value="since">{t('Linked')}</option>
          </select>
        </div>
        {reading && <div className="con-count">{t('Every reading is entered in the student’s access record.')}</div>}
        {shown.length === 0 ? <EmptyState icon="magnifier" title={t('No one matches.')}>{t('Try another name.')}</EmptyState> : <div className="con-tablewrap">
          <DataTable columns={columns} rows={shown} sort={sort === 'attention' ? null : sort} onSort={v => set('s', v)} rowKey={r => r.linkId}
            onRowClick={r => nav('/console/pro/students/' + encodeURIComponent(r.athlete.id))}
            rowLabel={r => t('Open {0}', r.name)} />
        </div>}
      </>)}
    {data && data.pending.length > 0 && <section className="con-pending">
      <h2 className="adm-group-t">{t('Pending')}</h2>
      <div className="con-count">{t('Requests the student has not answered. They give no access until they accept.')}</div>
      <div className="con-tablewrap"><DataTable columns={pendingCols} rows={data.pending} rowKey={p => p.linkId} /></div>
    </section>}
  </>
}
