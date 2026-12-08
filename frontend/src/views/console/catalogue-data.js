import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api.js'
import { t } from '../../lib/i18n.js'
import { refreshInstanceEquipment } from '../../lib/instance-equipment.js'

// GET /api/admin/equipment ({ types, needs, proposals }): what Material and the exercise page both
// read, open to an admin and to a professional (the professional's `proposals` is always empty).
// `save` runs a write, reloads, and hands this user's own app the new list at once.
export const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) })
export const codeOf = e => (e?.status === 409 ? 'exists' : e?.status === 400 ? 'name' : 'other')

export function useEquipmentAdmin() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const load = useCallback(() => api('/api/admin/equipment')
    .then(r => { setData(r); setError(null) })
    .catch(e => setError(e.message || t('Could not load'))), [])
  useEffect(() => { load() }, [load])
  const save = p => p.then(() => { load(); refreshInstanceEquipment(() => api('/api/equipment'), { force: true }); return null }, e => codeOf(e))
  return { data, error, load, save }
}
