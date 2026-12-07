import { api } from '../../lib/api.js'
import { useStore } from '../../store/useStore.js'

/**
 * Gives or takes the professional mark (PUT /api/admin/users/{id}/professional). When the account
 * is the signed-in admin's own, the session's `user` is read again: it was handed out at sign-in,
 * so without this the console would not show the new area until the next reload.
 */
export async function setProfessionalMark(id, professional) {
  const r = await api('/api/admin/users/' + encodeURIComponent(id) + '/professional', { method: 'PUT', body: JSON.stringify({ professional }) })
  const store = useStore.getState()
  if (store.user?.id === id) {
    try { const me = await api('/api/me'); if (me?.user?.id) store.setUser(me.user) } catch { /* the next boot reads it */ }
  }
  return r
}
