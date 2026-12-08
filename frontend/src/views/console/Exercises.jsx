import { useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { t, exerciseNameOnly, getLang } from '../../lib/i18n.js'
import { CATALOGUE, BODYPARTS, imgSrc, figureOf } from '../../lib/exercises.js'
import { useStore } from '../../store/useStore.js'
import { equipmentList, eqLabel } from '../../lib/equipment.js'
import { listExercises, paginate } from '../../lib/console-exercises.js'
import { Button, SearchField } from '../../components/ui.jsx'
import { PageHeader, ErrorState, Loading, EmptyState } from './ui.jsx'
import { useEquipmentAdmin } from './catalogue-data.js'

// The catalogue as a page: searchable, filtered by muscle group and equipment, 50 rows at a time.
// The filters and the page live in the URL (#/console/exercises?bp=chest&eq=dumbbell&p=2), so
// back, reload and the "View" link in Material all land on the same list.
export default function Exercises() {
  const [params, setParams] = useSearchParams()
  const { data, error, load } = useEquipmentAdmin()
  const q = params.get('q') || ''
  const bp = params.get('bp') || ''
  const eq = params.get('eq') || ''
  const page = Number(params.get('p')) || 1
  const set = (patch, keepPage) => setParams(p => {
    const n = new URLSearchParams(p)
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k) }
    if (!keepPage) n.delete('p')
    return n
  }, { replace: true })

  const figure = figureOf(useStore(st => st.S))
  const inst = data ? { types: data.types, needs: data.needs } : null
  const lang = getLang()
  const all = useMemo(() => listExercises({ query: q, bp, eq, inst, locale: lang }), [q, bp, eq, data, lang])
  const view = paginate(all, page)
  const filtered = !!(q.trim() || bp || eq)
  const clear = () => setParams(new URLSearchParams(), { replace: true })
  const countRef = useRef(null)
  // Paging moves focus to the count so a keyboard or screen-reader user lands at the top of the new page.
  const go = p => { set({ p: p > 1 ? String(p) : '' }, true); countRef.current?.focus({ preventScroll: false }) }
  const pager = pos => view.pages > 1 && <nav className={'con-pager ' + pos} aria-label={t('Pages')}>
    <Button size="sm" disabled={view.page <= 1} onClick={() => go(view.page - 1)}>{t('Previous')}</Button>
    <span className="con-count" style={{ margin: 0 }}>{t('Page {0} of {1}', view.page, view.pages)}</span>
    <Button size="sm" disabled={view.page >= view.pages} onClick={() => go(view.page + 1)}>{t('Next')}</Button>
  </nav>

  return <>
    <PageHeader title={t('Exercises')} sub={t('The exercise catalogue. Open one to see its muscles and add equipment it also needs.')} />
    {error && <ErrorState message={error} onRetry={load} stale={!!data} />}
    <div className="con-toolbar">
      <SearchField value={q} placeholder={t('Search the catalogue')} aria-label={t('Search the catalogue')}
        onChange={e => set({ q: e.target.value })} onClear={() => set({ q: '' })} />
      <select className="con-select" value={bp} aria-label={t('Muscle group')} onChange={e => set({ bp: e.target.value })}>
        <option value="">{t('All muscle groups')}</option>
        {BODYPARTS.map(b => <option key={b} value={b}>{t(b)}</option>)}
      </select>
      <select className="con-select" value={eq} aria-label={t('Gear')} onChange={e => set({ eq: e.target.value })}>
        <option value="">{t('All gear')}</option>
        {equipmentList(inst).map(id => <option key={id} value={id}>{eqLabel(id, inst)}</option>)}
      </select>
    </div>
    {!data && !error && <Loading />}
    <div className="con-count" role="status" aria-live="polite" tabIndex={-1} ref={countRef}>
      {filtered
        ? t('{0} exercises · {1} filtered', CATALOGUE.length.toLocaleString(lang), all.length.toLocaleString(lang))
        : t('{0} exercises', CATALOGUE.length.toLocaleString(lang))}
    </div>
    {all.length === 0
      ? <EmptyState icon="magnifier" title={t('No exercises match.')}
          action={<Button onClick={clear}>{t('Clear filters')}</Button>}>{t('Try fewer filters or another word.')}</EmptyState>
      : <>
        {pager('top')}
        <ul className="con-exlist">
          {view.rows.map(ex => <li key={ex.id}>
            <Link className="con-exrow" to={'/console/exercises/' + encodeURIComponent(ex.id) + (params.toString() ? '?' + params.toString() : '')}>
              <img className="con-exthumb" src={imgSrc(ex, figure)} alt="" loading="lazy" decoding="async" draggable={false}
                onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
              <span className="con-exrow-b">
                <span className="con-row-t">{exerciseNameOnly(ex)}</span>
                <span className="con-row-s">{t(ex.bp)}{ex.eq ? ' · ' + eqLabel(ex.eq, inst) : ''}
                  {(data?.needs?.[ex.id] || []).map(id => <span key={id} className="con-extra">{'+ ' + eqLabel(id, inst)}</span>)}</span>
              </span>
            </Link>
          </li>)}
        </ul>
        {pager('foot')}
      </>}
  </>
}
