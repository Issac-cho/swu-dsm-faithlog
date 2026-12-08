/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, actionErrors, clientAction } = require('./helpers/action-errors.cjs')
const themes = load('src/lib/community-theme.ts')
const communityId = '00000000-0000-0000-0000-000000000001'

function luminance(hex) {
  const c = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  return c[0] * .2126 + c[1] * .7152 + c[2] * .0722
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05)
}

test('five light/dark palettes meet text and focus contrast and retain ten heatmap levels', () => {
  assert.equal(themes.THEME_IDS.length, 5)
  for (const id of themes.THEME_IDS) for (const dark of [false, true]) {
    const v = themes.themeVariables(id, dark)
    for (const [text, background] of [
      ['foreground', 'background'], ['card-foreground', 'card'], ['popover-foreground', 'popover'],
      ['primary-foreground', 'primary'], ['primary', 'background'],
      ['secondary-foreground', 'secondary'], ['muted-foreground', 'background'], ['muted-foreground', 'muted'],
    ]) assert.ok(contrast(v['--' + text], v['--' + background]) >= 4.5, id + ' ' + dark + ' ' + text + '/' + background)
    for (const key of ['--input', '--ring']) for (const background of ['--background', '--card']) {
      assert.ok(contrast(v[key], v[background]) >= 3, id + ' ' + key)
    }
    const levels = Array.from({ length: 11 }, (_, i) => v['--heatmap-' + i])
    assert.equal(new Set(levels).size, 11)
    const values = levels.slice(1).map(luminance)
    for (let i = 1; i < values.length; i++) assert.ok(dark ? values[i] > values[i - 1] : values[i] < values[i - 1])
    assert.equal('--destructive' in v, false)
  }
  for (const [value, level] of [[-10, 0], [0, 0], [.1, 1], [10, 1], [10.1, 2], [99, 10], [100, 10], [200, 10], [NaN, 0]]) {
    assert.equal(themes.heatmapLevel(value), level)
  }
  for (const path of ['/app/operator', '/app/operator/analytics', '/app/community/join', '/login']) {
    assert.equal(themes.usesCommunityTheme(path), false)
  }
  assert.equal(themes.usesCommunityTheme('/app/checklist'), true)
  assert.equal(themes.isThemeId('blue; color:red'), false)
})

test('theme reads distinguish no setting from an unavailable or invalid setting', async () => {
  let result = { data: null, error: null }, logged = 0
  const query = new Proxy({}, { get: (_, key) => key === 'then' ? resolve => Promise.resolve(result).then(resolve) : () => query })
  const server = load('src/lib/community-theme-server.ts', {
    '@/utils/supabase/server': {}, './community-theme': themes,
    './server-errors': { logServerFailure: () => { logged++ } },
  })
  const client = { from: () => query }
  assert.equal((await server.getCommunityTheme(client, communityId)).failed, false)
  result = { data: { theme: 'blue' }, error: null }
  assert.equal((await server.getCommunityTheme(client, communityId)).theme, 'blue')
  result = { data: null, error: { code: '42P01' } }
  assert.equal((await server.getCommunityTheme(client, communityId)).failed, true)
  result = { data: { theme: 'invalid' }, error: null }
  assert.equal((await server.getCommunityTheme(client, communityId)).theme, 'pink')
  assert.equal(logged, 2)
})

test('theme writes validate inputs, use session authentication and sanitize DB failures', async () => {
  let user = { id: 'admin' }, error = null
  const calls = [], refreshed = []
  const actions = load('src/app/app/admin/theme-actions.ts', {
    '@/lib/action-errors': actionErrors, '@/lib/community-theme': themes,
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user }, error: null }) },
      rpc: async (...args) => { calls.push(args); return { error } },
    }) },
    'next/cache': { revalidatePath: (...args) => refreshed.push(args) },
  })
  assert.ok((await actions.updateCommunityTheme('bad-id', 'blue')).error)
  assert.ok((await actions.updateCommunityTheme(communityId, 'css-injection')).error)
  user = null
  assert.ok((await actions.updateCommunityTheme(communityId, 'blue')).error)
  assert.equal(calls.length, 0)
  user = { id: 'admin' }
  error = { code: '42501', message: 'private community_themes policy' }
  assert.doesNotMatch((await actions.updateCommunityTheme(communityId, 'green')).error, /community_themes|policy/)
  assert.equal(refreshed.length, 0)
  error = null
  assert.equal((await actions.updateCommunityTheme(communityId, 'orange')).success, true)
  assert.equal(calls.at(-1)[1].p_theme, 'orange')
  assert.equal(refreshed[0].join(','), '/app,layout')
})

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  return tree && typeof tree === 'object' ? [tree, ...elements(tree.props?.children)] : []
}
function editor({ failed = false } = {}) {
  const slots = [], calls = []
  let cursor = 0, task, fail = true
  const component = load('src/app/app/admin/ThemeSettings.tsx', {
    './useUnsavedChanges': { useUnsavedChanges: () => () => {} },
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: {
      useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value }] },
      useTransition: () => [false, callback => { task = callback() }],
    },
    'next/navigation': { useRouter: () => ({ refresh() {} }) },
    '@/lib/client-action': clientAction, '@/lib/community-theme': themes,
    './theme-actions': { updateCommunityTheme: async (...args) => {
      calls.push(args); return fail ? { error: '저장 실패' } : { success: true }
    } },
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/input': { Input: 'input' },
    '@/components/ui/card': Object.fromEntries(['Card', 'CardContent', 'CardHeader', 'CardTitle'].map(key => [key, 'div'])),
  }).default
  return {
    calls,
    render() { cursor = 0; return component({ communityId, communityName: '테스트 공동체', initialTheme: 'pink', failed }) },
    async flush() { await task }, succeed() { fail = false },
  }
}

