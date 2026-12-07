import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { SearchField } from '../../components/ui.jsx'
import { PageHeader, DataTable, ErrorState, Loading, EmptyState } from './ui.jsx'
import { ScopePills } from './ProfessionalPage.jsx'

// The athletes who linked with the signed-in professional. What each shares is the athlete's
// choice, shown here as they set it.
export default function ProStudents() {
  const nav = useNavigate()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const load = () => api('/api/pro/athletes').then(r => { setRows(r.athletes || []); setError(null) }).catch(e => setError(e.message || t('Could not load')))
  useEffect(() => { load() }, [])
  const [params, setParams] = useSearchParams()
  const q = params.get('q') || ''
  const sort = params.get('s') || 'name'
  const set = (k, v) => setParams(p => { const n = new URLSearchParams(p); if (v && !(k === 's' && v === 'name')) n.set(k, v); else n.delete(k); return n }, { replace: true })
  const needle = q.trim().toLowerCase()
  const shown = (rows || []).filter(r => !needle || r.athlete.name.toLowerCase().includes(needle))
    .sort((a, b) => (sort.startsWith('-') ? -1 : 1) * (sort.replace(/^-/, '') === 'since' ? String(a.since).localeCompare(String(b.since)) : a.athlete.name.localeCompare(b.athlete.name)))
  const columns = [
    { key: 'name', label: t('Name'), sort: true, primary: true, render: r => r.athlete.name },
    { key: 'scopes', label: t('Shared with you'), render: r => <ScopePills scopes={r.scopes} /> },
    { key: 'since', label: t('Linked'), sort: true, render: r => (r.since ? new Date(r.since).toLocaleDateString() : '–') }
  ]
  return <>
    <PageHeader title={t('Students')} sub={t('Athletes who linked with you and chose what to share. You see only that.')} />
    {error && <ErrorState message={error} onRetry={load} stale={!!rows} />}
    {!rows && !error && <Loading />}
    {rows && (rows.length === 0
      ? <EmptyState icon="person" title={t('No students yet')}>{t('Make a code under Codes and give it to an athlete. They enter it in Settings and choose what to share.')}</EmptyState>
      : <><div className="con-toolbar"><SearchField value={q} placeholder={t('Search by name')} aria-label={t('Search by name')} onChange={e => set('q', e.target.value)} onClear={() => set('q', '')} /></div>
        {shown.length === 0 ? <EmptyState icon="magnifier" title={t('No one matches.')}>{t('Try another name.')}</EmptyState> : <div className="con-tablewrap">
          <DataTable columns={columns} rows={shown} sort={sort} onSort={v => set('s', v)} rowKey={r => r.linkId}
            onRowClick={r => nav('/console/pro/students/' + encodeURIComponent(r.athlete.id))}
            rowLabel={r => t('Open {0}', r.athlete.name)} />
        </div>}</>)}
  </>
}
