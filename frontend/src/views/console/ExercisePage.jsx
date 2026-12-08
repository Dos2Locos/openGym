import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { t, exerciseNameOnly } from '../../lib/i18n.js'
import { EXIDX, smOf, gifSrc, imgSrc, figureOf, isVideoSrc } from '../../lib/exercises.js'
import { eqLabel, needsOf, accessoriesOf } from '../../lib/equipment.js'
import { Button } from '../../components/ui.jsx'
import { PageHeader, ErrorState, Loading } from './ui.jsx'
import { useEquipmentAdmin, post } from './catalogue-data.js'

// One catalogue exercise, read-only except for what this instance adds: the equipment it also
// needs. The chips sit in the page itself, next to what is being edited, not under a list.
const list = v => (Array.isArray(v) ? v : v ? [v] : [])

export default function ExercisePage() {
  const { id } = useParams()
  const loc = useLocation()
  const toast = useUI(s => s.toast)
  const figure = figureOf(useStore(s => s.S))
  const { data, error, load, save } = useEquipmentAdmin()
  const ex = EXIDX[id]
  if (!ex) return <Navigate to="/console/exercises" replace />

  const back = '/console/exercises' + loc.search
  const inst = data ? { types: data.types, needs: data.needs } : null
  const extra = (data && data.needs[ex.id]) || []
  const primaries = list(ex.primaries).length ? list(ex.primaries) : list(ex.tg)
  const secondaries = list(ex.secondaries).length ? list(ex.secondaries) : smOf(ex)
  const toggle = async typeId => {
    const next = extra.includes(typeId) ? extra.filter(x => x !== typeId) : [...extra, typeId]
    const code = await save(post('/api/admin/equipment/needs', { exId: ex.id, types: next }))
    if (code) toast(t('Couldn’t save. Try again.'))
  }
  const src = ex.gif ? gifSrc(ex, figure) : imgSrc(ex, figure)
  const deduced = accessoriesOf(ex)
  const line = (label, vals) => <div className="con-kv"><dt>{label}</dt><dd>{vals.length ? vals.map(v => t(v)).join(' · ') : '–'}</dd></div>

  return <>
    <PageHeader title={exerciseNameOnly(ex)}
      back={<Link className="btn sm" to={back}>{t('Back to exercises')}</Link>}
      sub={ex.n.toLowerCase() !== exerciseNameOnly(ex).toLowerCase() ? ex.n : undefined} />
    {error && <ErrorState message={error} onRetry={load} stale={!!data} />}
    <section className="con-panel">
      <div className="con-exhero">
        {src && (isVideoSrc(src)
          ? <video src={src} autoPlay loop muted playsInline aria-label={exerciseNameOnly(ex)} />
          : <img src={src} alt={exerciseNameOnly(ex)} loading="lazy" />)}
        <dl className="con-kvs">
          {line(t('Muscle group'), ex.bp ? [ex.bp] : [])}
          {line(t('Main muscles'), primaries)}
          {line(t('Also works'), secondaries)}
          {line(t('Gear'), [ex.eq, ...deduced].filter(Boolean))}
        </dl>
      </div>
      <div className="con-lead">{t('This comes from the catalogue and can’t be changed here.')}</div>
    </section>
    <section className="con-panel" aria-labelledby="con-needs">
      <h2 id="con-needs">{t('Also needs')}</h2>
      {!data && !error && <Loading />}
      {data && (data.types.length === 0
        ? <div className="con-lead">{t('This instance hasn’t added any gear types yet.')} <Link to="/console/equipment">{t('Gear')}</Link></div>
        : <>
          <div className="con-lead">{t('With the equipment filter on, this exercise only shows to profiles that have what you tick here.')}</div>
          <div className="chips">
            {data.types.map(type => <button key={type.id} className={'chip nocap' + (extra.includes(type.id) ? ' on' : '')}
              aria-pressed={extra.includes(type.id)} onClick={() => toggle(type.id)}>{type.name}</button>)}
          </div>
          <div className="con-row-s" style={{ marginTop: 8 }}>
            {needsOf(ex, inst).length ? needsOf(ex, inst).map(x => eqLabel(x, inst)).join(' · ') : t('Needs nothing extra')}
          </div>
        </>)}
    </section>
  </>
}
