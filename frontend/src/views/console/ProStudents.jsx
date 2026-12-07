import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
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
  const columns = [
    { key: 'name', label: t('Name'), primary: true, render: r => r.athlete.name },
    { key: 'scopes', label: t('Shared with you'), render: r => <ScopePills scopes={r.scopes} /> },
    { key: 'since', label: t('Linked'), render: r => (r.since ? new Date(r.since).toLocaleDateString() : '–') }
  ]
  return <>
    <PageHeader title={t('Students')} sub={t('Athletes who linked with you and chose what to share. You see only that.')} />
    {error && <ErrorState message={error} onRetry={load} stale={!!rows} />}
    {!rows && !error && <Loading />}
    {rows && (rows.length === 0
      ? <EmptyState icon="person" title={t('No students yet')}>{t('Make a code under Codes and give it to an athlete. They enter it in Settings and choose what to share.')}</EmptyState>
      : <div className="con-tablewrap">
          <DataTable columns={columns} rows={rows} rowKey={r => r.linkId}
            onRowClick={r => nav('/console/pro/students/' + encodeURIComponent(r.athlete.id))}
            rowLabel={r => t('Open {0}', r.athlete.name)} />
        </div>)}
  </>
}
