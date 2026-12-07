import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { SearchField, Button } from '../../components/ui.jsx'
import { useConsole } from './ConsoleShell.jsx'
import { PageHeader, DataTable, ErrorState, Loading, EmptyState, Pill } from './ui.jsx'

// The accounts that carry the professional mark, and how many athletes each is linked to. Only
// who is linked to whom: an admin never sees an athlete's training here or anywhere else.

/** The professionals with their link counts, filtered by `q` and sorted by `s` ('name', '-athletes', …). */
export function viewProfessionals(users, links, { q = '', s = 'name' } = {}) {
  const needle = q.trim().toLowerCase()
  const rows = users.filter(u => u.professional).map(u => ({
    ...u,
    athletes: links.filter(l => l.professional.id === u.id && l.status === 'active').length,
    pending: links.filter(l => l.professional.id === u.id && l.status === 'pending').length
  })).filter(r => !needle || String(r.name).toLowerCase().includes(needle))
  const desc = s.startsWith('-'), key = s.replace(/^-/, '')
  const cmp = (a, b) => key === 'name' ? String(a.name).localeCompare(String(b.name)) : (a[key] || 0) - (b[key] || 0)
  return rows.sort((a, b) => (desc ? -1 : 1) * cmp(a, b) || String(a.name).localeCompare(String(b.name)))
}

/** The metadata of every link that is not revoked (GET /api/admin/pro/links), loaded once and reloadable. */
export function useProLinks() {
  const [links, setLinks] = useState(null)
  const [error, setError] = useState(null)
  const load = () => api('/api/admin/pro/links').then(r => { setLinks(r.links || []); setError(null) }).catch(e => setError(e.message || t('Could not load')))
  useEffect(() => { load() }, [])
  return { links, error, reload: load }
}

export default function Professionals() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const { users, usersError, reloadUsers } = useConsole()
  const { links, error, reload } = useProLinks()
  const q = params.get('q') || ''
  const s = params.get('s') || 'name'
  const set = (k, v, replace = false) => setParams(p => {
    const n = new URLSearchParams(p)
    if (v && !(k === 's' && v === 'name')) n.set(k, v); else n.delete(k)
    return n
  }, { replace })

  const all = users && links ? viewProfessionals(users, links, {}) : []
  const rows = users && links ? viewProfessionals(users, links, { q, s }) : []
  const open = u => nav('/console/professionals/' + encodeURIComponent(u.id), { state: { from: params.toString() } })
  const columns = [
    {
      key: 'name', label: t('Name'), sort: true, primary: true,
      render: u => <div className="con-cell-t"><span>{u.name}</span>{u.admin && <Pill tone="acc">{t('admin')}</Pill>}{u.disabled && <Pill tone="bad">{t('disabled')}</Pill>}</div>
    },
    { key: 'athletes', label: t('Athletes'), sort: true, align: 'end', render: u => u.athletes },
    { key: 'pending', label: t('Waiting for an answer'), sort: true, align: 'end', render: u => u.pending }
  ]

  return <>
    <PageHeader title={t('Professionals')}
      sub={t('Accounts with the professional mark, and the athletes each is linked to. Who is linked to whom, never anyone’s training or health data.')} />
    {(usersError || error) && <ErrorState message={usersError || error} onRetry={() => { reloadUsers(); reload() }} stale={!!(users && links)} />}
    {(!users || !links) && !(usersError || error) && <Loading />}
    {users && links && (all.length === 0
      ? <EmptyState icon="personCircle" title={t('No professionals yet')}
          action={<Button size="sm" onClick={() => nav('/console/users')}>{t('Go to users')}</Button>}>
          {t('Open an account under Users and give it the professional mark.')}
        </EmptyState>
      : <>
        <div className="con-toolbar">
          <SearchField value={q} placeholder={t('Search professionals')} aria-label={t('Search professionals')}
            onChange={e => set('q', e.target.value, true)} onClear={() => set('q', '', true)} />
        </div>
        <div className="con-count">{t('{0} of {1} professionals', rows.length, all.length)}</div>
        {rows.length
          ? <div className="con-tablewrap">
              <DataTable columns={columns} rows={rows} rowKey={u => u.id} onRowClick={open}
                rowLabel={u => t('Open {0}', u.name)} rowClass={u => (u.disabled ? 'off' : '')}
                sort={s} onSort={v => set('s', v)} />
            </div>
          : <EmptyState icon="magnifier" title={t('No professionals match')}>{t('Try another name.')}</EmptyState>}
      </>)}
  </>
}
