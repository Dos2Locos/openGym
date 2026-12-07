import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useUI } from '../../store/useUI.js'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { fmtDate } from '../../lib/format.js'
import { fmtSeen } from '../../lib/console-users.js'
import { confirmSheet } from '../../sheets.jsx'
import Icon from '../../components/Icon.jsx'
import { Button, SearchField } from '../../components/ui.jsx'
import { useConsole } from './ConsoleShell.jsx'
import { PageHeader, ErrorState, Loading, EmptyState, Pill, Stat, Tabs, tabPanelProps } from './ui.jsx'
import { useProLinks } from './Professionals.jsx'
import { setProfessionalMark } from './professional-mark.js'

// One professional: the account, the athletes linked to them and the requests still waiting.
// Metadata only. An admin asks an athlete to link; the athlete decides, and an active link is not
// the admin's to break (the server answers 403), so this page offers no way to.

const SCOPE_LABEL = { training: () => t('Training'), health: () => t('Health') }
export const ScopePills = ({ scopes }) => scopes?.length
  ? <span className="con-pills">{scopes.map(s => <Pill key={s} tone="acc">{SCOPE_LABEL[s]?.() || s}</Pill>)}</span>
  : <span className="dim">{t('Nothing shared yet')}</span>

/** Who can be asked: every enabled account but the professional and those they are already linked to. */
function AssignSheet({ pro, candidates, pick, close }) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const list = candidates.filter(u => !needle || String(u.name).toLowerCase().includes(needle))
  return <>
    <h3>{t('Link an athlete to {0}', pro.name)}</h3>
    <div className="adm-lead">{t('This sends a request. The athlete sees it in Settings and chooses what, if anything, to share.')}</div>
    <SearchField value={q} placeholder={t('Search by name')} aria-label={t('Search users')} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} />
    <div className="con-picklist">
      {list.length === 0 && <div className="con-lead">{candidates.length ? t('No one matches.') : t('There is no one left to ask.')}</div>}
      {list.slice(0, 50).map(u => <button key={u.id} className="con-row" onClick={() => { close(); pick(u) }}>
        <div className="grow"><div className="con-row-t">{u.name}</div></div><Icon name="chevronRight" />
      </button>)}
    </div>
    <Button onClick={close}>{t('Cancel')}</Button>
  </>
}

