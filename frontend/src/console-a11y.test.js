import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrast } from './lib/accent.js'

// The console's colour and size promises, measured on the real tokens (index.css, console.css) with
// the WCAG formula of lib/accent.js. happy-dom paints no boxes, so what a browser measures (the
// painted height of a button) is checked there once; here the rules that decide it are read.
const INDEX = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
const CONSOLE = readFileSync(new URL('./console.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

const block = (css, selector) => {
  const i = css.indexOf('\n' + selector + ' {') >= 0 ? css.indexOf('\n' + selector + ' {') : css.indexOf('\n' + selector + '{')
  if (i < 0) throw new Error('no block ' + selector)
  return css.slice(css.indexOf('{', i) + 1, css.indexOf('\n}', i))
}
const vars = text => Object.fromEntries([...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$|\/\*)/gm)].map(m => [m[1], m[2].trim()]))

const dark = vars(block(INDEX, ':root'))
const light = { ...dark, ...vars(block(INDEX, ':root[data-theme="light"]')) }

const hex2 = h => { const v = h.replace('#', ''); const f = v.length === 3 ? v.replace(/./g, '$&$&') : v; return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16)) }
const toHex = rgb => '#' + rgb.slice(0, 3).map(c => Math.round(c).toString(16).padStart(2, '0')).join('')
const resolve = (v, theme) => {
  const m = /^var\((--[\w-]+)\)$/.exec(v)
  return m ? resolve(theme[m[1]], theme) : v
}
// A colour token as [r,g,b,a], resolved through var() references.
const color = (name, theme) => {
  const v = resolve(theme[name], theme)
  const rgba = /^rgba?\(([^)]+)\)$/.exec(v)
  if (rgba) { const p = rgba[1].split(',').map(Number); return [p[0], p[1], p[2], p[3] ?? 1] }
  return [...hex2(v), 1]
}
const over = (fg, bg) => fg.slice(0, 3).map((c, i) => c * fg[3] + bg[i] * (1 - fg[3]))
const ratio = (fg, bg) => contrast(toHex(over(fg, bg)), toHex(bg))

const ACCENTS = ['brand', 'lime', 'sky', 'orange', 'violet', 'pink', 'red', 'teal', 'gold']
// --acc and --acc-ink of a preset in a theme.
const accentOf = (key, mode) => {
  const theme = mode === 'light' ? light : dark
  const rule = sel => Object.assign({}, ...[...INDEX.matchAll(new RegExp('^' + sel.replace(/[[\]"=.]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'gm'))].map(m => vars(m[1])))
  const base = rule(`:root[data-accent="${key}"]`)
  const lite = mode === 'light' ? rule(`:root[data-theme="light"][data-accent="${key}"]`) : {}
  const t = { ...theme, ...base, ...lite }
  return { acc: color('--acc', t), ink: lite['--acc-ink'] ? color('--acc-ink', t) : color('--acc', t) }
}

for (const [mode, theme] of [['dark', dark], ['light', light]]) {
  describe('console contrast, ' + mode + ' theme', () => {
    const grounds = ['--bg', '--bg-el', '--surface', '--surface-2'].map(n => [n, color(n, theme)])
    it('secondary and dim text reach 4.5:1 on every console ground', () => {
      for (const [n, bg] of grounds) for (const tok of ['--label-2', '--label-dim']) {
        const r = ratio(color(tok, theme), bg)
        expect(r, `${tok} on ${n}`).toBeGreaterThanOrEqual(4.5)
      }
    })
    it('a disabled control (dim text on the flat fill) is readable', () => {
      expect(ratio(color('--label-dim', theme), color('--surface-2', theme))).toBeGreaterThanOrEqual(4.5)
    })
    for (const key of ACCENTS) {
      it(`accent ${key}: ink text 4.5:1, focus ring 3:1, and the open nav entry reads`, () => {
        const { acc, ink } = accentOf(key, mode)
        for (const [n, bg] of grounds) {
          // Accent text sits on the page, the sidebar and cards. On --surface-2 (inputs, flat fills)
          // only the focus ring does, and that needs 3:1: some dark accents (blue, violet) are 3.8:1 there.
          if (n !== '--surface-2') expect(ratio(ink, bg), `ink on ${n}`).toBeGreaterThanOrEqual(4.5)
          expect(ratio(ink, bg), `focus ring on ${n}`).toBeGreaterThanOrEqual(3)
        }
        // a pill or an active chip: label text on the accent tint over a card (accent-coloured text
        // there is 3.8:1 for blue, violet, pink and red in dark, and for lime, pink and red in light)
        const pill = over([acc[0], acc[1], acc[2], 0.16], color('--surface', theme))
        expect(contrast(toHex(over(color('--label', theme), [...pill, 1])), toHex(pill)), 'accent pill').toBeGreaterThanOrEqual(4.5)
        // the open entry: label text on the accent tint (16%) over the sidebar
        const tint = over([acc[0], acc[1], acc[2], 0.16], color('--bg-el', theme))
        expect(contrast(toHex(over(color('--label', theme), [...tint, 1])), toHex(tint))).toBeGreaterThanOrEqual(4.5)
      })
    }
  })
}

describe('console.css rules', () => {
  const rules = [...CONSOLE.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }))
  const find = sel => rules.filter(r => r.sel.split(',').map(x => x.trim()).includes(sel))

  it('no text uses --label-3; only decorative icons and chevrons keep it', () => {
    const hits = rules.filter(r => /(^|;)\s*color:var\(--label-3\)/.test(r.body)).map(r => r.sel)
    for (const sel of hits) expect(sel, 'text in --label-3: ' + sel).toMatch(/(\.icn|-ico|\.chev)\b/)
  })
  it('focus rings use the accent ink, not the lighter fill', () => {
    for (const r of rules.filter(r => /:focus-visible/.test(r.sel))) expect(r.body, r.sel).not.toMatch(/outline:[^;]*var\(--acc\)/)
  })
  it('the controls are painted at 44px', () => {
    for (const sel of ['.con-nav-link', '.con .btn.sm', '.con-sort', '.con-tab', '.adm-chips .chip', '.con-rowbtn']) {
      const hit = find(sel).find(r => /min-height:\s*44px/.test(r.body))
      expect(hit, sel).toBeTruthy()
    }
    expect(find('.con .iconbtn').some(r => /min-height:\s*44px/.test(r.body) && /min-width:\s*44px/.test(r.body))).toBe(true)
  })
  it('a disabled button in the console is a flat fill with readable text, not faded', () => {
    const r = rules.find(r => /\.con \.btn:disabled/.test(r.sel))
    expect(r.body).toMatch(/background:var\(--surface-2\)/)
    expect(r.body).toMatch(/color:var\(--label-dim\)/)
    expect(r.body).not.toMatch(/opacity:\s*(0?\.\d+)/)
  })
  it('the accent pill and the active chip keep label-coloured text', () => {
    for (const sel of ['.adm-pill.acc', '.adm-chips .chip.on']) expect(find(sel).some(r => /color:var\(--label\)/.test(r.body)), sel).toBe(true)
  })
  it('the closed menu cannot be focused on a narrow screen', () => {
    expect(CONSOLE).toMatch(/\.con-side\{[^}]*visibility:hidden/)
  })
})
