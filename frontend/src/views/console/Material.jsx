import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useUI } from '../../store/useUI.js'
import { api } from '../../lib/api.js'
import { t, getLang } from '../../lib/i18n.js'
import { fmtSeen } from '../../lib/console-users.js'
import { CATALOGUE } from '../../lib/exercises.js'
import { equipmentList, eqLabel, isAddedEq, NAME_LANGS } from '../../lib/equipment.js'
import { usageByEquipment } from '../../lib/console-exercises.js'
import { NAME_MAX, needsUsing } from '../../lib/instance-equipment.js'
import { TranslationsEditor, errorText, coverage } from '../../components/EquipmentTypes.jsx'
import { confirmSheet } from '../../sheets.jsx'
import { Button, SearchField } from '../../components/ui.jsx'
import { useConsole } from './ConsoleShell.jsx'
import { PageHeader, DataTable, ErrorState, Loading, EmptyState } from './ui.jsx'
import { useEquipmentAdmin, post } from './catalogue-data.js'

// Material: every equipment type the app knows (the catalogue's and the ones this instance adds),
// how many exercises use each, and — for the instance's own — adding, renaming, translating and
// deleting them. Admins and professionals both do that; answering what people propose is the
// admin's alone (docs/dev/PROFESSIONAL_PLATFORM.md, C1).
const NOTE_MAX = 200

function TypeDetail({ type, inst, ops, onClose }) {
  const [name, setName] = useState(type.name)
  const [err, setErr] = useState(null)
  const [translating, setTranslating] = useState(false)
  const rename = async () => {
    const code = await ops.rename(type.id, name.trim())
    if (code) setErr(errorText(code)); else onClose()
  }
  const remove = () => {
    const n = needsUsing(inst, type.id)
    confirmSheet({
      title: t('Delete "{0}"?', type.name),
      message: n ? t('Catalogue exercises that will stop needing it: {0}', n) : t('No catalogue exercise needs it.'),
      confirmText: t('Delete'), cancelText: t('Cancel'), danger: true,
      onConfirm: async () => { const code = await ops.remove(type.id); if (code) setErr(errorText(code)); else onClose() }
    })
  }
  const missing = NAME_LANGS.length - coverage(type)
  return <section className="con-panel" aria-label={type.name}>
    <div className="con-panel-h"><h2>{type.name}</h2><Button size="sm" onClick={onClose}>{t('Close')}</Button></div>
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <input className="input" maxLength={NAME_MAX} value={name} aria-label={t('Name')} aria-invalid={!!err}
        onChange={e => { setName(e.target.value); setErr(null) }} onKeyDown={e => { if (e.key === 'Enter') rename() }} />
      <Button variant="tinted" disabled={!name.trim() || name.trim() === type.name} onClick={rename}>{t('Save')}</Button>
      <Button onClick={() => setTranslating(v => !v)} aria-expanded={translating}>
        {missing ? t('Translations · {0} missing', missing) : t('Translations')}
      </Button>
      <Button variant="ghost" icon="trash" onClick={remove}>{t('Delete')}</Button>
    </div>
    {err && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: 8 }}>{err}</div>}
    {translating && <TranslationsEditor type={type} ops={{ setNames: (id, names) => ops.setNames(id, names) }} onDone={() => setTranslating(false)} />}
  </section>
}

function AddType({ onAdd }) {
  const [name, setName] = useState('')
  const [err, setErr] = useState(null)
  const add = async () => {
    const code = await onAdd(name.trim())
    if (code) setErr(errorText(code)); else { setName(''); setErr(null) }
  }
  return <div className="con-addtype">
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <input className="input" placeholder={t('New equipment type')} aria-label={t('New equipment type')} maxLength={NAME_MAX}
        value={name} aria-invalid={!!err} aria-describedby={err ? 'con-add-err' : undefined}
        onChange={e => { setName(e.target.value); setErr(null) }}
        onKeyDown={e => { if (e.key === 'Enter' && name.trim()) add() }} />
      <Button variant="tinted" icon="plus" disabled={!name.trim()} onClick={add}>{t('Add')}</Button>
    </div>
    {err && <div id="con-add-err" className="small" role="alert" style={{ color: 'var(--red)', marginTop: 6 }}>{err}</div>}
  </div>
}