export default function ProfessionalPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const loc = useLocation()
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const { users, usersError, reloadUsers } = useConsole()
  const { links, error, reload } = useProLinks()
  const [tab, setTab] = useState('summary')

  const from = loc.state?.from
  const toList = () => nav('/console/professionals' + (from ? '?' + from : ''))
  const back = <button className="iconbtn con-ph-back" onClick={toList} aria-label={t('Back to professionals')}><Icon name="chevronLeft" /></button>

  if ((usersError || error) && !(users && links)) return <>
    <PageHeader back={back} title={t('Professional')} />
    <ErrorState message={usersError || error} onRetry={() => { reloadUsers(); reload() }} />
  </>
  if (!users || !links) return <><PageHeader back={back} title={t('Professional')} /><Loading /></>
  const u = users.find(x => x.id === id)
  if (!u || !u.professional) return <>
    <PageHeader back={back} title={t('Professional not found')} />
    <EmptyState icon="warning" title={t('This account is not a professional')}>
      {t('It may have lost the mark, or been deleted.')}
    </EmptyState>
  </>

  const mine = links.filter(l => l.professional.id === u.id)
  const active = mine.filter(l => l.status === 'active')
  const pending = mine.filter(l => l.status === 'pending')
  const candidates = users.filter(x => x.id !== u.id && !x.disabled && !mine.some(l => l.athlete.id === x.id))

  const refresh = () => { reload(); reloadUsers() }
  const ask = a => confirmSheet({
    title: t('Ask {0} to link with {1}?', a.name, u.name),
    message: t('This is a request, not access. {0} will see it in Settings and chooses what, if anything, to share. Until they accept, {1} sees nothing of theirs.', a.name, u.name),
    confirmText: t('Send request'),
    onConfirm: () => api('/api/admin/pro/links', { method: 'POST', body: JSON.stringify({ professionalId: u.id, athleteId: a.id }) })
      .then(() => { toast(t('Request sent to {0}', a.name)); setTab('pending'); refresh() }).catch(e => toast(e.message))
  })
  const withdraw = l => confirmSheet({
    title: t('Withdraw the request to {0}?', l.athlete.name),
    message: t('{0} will no longer see it. This only removes a request nobody has accepted yet.', l.athlete.name),
    confirmText: t('Withdraw'), danger: true,
    onConfirm: () => api('/api/admin/pro/links/' + encodeURIComponent(l.id), { method: 'DELETE' })
      .then(() => { toast(t('Request withdrawn')); refresh() }).catch(e => toast(e.message))
  })
  const takeMark = () => confirmSheet({
    title: t('Take the professional mark from {0}?', u.name),
    message: t('They lose the Professional area now. Their links stay on file but open nothing until the mark is given back. Nothing of any athlete’s is deleted.'),
    confirmText: t('Take the mark'), danger: true,
    onConfirm: () => setProfessionalMark(u.id, false).then(() => { toast(t('Professional mark taken from {0}', u.name)); reloadUsers(); toList() }).catch(e => toast(e.message))
  })

  const since = l => (l.consentedAt ? new Date(l.consentedAt).toLocaleDateString() : '–')
  const tabs = [
    { id: 'summary', label: t('Summary') },
    { id: 'athletes', label: t('Linked athletes'), count: active.length },
    { id: 'pending', label: t('Waiting for an answer'), count: pending.length }
  ]

  return <>
    <PageHeader back={back} title={<span className="capitalize">{u.name}</span>}
      sub={<span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Pill tone="acc">{t('professional')}</Pill>
        {u.admin && <Pill tone="acc">{t('admin')}</Pill>}
        {u.disabled && <Pill tone="bad">{t('disabled')}</Pill>}
      </span>}
      actions={<Button variant="primary" size="sm" icon="plus" onClick={() => openSheet(done => <AssignSheet pro={u} candidates={candidates} pick={ask} close={done} />)}>{t('Link an athlete')}</Button>} />
    <Tabs tabs={tabs} value={tab} onChange={setTab} label={t('Professional')} />

    {tab === 'summary' && <div {...tabPanelProps('summary')}>
      <div className="con-stats">
        <Stat label={t('Athletes')} value={active.length} />
        <Stat label={t('Waiting for an answer')} value={pending.length} />
      </div>
      <div className="con-cols">
        <section className="con-panel" aria-labelledby="con-pro-acc">
          <h2 id="con-pro-acc">{t('Account')}</h2>
          <div className="con-lead">{t('Only who is linked to whom. An athlete’s training and health data are theirs: this page cannot show them.')}</div>
          <dl className="con-dl">
            <dt>{t('Joined')}</dt><dd>{u.created ? fmtDate(String(u.created).slice(0, 10), false, true) : '–'}</dd>
            <dt>{t('Last sync')}</dt><dd>{fmtSeen(u.lastSync)}</dd>
          </dl>
          <div style={{ height: 12 }} />
          <Button size="sm" onClick={() => nav('/console/users/' + encodeURIComponent(u.id))}>{t('Open the account')}</Button>
        </section>
        <section className="con-panel" aria-labelledby="con-pro-act">
          <h2 id="con-pro-act">{t('Actions')}</h2>
          <div className="con-action">
            <div className="grow">
              <div className="con-action-t">{t('Take the professional mark')}</div>
              <div className="con-action-s">{t('Links stay on file and open nothing until the mark is given back.')}</div>
            </div>
            <Button variant="danger" onClick={takeMark}>{t('Take the mark')}</Button>
          </div>
        </section>
      </div>
    </div>}

    {tab === 'athletes' && <section className="con-panel" {...tabPanelProps('athletes')}>
      <div className="con-lead">{t('Athletes who accepted, with what each chose to share. Only the athlete or the professional can end an active link.')}</div>
      {active.length === 0
        ? <EmptyState icon="person" title={t('No linked athletes yet')}>{t('“Link an athlete” sends a request they can accept.')}</EmptyState>
        : active.map(l => <div key={l.id} className="con-row">
          <div className="grow">
            <div className="con-row-t">{l.athlete.name}</div>
            <div className="con-row-s">{t('Linked {0}', since(l))}</div>
          </div>
          <ScopePills scopes={l.scopes} />
        </div>)}
    </section>}

    {tab === 'pending' && <section className="con-panel" {...tabPanelProps('pending')}>
      <div className="con-lead">{t('Requests sent and not answered. They give no access until the athlete accepts.')}</div>
      {pending.length === 0
        ? <EmptyState icon="clock" title={t('Nothing waiting')}>{t('Requests you send show here until the athlete answers.')}</EmptyState>
        : pending.map(l => <div key={l.id} className="con-row">
          <div className="grow">
            <div className="con-row-t">{l.athlete.name}</div>
            <div className="con-row-s">{t('Asked {0}', new Date(l.createdAt).toLocaleDateString())}</div>
          </div>
          <Button size="sm" variant="danger" onClick={() => withdraw(l)}>{t('Withdraw')}</Button>
        </div>)}
    </section>}
  </>
}
