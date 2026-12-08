import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { EXIDX } from '../../lib/exercises.js'
import { exerciseNameText, fmtDate } from '../../lib/format.js'
import { sessionSummary } from '../../lib/student-signals.js'
import { useStore } from '../../store/useStore.js'
import Icon from '../../components/Icon.jsx'
import { Button } from '../../components/ui.jsx'
import { PageHeader, ErrorState, Loading, EmptyState, Pill, Tabs, tabPanelProps } from './ui.jsx'
import { readsFor } from './pro-reads.js'
import { HealthPill } from './ProStudents.jsx'

// One student: a tab per scope the athlete granted (today only Training). The reading comes from the
// shared cache (a page opened from the list inside its window reads nothing new) and is made again
// only on "Reload": every fetch is entered in the athlete's access record, so it is never polled.

const setText = (s, unit) => {
  const side = x => (x.w ? x.w + ' ' + unit + ' × ' : '') + x.r
  if (s.sides) return 'L ' + side(s.sides.L) + ' · R ' + side(s.sides.R)
  if (s.sec || s.min) return (s.min ? s.min + ' min ' : '') + (s.sec ? s.sec + ' s' : '')
  return (s.w ? s.w + ' ' + unit + ' × ' : '') + (s.r || 0)
}

function Training({ id }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const reads = readsFor(useStore(s => s.user?.id))
  const load = (refresh = false) => {
    setBusy(true)
    return reads.get(id, { refresh })
      .then(r => { setD(r); setErr(null) })
      .catch(e => setErr(e.status === 403 ? t('This student no longer shares their training with you.') : (e.message || t('Could not load'))))
      .finally(() => setBusy(false))
  }
  useEffect(() => { setD(null); load() }, [id])
  const unit = d?.unit || 'kg'
  if (err && !d) return <ErrorState message={err} onRetry={load} />
  if (!d) return <Loading />
  const custom = Object.fromEntries((d.customExercises || []).map(c => [c.id, c.name]))
  const name = x => custom[x] || (EXIDX[x] ? exerciseNameText(EXIDX[x]) : t('Unknown exercise'))
  return <section className="con-panel" {...tabPanelProps('training')}>
    <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
      <div className="con-lead">{t('Their routines and latest sessions. Each reading is entered in their access record.')}</div>
      <Button size="sm" icon="refresh" disabled={busy} onClick={() => load(true)}>{t('Reload')}</Button>
    </div>
    {err && <ErrorState message={err} onRetry={load} stale />}
    <h3>{t('Routines')}</h3>
    {d.routines.length === 0 ? <div className="con-lead">{t('No routines yet.')}</div>
      : d.routines.map(r => <div key={r.id} className="con-row"><div className="grow">
        <div className="con-row-t">{r.name}</div>
        <div className="con-row-s">{r.exercises.map(e => name(e.id)).join(' · ')}</div>
      </div></div>)}
    <h3>{t('Latest sessions')}</h3>
    {d.workouts.length === 0 ? <EmptyState icon="clock" title={t('No sessions yet')}>{t('Nothing logged so far.')}</EmptyState>
      : d.workouts.map(w => {
        const sum = sessionSummary(w, d.routines)
        return <details key={w.id} className="con-sessions">
          <summary>
            <Icon name="chevronRight" className="chev" />
            <span className="con-sess-t">{fmtDate(w.date, false, true)} · {w.name || t('Workout')}</span>
            <span className="con-sess-s">
              {sum.planned != null ? t('{0}/{1} sets', sum.done, sum.planned) : t('{0} sets', sum.done)}
              {sum.volume > 0 && ' · ' + Math.round(sum.volume).toLocaleString() + ' ' + d.unit}
            </span>
            {sum.incomplete && <Pill tone="warn">{t('Incomplete')}</Pill>}
          </summary>
          {w.entries.map((e, i) => <div key={i} className="con-sess-ex">
            <b>{name(e.id)}</b>
            <div>{e.sets.filter(s => s.done || s.sides).map(s => setText(s, d.unit)).join(' · ') || '–'}</div>
          </div>)}
        </details>
      })}
  </section>
}

export default function ProStudentPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const [row, setRow] = useState(null)
  const [error, setError] = useState(null)
  const [missing, setMissing] = useState(false)
  // One request for the list (it opens no reading, so it is not an access).
  const load = () => api('/api/pro/athletes').then(r => {
    const m = (r.athletes || []).find(a => a.athlete.id === id)
    setMissing(!m); setRow(m || null); setError(null)
  }).catch(e => setError(e.message || t('Could not load')))
  useEffect(() => { load() }, [id])
  const back = <button className="iconbtn con-ph-back" onClick={() => nav('/console/pro/students')} aria-label={t('Back to students')}><Icon name="chevronLeft" /></button>

  if (error) return <><PageHeader back={back} title={t('Student')} /><ErrorState message={error} onRetry={load} /></>
  if (!row && !missing) return <><PageHeader back={back} title={t('Student')} /><Loading /></>
  if (missing) return <><PageHeader back={back} title={t('Student not found')} />
    <EmptyState icon="warning" title={t('You are not linked with this account')}>{t('The link may have ended.')}</EmptyState></>

  const tabs = []
  if (row.scopes.includes('training')) tabs.push({ id: 'training', label: t('Training') })
  return <>
    <PageHeader back={back} title={<span className="capitalize">{row.athlete.name}</span>} sub={<HealthPill scopes={row.scopes} healthStanding={row.healthStanding} />} />
    {tabs.length === 0
      ? <EmptyState icon="lock" title={t('Nothing shared yet')}>{t('This student has not chosen to share anything with you. They can change it in Settings.')}</EmptyState>
      : <>
        <Tabs tabs={tabs} value="training" onChange={() => {}} label={t('Student')} />
        <Training id={id} />
      </>}
  </>
}