// What a professional can do about a type that is missing: ask the admin. Their own proposals
// only (GET /api/equipment/proposals answers with the caller's).
function Propose() {
  const toast = useUI(s => s.toast)
  const [mine, setMine] = useState([])
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState(null)
  const load = () => api('/api/equipment/proposals').then(r => setMine(Array.isArray(r?.proposals) ? r.proposals : [])).catch(() => {})
  useEffect(() => { load() }, [])
  const send = async () => {
    try {
      await post('/api/equipment/proposals', { name: name.trim(), note: note.trim(), lang: getLang() })
      setName(''); setNote(''); setErr(null); toast(t('Proposal sent')); load()
    } catch (e) {
      setErr(e.status === 409 ? t('That equipment type already exists.')
        : e.status === 429 ? t('You already have {0} proposals waiting for an answer.', 10)
          : e.status === 400 ? t('Use 1 to {0} characters.', NAME_MAX) : t('Couldn’t reach the server. Try again.'))
    }
  }
  const status = { pending: t('Pending'), approved: t('Approved'), rejected: t('Rejected') }
  return <section className="con-panel" aria-labelledby="con-propose">
    <h2 id="con-propose">{t('Propose a type')}</h2>
    <div className="con-lead">{t('Missing something you train with? Your admin decides what goes on the list for everyone.')}</div>
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <input className="input" placeholder={t('Equipment name')} aria-label={t('Equipment name')} maxLength={NAME_MAX} value={name}
        onChange={e => { setName(e.target.value); setErr(null) }} />
      <input className="input" placeholder={t('A note for the admin (optional)')} aria-label={t('A note for the admin (optional)')}
        maxLength={NOTE_MAX} value={note} onChange={e => setNote(e.target.value)} />
      <Button variant="tinted" disabled={!name.trim()} onClick={send}>{t('Send')}</Button>
    </div>
    {err && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: 6 }}>{err}</div>}
    {mine.length > 0 && <div style={{ marginTop: 10 }}>
      <div className="muted small">{t('My proposals')}</div>
      {mine.map(p => <div key={p.id} className="con-row">
        <span className="grow">{p.name}</span>
        <span className="con-row-s" style={{ marginTop: 0 }}>{status[p.status] || p.status}</span>
      </div>)}
    </div>}
  </section>
}