test('editor previews without writes, retains failed selection and saves only on explicit submit', async () => {
  const ui = editor()
  elements(ui.render()).find(e => e.type === 'input' && e.props.value === 'blue').props.onChange()
  let tree = ui.render()
  assert.equal(ui.calls.length, 0)
  assert.ok(elements(tree).some(e => e.props['data-theme-preview'] === 'blue'))
  elements(tree).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  await ui.flush()
  tree = ui.render()
  assert.ok(elements(tree).some(e => e.props.role === 'alert'))
  assert.ok(elements(tree).some(e => e.type === 'input' && e.props.value === 'blue' && e.props.checked))
  ui.succeed()
  elements(tree).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  await ui.flush()
  assert.equal(ui.calls.length, 2)
  assert.ok(elements(ui.render()).some(e => e.type === 'button' && e.props.type === 'submit' && e.props.disabled))
  const broken = editor({ failed: true })
  assert.ok(elements(broken.render()).find(e => e.type === 'fieldset').props.disabled)
  elements(broken.render()).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(broken.calls.length, 0)
})

test('server-rendered root styles include portals and public/operator routes use pink', () => {
  for (const path of ['/app/checklist', '/app/operator/analytics']) {
    const Component = load('src/components/CommunityTheme.tsx', {
      'react/jsx-runtime': require('react/jsx-runtime'),
      react: { useState: () => [null, () => {}], useEffect() {} },
      'next/navigation': { usePathname: () => path },
      '@/lib/community-theme': themes,
    }).default
    const tree = Component({ communityId, initialTheme: 'blue' })
    assert.match(tree.props.children, /:root\{/)
    assert.match(tree.props.children, /\.dark\{/)
    assert.equal(tree.props['data-community-theme'], path.includes('operator') ? 'pink' : 'blue')
  }
})


test('navigation refresh uses uncached session theme, ignores late responses and keeps operator screens neutral', async () => {
  let path = '/app/checklist', fresh = null, effect
  const requests = []
  const Component = load('src/components/CommunityTheme.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: {
      useState: () => [fresh, value => { fresh = value }],
      useEffect: callback => { effect = callback },
    },
    'next/navigation': { usePathname: () => path }, '@/lib/community-theme': themes,
  }, [], {
    AbortController,
    fetch: (url, options) => new Promise(resolve => { requests.push({ url, options, resolve }) }),
  }).default
  const props = { communityId, initialTheme: 'blue' }
  assert.equal(Component(props).props['data-community-theme'], 'blue')
  const cleanup = effect()
  assert.equal(requests[0].url, '/api/community-theme')
  assert.equal(requests[0].options.cache, 'no-store')
  requests[0].resolve({ ok: true, json: async () => ({ communityId, theme: 'green' }) })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(Component(props).props['data-community-theme'], 'green')
  assert.equal(Component({ ...props, initialTheme: 'purple' }).props['data-community-theme'], 'purple')
  cleanup()
  path = '/app/history'
  Component(props)
  const cancel = effect()
  cancel()
  requests[1].resolve({ ok: true, json: async () => ({ communityId, theme: 'orange' }) })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(Component(props).props['data-community-theme'], 'blue')
  path = '/app/operator/communities/target/manage'
  assert.equal(Component(props).props['data-community-theme'], 'pink')
  assert.equal(effect(), undefined)
})

test('theme refresh endpoint authenticates, resolves membership from session and prevents shared caching', async () => {
  let user = null, failed = false, memberError = null
  const query = new Proxy({}, { get: (_, key) => key === 'then'
    ? resolve => Promise.resolve({ data: { community_id: communityId }, error: memberError }).then(resolve)
    : () => query })
  const api = load('src/app/api/community-theme/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ from: () => query }) },
    '@/lib/auth-server': { readAuthUser: async () => user },
    '@/lib/community-theme-server': { getCommunityTheme: async (_client, id) => {
      assert.equal(id, communityId); return { theme: 'blue', failed }
    } },
    '@/lib/server-errors': { logServerFailure() {} },
  }, [], { Response })
  assert.equal((await api.GET()).status, 401)
  user = { id: 'member' }
  let response = await api.GET()
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.equal((await response.json()).theme, 'blue')
  failed = true
  assert.equal((await api.GET()).status, 503)
  memberError = { message: 'secret policy' }
  response = await api.GET()
  assert.equal(response.status, 503)
  assert.doesNotMatch(await response.text(), /secret/)
})
