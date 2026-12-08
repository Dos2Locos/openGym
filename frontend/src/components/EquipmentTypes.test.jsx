// @vitest-environment happy-dom
// The console's Equipment page on an instance that has added nothing: the catalogue's own
// equipment and its exercises are there to look at, not hidden behind the first added type.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { EquipmentManager } from './EquipmentTypes.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
afterEach(() => { act(() => root.unmount()); host.remove() })
const show = async inst => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  await act(async () => { root.render(<EquipmentManager inst={inst} ops={{}} />) })
  return host
}

describe('EquipmentManager, nothing added yet', () => {
  const inst = { rev: 0, types: [], needs: {} }
  it('lists the catalogue equipment with how many exercises use each', async () => {
    const el = await show(inst)
    expect(el.textContent).toContain('body weight · ')
    expect(el.textContent).toContain('No equipment types added yet.')
  })
  it('lists catalogue exercises to browse, with their equipment, and a search to find any', async () => {
    const el = await show(inst)
    const rows = el.querySelectorAll('.item')
    expect(rows.length).toBeGreaterThan(10)
    expect(el.querySelector('input[type="search"], input')).toBeTruthy()
  })
})