export default function Material() {
  const toast = useUI(s => s.toast)
  const { admin } = useConsole()
  const { data, error, load, save } = useEquipmentAdmin()
  const [approving, setApproving] = useState(null)
  const [open, setOpen] = useState(null)       // the instance type being edited
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('name')

  const inst = data ? { types: data.types, needs: data.needs } : null
  const usage = useMemo(() => usageByEquipment(CATALOGUE, inst), [data])
  const rows = useMemo(() => {
    const ids = equipmentList(inst)
    const needle = q.trim().toLowerCase()
    const list = ids.map(id => {
      const type = isAddedEq(id) ? inst.types.find(x => x.id === id) : null
      return { id, label: eqLabel(id, inst), added: !!type, type, uses: usage[id] || 0, langs: type ? coverage(type) : null }
    }).filter(r => !needle || r.label.toLowerCase().includes(needle))
    const key = sort.replace(/^-/, '')
    const dir = sort.startsWith('-') ? -1 : 1
    return list.sort((a, b) => dir * (key === 'uses' ? a.uses - b.uses : key === 'origin' ? Number(a.added) - Number(b.added) || a.label.localeCompare(b.label) : a.label.localeCompare(b.label)))
  }, [data, q, sort])

  const ops = {
    add: name => save(post('/api/admin/equipment/types', { name })),
    rename: (id, name) => save(post('/api/admin/equipment/types', { id, name })),
    remove: id => save(post('/api/admin/equipment/types/delete', { id })),
    setNames: (id, names) => save(post('/api/admin/equipment/types', { id, name: data.types.find(x => x.id === id)?.name, names })),
  }
  const resolve = body => post('/api/admin/equipment/proposals/resolve', body)
    .then(() => { setApproving(null); load() })
    .catch(e => toast(e.status === 409 ? t('That equipment type already exists. Merge it instead, or pick another name.') : e.message))

  const pending = data ? data.proposals.filter(p => p.status === 'pending') : []
  const answered = data ? data.proposals.filter(p => p.status !== 'pending').slice(0, 10) : []
  const author = p => p.author || t('a deleted user')
  const detail = open && data?.types.find(x => x.id === open)

  const columns = [
    { key: 'name', label: t('Gear'), sort: true, primary: true, render: r => r.label },
    { key: 'origin', label: t('Origin'), sort: true, render: r => (r.added ? t('Instance') : t('Catalogue')) },
    { key: 'uses', label: t('Exercises'), sort: true, align: 'end', render: r => r.uses },
    { key: 'langs', label: t('Languages'), narrow: false, render: r => (r.added ? t('{0}/{1}', r.langs, NAME_LANGS.length) : '–') },
    { key: 'go', label: '', render: r => <span className="row" style={{ gap: 6 }}>
      <Link className="btn sm" to={'/console/exercises?eq=' + encodeURIComponent(r.id)}
        aria-label={t('Exercises') + ': ' + r.label}>{t('View')}</Link>
      {r.added && <Button size="sm" onClick={() => setOpen(r.id)} aria-label={t('Edit') + ': ' + r.label}>{t('Edit')}</Button>}
    </span> }
  ]

  return <>
    <PageHeader title={t('Gear')}
      sub={t('Equipment the catalogue doesn’t have. Everyone on this instance can tick these in their equipment profiles and pick them for their own exercises.')} />
    {error && <ErrorState message={error} onRetry={load} stale={!!data} />}
    {!data && !error && <Loading />}
    {data && <>
      {admin && pending.length > 0 && <section className="con-panel" aria-labelledby="con-eq-prop">
        <h2 id="con-eq-prop">{t('Proposals waiting · {0}', pending.length)}</h2>
        <div className="con-lead">{t('Types people have asked for. Approve one as it is or under a better name, merge it into a type you already have, or reject it.')}</div>
        {pending.map(p => <div key={p.id} className="con-row" style={{ display: 'block' }}>
          <div className="con-row-t">{p.name}</div>
          <div className="con-row-s">{author(p) + ' · ' + fmtSeen(p.at)}{p.note ? ' · “' + p.note + '”' : ''}</div>
          {approving?.id === p.id
            ? <div className="row" style={{ gap: 6, marginTop: 8 }}>
                <input className="input" maxLength={NAME_MAX} value={approving.name} aria-label={t('Name')}
                  onChange={e => setApproving({ ...approving, name: e.target.value })} />
                <Button size="sm" variant="primary" onClick={() => resolve({ id: p.id, action: 'approve', name: approving.name.trim() })}>{t('Add')}</Button>
                <Button size="sm" onClick={() => setApproving(null)}>{t('Cancel')}</Button>
              </div>
            : <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                <Button size="sm" variant="tinted" onClick={() => setApproving({ id: p.id, name: p.name })}>{t('Approve')}</Button>
                <Button size="sm" onClick={() => resolve({ id: p.id, action: 'reject' })}>{t('Reject')}</Button>
                {data.types.length > 0 && <select className="con-select" value="" aria-label={t('Merge into')}
                  onChange={e => e.target.value && resolve({ id: p.id, action: 'merge', typeId: e.target.value })}>
                  <option value="">{t('Merge into…')}</option>
                  {data.types.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>}
              </div>}
        </div>)}
      </section>}

      {!admin && <Propose />}

      <section className="con-panel" aria-labelledby="con-add-h">
        <h2 id="con-add-h">{t('Add a type')}</h2>
        {!data.types.length && <div className="con-lead">{t('The catalogue’s equipment covers most exercises. Add a type only for what it doesn’t have, like a basketball or a roman chair.')}</div>}
        <AddType onAdd={ops.add} />
      </section>

      {detail && <TypeDetail key={detail.id} type={detail} inst={inst} ops={ops} onClose={() => setOpen(null)} />}

      <div className="con-toolbar">
        <SearchField value={q} placeholder={t('Search gear')} aria-label={t('Search gear')} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} />
      </div>
      {rows.length === 0
        ? <EmptyState icon="magnifier" title={t('No one matches.')}>{t('Try another name.')}</EmptyState>
        : <div className="con-tablewrap">
            <DataTable columns={columns} rows={rows} rowKey={r => r.id} sort={sort} onSort={setSort} />
          </div>}

      {answered.length > 0 && <section className="con-panel" aria-labelledby="con-eq-ans" style={{ marginTop: 16 }}>
        <h2 id="con-eq-ans">{t('Answered proposals')}</h2>
        {answered.map(p => <div key={p.id} className="con-row">
          <span className="grow">{p.name} <span className="dim">· {author(p)}</span></span>
          <span className="con-row-s" style={{ marginTop: 0 }}>{p.status === 'rejected' ? t('rejected') : p.typeName && p.typeName !== p.name ? '→ ' + p.typeName : t('added')}</span>
        </div>)}
      </section>}
    </>}
  </>
}
