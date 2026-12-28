import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'vibeaudio-mod',
  component: 'Pane',
  requestId: 'vibeaudio',
  surface: 'terminal',
  viewport: { columns: 100, rows: 30 },
  props: { title: 'VibeAudio', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const BAND = {
  plugin: 'vibeaudio-mod',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  viewport: { columns: 100, rows: 30 },
  props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 100, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const

type Setup = { files?: Record<string, string>; surfaces?: string[]; failRun?: boolean; strip?: boolean; mini?: boolean; state?: unknown; doctor?: string; cwd?: string; theme?: string; usage?: unknown; why?: string; versions?: unknown; checks?: unknown[]; light?: Record<string, unknown> }

// Answers everything the mod asks Claude Code for, and records what it did.
async function boot($: any, on: any, opts: Setup = {}) {
  const ran: string[][] = []
  const toasts: string[] = []
  const files = opts.files ?? {}
  const whys: number[] = []
  const lit: string[][] = []
  const panes: { id: string }[] = []
  const clock = mock.clock(on)
  on('turn.start', () => ({ turnId: 't1' }))
  on('turn.complete', () => ({ text: '' }))
  on('session.start', () => ({ cwd: '/work' }))
  on('command.register', () => ({ value: undefined }))
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.read', ($: any, e: any) => {
    const hit = Object.keys(files).find((k) => e.path.endsWith(k))
    return hit ? { value: files[hit] } : { deny: 'ENOENT' }
  })
  on('fs.exists', () => ({ value: true }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['terminal'] }))
  on('ui.toast', ($: any, e: any) => { toasts.push(e.text); return { value: undefined } })
  on('ui.open', ($: any, e: any) => { panes.push({ id: e.id }); return { value: { isPlaced: true } } })
  on('ui.panes', () => ({ value: panes.map((p) => ({ ...p, title: p.id, isShown: true, isFocused: false, isPlaced: true })) }))
  const seen: any[] = []
  on('ui.render', ($: any, e: any) => { seen.push(e); return { type: 'Text', props: {}, children: ['drawn by Claude Code'] } })
  const saved = new Map<string, unknown>([['strip', opts.strip === true], ['mini', opts.mini === true]])
  on('store.get', ($: any, e: any) => ({ value: saved.get(e.key) }))
  on('store.set', ($: any, e: any) => { saved.set(e.key, e.value); return { value: undefined } })
  on('config.list', () => ({ value: opts.theme ? [{ key: 'theme', value: opts.theme }] : [] }))
  on('session.id', () => ({ value: 'me' }))
  on('session.usage', () => ({ value: opts.usage ?? { startedAt: 0, context: {}, rateLimits: [] } }))
  on('session.cwd', () => ({ value: opts.cwd ?? '/work' }))
  on('process.run', ($: any, e: any) => {
    // The optional bulb: not installed unless a test says so.
    if (e.argv[0] === 'vibeaudio-light') {
      lit.push(e.argv.slice(1))
      if (!opts.light) return { deny: 'spawn vibeaudio-light ENOENT' }
      if (e.argv[1] === 'status') return { value: { exitCode: 0, stdout: JSON.stringify({ v: 1, ...opts.light }), stderr: '' } }
      if (e.argv[1] === 'brightness') opts.light.brightness = Number(e.argv[2])
      if (e.argv[1] === 'on' || e.argv[1] === 'off') opts.light.on = e.argv[1] === 'on'
      if (e.argv[1] === 'test' && !opts.light.running) return { value: { exitCode: 1, stdout: '', stderr: 'vibeaudio-light: the light is not running. Start it in a terminal: vibeaudio-light start\n' } }
      return { value: { exitCode: 0, stdout: 'light said ' + e.argv.slice(1).join(' ') + '\n', stderr: '' } }
    }
    if (e.argv.includes('--state')) return { value: { exitCode: 0, stdout: JSON.stringify(opts.state ?? { v: 1, status: 'idle', sessions: [] }), stderr: '' } }
    if (e.argv.includes('--why')) whys.push(1)
    if (e.argv.includes('--why')) return { value: { exitCode: 0, stdout: (opts.why ?? '') + '\n', stderr: '' } }
    if (e.argv.includes('--versions') && opts.versions === 'old') return { value: { exitCode: 1, stdout: '', stderr: "[vibeaudio] Unknown option '--versions'. Run vibe --help for the list." } }
    if (e.argv.includes('--versions')) return { value: { exitCode: 0, stdout: JSON.stringify(opts.versions ?? { cliOutdated: false, modOutdated: false }), stderr: '' } }
    // A CLI from before --doctor --json refuses the flag; the mod then falls back to the text report.
    if (e.argv.includes('--json') && !opts.checks) return { value: { exitCode: 1, stdout: '', stderr: "[vibeaudio] Unknown option '--json'. Run vibe --help for the list." } }
    ran.push(e.argv)
    if (e.argv.includes('--json')) return { value: { exitCode: 1, stdout: JSON.stringify({ v: 1, version: '0.36.0', checks: opts.checks }), stderr: '' } }
    if (e.argv.includes('--doctor')) return { value: { exitCode: 1, stdout: opts.doctor ?? '', stderr: '' } }
    return opts.failRun ? { deny: 'spawn vibe ENOENT' } : { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  return { ran, toasts, saved, seen, whys, lit, clock }
}

const run = ($: any, args: string) => $.command.run({ command: 'vibeaudio', args })

test('mute runs the CLI and confirms with a toast, not text', async ($, on) => {
  const s = await boot($, on)
  const r = await run($, 'mute')
  expect(s.ran).toEqual([['vibe', '--mute']])
  expect(s.toasts).toEqual(['Muted for 60 min'])
  expect(r.text).toBeUndefined()
})

test('mute takes minutes, 0 is until unmuted', async ($, on) => {
  const s = await boot($, on)
  await run($, 'mute 15')
  await run($, 'mute 0')
  expect(s.ran).toEqual([['vibe', '--mute', '15'], ['vibe', '--mute', '0']])
  expect(s.toasts).toEqual(['Muted for 15 min', 'Muted until you unmute'])
})

test('an argument can never become a flag', async ($, on) => {
  const s = await boot($, on)
  await run($, 'genre --uninstall-hooks')
  await run($, 'volume -5')
  await run($, 'mute --stop')
  await run($, 'card ../../x')
  await run($, 'music maybe')
  expect(s.ran).toEqual([])
})

test('genre, volume, music, speak and notify map to one CLI call each', async ($, on) => {
  const s = await boot($, on)
  await run($, 'genre JAZZ')
  await run($, 'volume 30')
  await run($, 'music off')
  await run($, 'speak always')
  await run($, 'notify on')
  await run($, 'calls on')
  await run($, 'unmute')
  expect(s.ran).toEqual([
    ['vibe', '--genre', 'jazz'],
    ['vibe', '--volume', '30'],
    ['vibe', '--music', 'off'],
    ['vibe', '--speak-always'],
    ['vibe', '--notify'],
    ['vibe', '--mute-on-calls'],
    ['vibe', '--unmute'],
  ])
})

test('card asks for the week and says where it went', async ($, on) => {
  const s = await boot($, on)
  await run($, 'card')
  await run($, 'card 30')
  expect(s.ran).toEqual([['vibe', '--report', '7', '--card'], ['vibe', '--report', '30', '--card']])
  expect(s.toasts[0]).toBe('Card saved: /home/u/.vibeaudio/card.png')
})

test('a missing vibe is one clear message', async ($, on) => {
  const s = await boot($, on, { failRun: true })
  await run($, 'mute')
  expect(s.toasts).toEqual(['could not run vibe - install it with: npm i -g vibeaudio'])
})

test('where nothing draws, the answer is text instead of a toast', async ($, on) => {
  const s = await boot($, on, { surfaces: [] })
  const r = await run($, 'mute')
  expect(r.text).toBe('Muted for 60 min')
  expect(s.toasts).toEqual([])
})

test('the band shows only while muted, with the minutes left', async ($, on) => {
  const until = Date.now() + 42 * 60000
  await boot($, on, { files: { '.vibeaudio/muted': JSON.stringify({ since: 'x', until }) } })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /VibeAudio muted - 4[12] min left/ })).toBeDefined()
})

test('the band draws nothing of its own when not muted', async ($, on) => {
  await boot($, on)
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /VibeAudio muted/ })).toBeUndefined()
})

test('an expired mute file does not show the band', async ($, on) => {
  await boot($, on, { files: { '.vibeaudio/muted': JSON.stringify({ since: 'x', until: Date.now() - 1000 }) } })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /VibeAudio muted/ })).toBeUndefined()
})

test('the pane draws the saved settings and its buttons run the CLI', async ($, on) => {
  const s = await boot($, on, { files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'jazz', volume: 30 }) } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: /^music on - sound on$/ })).toBeDefined()
  await ui.press({ key: 'mute' })
  await ui.press({ key: 'vol-up' })
  await ui.press({ key: 'speak' })
  expect(s.ran).toEqual([['vibe', '--mute'], ['vibe', '--volume', '40'], ['vibe', '--speak']])
})

test('the same pane draws on the Desktop app', async ($, on) => {
  await boot($, on)
  await run($, '')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'mute' })).toBeDefined()
})

test('the band is off by default: nothing is drawn when not muted', async ($, on) => {
  await boot($, on)
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /^♪/ })).toBeUndefined()
})

test('band on is remembered, and the band shows the sound and its buttons', async ($, on) => {
  const s = await boot($, on, { files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'jazz', volume: 30 }) } })
  await run($, 'band on')
  expect(s.saved.get('strip')).toBe(true)
  expect(s.toasts).toEqual(['Band on'])
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: '♪ jazz 30%' })).toBeDefined()
  await ui.press({ key: 'strip-mute' })
  expect(s.ran).toEqual([['vibe', '--mute']])
})

test('the pane and the band say why, in the CLI\'s own words', async ($, on) => {
  const why = 'silent: music is off for this project; chimes still play (vibe --music on --here)'
  const s = await boot($, on, { why, strip: true })
  await run($, '')
  const pane = await $.ui.mount({ ...PANE })
  expect(await pane.find({ type: 'Text', text: why })).toBeDefined()
  const band = await $.ui.mount({ ...BAND })
  expect(await band.find({ type: 'Text', text: why })).toBeDefined()
  expect(s.ran).toEqual([]) // reading it is not a change
})

test('the band collapses to mute and volume, remembers it, and expands again', async ($, on) => {
  const s = await boot($, on, { strip: true, why: 'playing', files: { '.vibeaudio/config.json': JSON.stringify({ volume: 40 }) } })
  const ui = await $.ui.mount({ ...BAND })
  await ui.press({ key: 'strip-collapse' })
  expect(s.saved.get('mini')).toBe(true)
  expect(await ui.find({ key: 'strip-genre' })).toBeUndefined()
  expect(await ui.find({ key: 'strip-pane' })).toBeUndefined()
  await ui.press({ key: 'strip-vol-up' })
  expect(s.ran).toEqual([['vibe', '--volume', '50']])
  await ui.press({ key: 'strip-collapse' })
  expect(s.saved.get('mini')).toBe(false)
  expect(await ui.find({ key: 'strip-genre' })).toBeDefined()
})

test('a collapsed band comes back collapsed, spawns no --why, and still shows a mute', async ($, on) => {
  const s = await boot($, on, { strip: true, mini: true, why: 'playing', files: { '.vibeaudio/muted': JSON.stringify({ since: 'x', until: Date.now() + 10 * 60000 - 5000 }) } })
  const ui = await $.ui.mount({ ...BAND })
  await s.clock.advance(31000)
  expect(await ui.find({ type: 'Text', text: /muted 10 min left/ })).toBeDefined()
  expect(await ui.find({ key: 'strip-genre' })).toBeUndefined()
  expect(s.whys.length).toBe(0)
  await ui.press({ key: 'strip-collapse' })
  expect(s.whys.length).toBe(1)
})

test('the band marks the bulb in its colour, full and collapsed, and not without a running light', async ($, on) => {
  const report = (shown: string, at = Date.now()) => JSON.stringify({ pid: 1, at, shown, error: null, on: true })
  const files: Record<string, string> = { '.vibeaudio/light-status.json': report('working') }
  const s = await boot($, on, { strip: true, files })
  const ui = await $.ui.mount({ ...BAND })
  expect((await ui.find({ type: 'Text', text: '\u25cf light' }))?.props.color).toBe('#0096FF')
  await ui.press({ key: 'strip-collapse' })
  files['.vibeaudio/light-status.json'] = report('waiting')
  await s.clock.advance(1100)
  expect((await ui.find({ type: 'Text', text: '\u25cf' }))?.props.color).toBe('#FF7A00')
  files['.vibeaudio/light-status.json'] = report('idle')
  await s.clock.advance(1100)
  expect(await ui.find({ type: 'Text', text: '\u25cb' })).toBeDefined()
  files['.vibeaudio/light-status.json'] = JSON.stringify({ pid: 1, at: Date.now(), shown: 'working', error: 'x', on: true })
  await s.clock.advance(1100)
  expect(await ui.find({ type: 'Text', text: '\u26a0 light' })).toBeDefined()
  files['.vibeaudio/light-status.json'] = JSON.stringify({ pid: 1, at: Date.now(), shown: 'working', error: null, on: false })
  await s.clock.advance(1100)
  expect(await ui.find({ type: 'Text', text: '\u25cb' })).toBeDefined()
  files['.vibeaudio/light-status.json'] = report('working', Date.now() - 60000)
  await s.clock.advance(1100)
  expect(await ui.find({ type: 'Text', text: /\u25cf|\u25cb/ })).toBeUndefined()
  expect(s.lit).toEqual([]) // nothing was spawned for it
})

test('the band comes back on its own in the next session', async ($, on) => {
  await boot($, on, { strip: true })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /^♪/ })).toBeDefined()
})

test('the band does not list other agents', async ($, on) => {
  await boot($, on, {
    strip: true,
    state: { v: 1, status: 'waiting', sessions: [
      { session: 'me', project: '/work/vibeaudio', state: 'working' },
      { session: 'b', project: '/work/api', state: 'waiting' },
      { session: 'c', project: 'C:\\work\\web', state: 'working' },
    ] },
  })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /api|web/ })).toBeUndefined()
})

test('the band shows the last 7 days from the history log', async ($, on) => {
  const now = Date.now()
  const line = (ago: number, ms: number) => JSON.stringify({ at: now - ago, ms, blockedMs: 0, outcome: 'success' })
  await boot($, on, { strip: true, files: { '.vibeaudio/history.jsonl': [line(1000, 60000), line(86400000, 120000), line(9 * 86400000, 999999)].join('\n') } })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: '7 days' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '2 turns' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '3m waited' })).toBeDefined()
})

test('the band buttons run the CLI, and the card button makes the card', async ($, on) => {
  const s = await boot($, on, { strip: true, files: { '.vibeaudio/config.json': JSON.stringify({ volume: 40 }) } })
  const ui = await $.ui.mount({ ...BAND })
  await ui.press({ key: 'strip-music' })
  await ui.press({ key: 'strip-genre' })
  await ui.press({ key: 'strip-vol-down' })
  await ui.press({ key: 'strip-vol-up' })
  await ui.press({ key: 'strip-card' })
  expect(s.ran).toEqual([
    ['vibe', '--music', 'off'],
    ['vibe', '--genre', 'synthwave'],
    ['vibe', '--volume', '30'],
    ['vibe', '--volume', '50'],
    ['vibe', '--report', '7', '--card'],
  ])
})

test('the logo moves only while music plays', async ($, on) => {
  await boot($, on, { strip: true })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: '▃▇▅' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /playing/ })).toBeUndefined()
  await $.turn.start({ turnId: 't1' })
  expect(await ui.find({ type: 'Text', text: /playing/ })).toBeDefined()
  await $.turn.complete({ turnId: 't1', answer: '' })
  expect(await ui.find({ type: 'Text', text: /playing/ })).toBeUndefined()
})

test('the Desktop band draws the logo as an SVG', async ($, on) => {
  await boot($, on, { strip: true, surfaces: ['desktop'] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
})

test('the pane charts the week and drops the hotkey from Desktop labels', async ($, on) => {
  const now = Date.now()
  const line = (ago: number, ms: number) => JSON.stringify({ at: now - ago, ms, blockedMs: 0, outcome: 'success' })
  await boot($, on, { surfaces: ['desktop'], files: { '.vibeaudio/history.jsonl': [line(1000, 60000), line(2 * 86400000, 30000)].join('\n') } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^[\u2581-\u2588\u00b7 ]+$/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', label: 'Mute 1h' })).toBeDefined()
})

const SPINNER = {
  plugin: 'vibeaudio-mod',
  component: 'Spinner',
  requestId: 'spin',
  surface: 'terminal',
  viewport: { columns: 100, rows: 30 },
  props: { word: 'Thinking', message: null, suffix: '…', mode: 'thinking' },
} as const

test('with the band on, the spinner says what is playing', async ($, on) => {
  const s = await boot($, on, { strip: true, files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'jazz' }) } })
  await $.turn.start({ turnId: 't1' })
  await $.ui.mount({ ...SPINNER })
  expect(s.seen.filter((e) => e.component === 'Spinner').pop().props.suffix).toBe(' · ♪ jazz…')
})

test('with the band off, the spinner is left alone', async ($, on) => {
  const s = await boot($, on)
  await $.turn.start({ turnId: 't1' })
  await $.ui.mount({ ...SPINNER })
  expect(s.seen.filter((e) => e.component === 'Spinner').pop().props.suffix).toBe('…')
})

test('with the band on, the spinner says stuck? while this session is stuck', async ($, on) => {
  const state = { v: 1, status: 'stuck', sessions: [{ session: 'me', project: '/work', state: 'stuck' }] }
  const s = await boot($, on, { strip: true, state, files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'jazz' }) } })
  await $.turn.start({ turnId: 't1' })
  await $.ui.mount({ ...SPINNER })
  expect(s.seen.filter((e) => e.component === 'Spinner').pop().props.suffix).toBe(' · ♪ jazz · stuck?…')
})

test('another session stuck does not put stuck? on this spinner', async ($, on) => {
  const state = { v: 1, status: 'stuck', sessions: [{ session: 'me', project: '/work', state: 'working' }, { session: 'other', project: '/api', state: 'stuck' }] }
  const s = await boot($, on, { strip: true, state, files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'jazz' }) } })
  await $.turn.start({ turnId: 't1' })
  await $.ui.mount({ ...SPINNER })
  expect(s.seen.filter((e) => e.component === 'Spinner').pop().props.suffix).toBe(' · ♪ jazz…')
})

test('with the band off and no pane, --why is never spawned', async ($, on) => {
  const s = await boot($, on)
  await s.clock.advance(65000)
  expect(s.whys.length).toBe(0)
  expect(s.lit).toEqual([])
})

test('opening the pane with the band off reads --why, and the refresh keeps it while it is up', async ($, on) => {
  const why = 'idle: no agent is working'
  const s = await boot($, on, { why })
  await run($, '')
  expect(s.whys.length).toBe(1)
  const pane = await $.ui.mount({ ...PANE })
  expect(await pane.find({ type: 'Text', text: why })).toBeDefined()
  await s.clock.advance(30000)
  expect(s.whys.length).toBe(2)
})

test('the pane picks its colours from the theme', async ($, on) => {
  await boot($, on, { theme: 'light', files: { '.vibeaudio/config.json': JSON.stringify({ genre: '8bit' }) } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: '8BIT', color: '#17753f' })).toBeDefined()
})

test('an unknown theme gets the middle palette', async ($, on) => {
  await boot($, on, { theme: 'auto', files: { '.vibeaudio/config.json': JSON.stringify({ genre: '8bit' }) } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: '8BIT', color: '#1f9d55' })).toBeDefined()
})

test('the status chip is a dark block only on a dark theme', async ($, on) => {
  const until = Date.now() + 4 * 60000
  await boot($, on, { theme: 'light', files: { '.vibeaudio/muted': JSON.stringify({ since: 'x', until }) } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  const light = await ui.find({ type: 'Text', text: /^MUTED \d+ MIN$/ })
  expect(light.props.color).toBe('#96590a')
  expect(light.props.backgroundColor).toBeUndefined()
})

test('a dark theme keeps the dark status chip', async ($, on) => {
  const until = Date.now() + 4 * 60000
  await boot($, on, { theme: 'dark', files: { '.vibeaudio/muted': JSON.stringify({ since: 'x', until }) } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: /MUTED/, color: '#ffb454', backgroundColor: '#140c22' })).toBeDefined()
})

test('band needs on or off', async ($, on) => {
  const s = await boot($, on)
  await run($, 'band maybe')
  expect(s.saved.get('strip')).toBe(false)
})

const DOCTOR_PANE = { ...PANE, requestId: 'vibeaudio-doctor' }
const REPORT = [
  '\u001b[1m\u001b[36mVibeAudio\u001b[0m v0.21.0 doctor',
  '',
  '  \u001b[32m\u2714\u001b[0m Audio player              \u001b[90mafplay\u001b[0m',
  '  \u001b[33m!\u001b[0m Codex hook trust          \u001b[90m6 hooks not yet approved\u001b[0m',
  '      fix: start codex and approve each VibeAudio hook once',
  '',
  '\u001b[32mNo problems\u001b[0m, 1 to look at.',
].join('\n')

test('here saves for this project only', async ($, on) => {
  const s = await boot($, on)
  await run($, 'genre zen here')
  await run($, 'volume 20 here')
  await run($, 'music off here')
  await run($, 'genre zen everywhere')
  expect(s.ran).toEqual([
    ['vibe', '--genre', 'zen', '--here'],
    ['vibe', '--volume', '20', '--here'],
    ['vibe', '--music', 'off', '--here'],
  ])
})

test('a folder\'s own settings are what the pane shows, found from a subfolder', async ($, on) => {
  await boot($, on, {
    cwd: '/work/app/src',
    files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'ocean', volume: 25, projects: { '/work/app': { genre: 'zen' } } }) },
  })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: 'music on - sound on - this project' })).toBeDefined()
})

test('the pane saves for the project when asked to', async ($, on) => {
  const s = await boot($, on)
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  await ui.press({ key: 'scope' })
  await ui.press({ key: 'vol-up' })
  expect(s.ran).toEqual([['vibe', '--volume', '50', '--here']])
})

test('doctor shows the report even though vibe exits 1 on a problem', async ($, on) => {
  const s = await boot($, on, { doctor: REPORT })
  const r = await run($, 'doctor')
  expect(s.ran).toEqual([['vibe', '--doctor']])
  expect(r.text).toBeUndefined()
  const ui = await $.ui.mount({ ...DOCTOR_PANE })
  expect(await ui.find({ type: 'Text', text: /Codex hook trust/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /fix: start codex/ })).toBeDefined()
})

test('where nothing draws, doctor answers with the problems only', async ($, on) => {
  await boot($, on, { surfaces: [], doctor: REPORT })
  const r = await run($, 'doctor')
  expect(r.text).toContain('Codex hook trust')
  expect(r.text).toContain('fix: start codex')
  expect(r.text).not.toContain('Audio player')
})

const CHECKS = [
  { level: 'ok', label: 'Audio player', detail: 'afplay', fix: '' },
  { level: 'fail', label: 'Claude Code hooks', detail: 'points at a file that no longer exists', fix: 'vibe --install-hooks' },
  { level: 'warn', label: 'Sound output', detail: 'system volume 4%', fix: 'raise the macOS volume' },
  { level: 'warn', label: 'Odd', detail: 'a fix that only looks like one', fix: 'vibe --install-hooks; rm -rf ~' },
]

test('doctor offers a Fix button only for a fix on the allowed list, and runs it as an argument list', async ($, on) => {
  const s = await boot($, on, { checks: CHECKS })
  await run($, 'doctor')
  expect(s.ran).toEqual([['vibe', '--doctor', '--json']])
  const ui = await $.ui.mount({ ...DOCTOR_PANE })
  expect(await ui.find({ type: 'Text', text: /Claude Code hooks/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /fix: raise the macOS volume/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'fix-1' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'fix-2' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'fix-3' })).toBeUndefined()
  await ui.press({ key: 'fix-1' })
  expect(s.ran).toEqual([['vibe', '--doctor', '--json'], ['vibe', '--install-hooks'], ['vibe', '--doctor', '--json']])
  expect(s.toasts).toEqual(['Ran: vibe --install-hooks'])
})

test('where nothing draws, the JSON doctor answers with the problems only', async ($, on) => {
  await boot($, on, { surfaces: [], checks: CHECKS })
  const r = await run($, 'doctor')
  expect(r.text).toContain('Claude Code hooks')
  expect(r.text).toContain('fix: vibe --install-hooks')
  expect(r.text).not.toContain('Audio player')
})

const USAGE = { startedAt: 0, context: { percent: 42.4 }, rateLimits: [{ kind: 'five_hour', percentUsed: 31 }, { kind: 'seven_day', percentUsed: 12 }] }

test('the band shows context and rate limits only after usage is turned on', async ($, on) => {
  await boot($, on, { strip: true, usage: USAGE })
  const ui = await $.ui.mount({ ...BAND })
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await run($, 'usage on')
  expect(await ui.find({ type: 'Text', text: 'ctx 42%  5h 31%  7d 12%' })).toBeDefined()
  await run($, 'usage off')
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
})

test('usage turns the figure warning-coloured near the limit and rejects other words', async ($, on) => {
  const s = await boot($, on, { strip: true, usage: { startedAt: 0, context: { percent: 91 }, rateLimits: [] } })
  const ui = await $.ui.mount({ ...BAND })
  await run($, 'usage on')
  const hot = await ui.find({ type: 'Text', text: 'ctx 91%' })
  expect(hot.props.color).toBe('warning')
  const r = await run($, 'usage maybe')
  expect(r.text ?? s.toasts.join()).toContain('usage on|off')
})

test('help lists the commands and the "here" option', async ($, on) => {
  const s = await boot($, on, {})
  const r = await run($, 'help')
  const out = (r.text ?? s.toasts.join()) as string
  expect(out).toContain('Usage: /vibeaudio')
  expect(out).toContain('here')
  expect(s.ran).toEqual([])
})

test('the pane redraws at the first press of Band and Usage', async ($, on) => {
  await boot($, on, { strip: true })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Button', label: 'Band off' })).toBeDefined()
  await ui.press({ key: 'strip' })
  expect(await ui.find({ type: 'Button', label: 'Band on' })).toBeDefined()
  expect(await ui.find({ type: 'Button', label: 'Usage on' })).toBeDefined()
  await ui.press({ key: 'usage' })
  expect(await ui.find({ type: 'Button', label: 'Usage off' })).toBeDefined()
})

test('the pane has Stop, Preview, Announce and a 15 minute mute, each one CLI call', async ($, on) => {
  const s = await boot($, on, { files: { '.vibeaudio/config.json': JSON.stringify({ genre: 'zen' }) } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  await ui.press({ key: 'mute-short' })
  await ui.press({ key: 'stop' })
  await ui.press({ key: 'preview' })
  await ui.press({ key: 'announce' })
  expect(s.ran).toEqual([
    ['vibe', '--mute', '15'],
    ['vibe', '--stop'],
    ['vibe', '--preview', 'zen'],
    ['vibe', '--announcements', 'off'],
  ])
  expect((await run($, 'announce maybe')).text ?? s.toasts.join()).toContain('announce on|off')
})

test('an outdated CLI and mod get an update button each, running fixed commands', async ($, on) => {
  const s = await boot($, on, { versions: { cli: '0.1.0', latest: '0.2.0', mod: '0.0.9', cliOutdated: true, modOutdated: true } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: 'vibe 0.1.0 is behind 0.2.0' })).toBeDefined()
  await ui.press({ key: 'update-cli' })
  await ui.press({ key: 'update-mod' })
  expect(s.ran).toEqual([
    ['npm', 'i', '-g', 'vibeaudio'],
    ['claude', 'plugin', 'marketplace', 'update', 'vibeaudio'],
    ['claude', 'plugin', 'update', 'vibeaudio-mod@vibeaudio'],
  ])
})

test('nothing outdated, no update panel', async ($, on) => {
  await boot($, on)
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: 'UPDATE' })).toBeUndefined()
})

test('a version check that lands after the pane opened still draws the update panel', async ($, on) => {
  // The first --versions answers from a stale check and starts a new one.
  const opts: Setup = { versions: { cli: '0.1.0', latest: '0.1.0', mod: '0.1.0', cliOutdated: false, modOutdated: false } }
  const s = await boot($, on, opts)
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: 'UPDATE' })).toBeUndefined()
  opts.versions = { cli: '0.1.0', latest: '0.2.0', mod: '0.1.0', cliOutdated: true, modOutdated: true }
  await s.clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: 'vibe 0.1.0 is behind 0.2.0' })).toBeDefined()
})

test('a CLI too old for --versions is offered an update', async ($, on) => {
  await boot($, on, { versions: 'old' })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: 'vibe is out of date' })).toBeDefined()
})

const BULB = { driver: 'nanoleaf-ble', brightness: 60, on: true, running: true, shown: 'waiting', error: null }

test('without vibeaudio-light there is no Light card, and it is asked once per opening', async ($, on) => {
  const s = await boot($, on)
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: 'LIGHT' })).toBeUndefined()
  await s.clock.advance(65000)
  expect(s.lit).toEqual([['status', '--json']])
})

test('the Light card shows the bulb and its buttons run vibeaudio-light', async ($, on) => {
  const s = await boot($, on, { light: { ...BULB } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: /orange . needs you/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '60%' })).toBeDefined()
  await ui.press({ key: 'light-down' })
  await ui.press({ key: 'light-up' })
  await ui.press({ key: 'light-power' })
  await ui.press({ key: 'light-power' })
  await ui.press({ key: 'light-test' })
  expect(s.lit.filter((a) => a[0] !== 'status')).toEqual([['brightness', '50'], ['brightness', '60'], ['off'], ['on'], ['test', '--running']])
  expect(s.toasts[0]).toBe('light said brightness 50')
  expect(s.ran).toEqual([])
})

test('the Light card follows the bulb while the pane is up', async ($, on) => {
  const bulb = { ...BULB }
  const s = await boot($, on, { light: bulb })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  bulb.shown = 'done'
  await s.clock.advance(5000)
  expect(await ui.find({ type: 'Text', text: /green . finished/ })).toBeDefined()
})

test('a light that is not running says how to start it, and one without brightness has no - and +', async ($, on) => {
  const s = await boot($, on, { light: { ...BULB, driver: 'shortcuts', brightness: null, running: false, shown: null } })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE })
  expect(await ui.find({ type: 'Text', text: /vibeaudio-light start/ })).toBeDefined()
  expect(await ui.find({ key: 'light-up' })).toBeUndefined()
  await ui.press({ key: 'light-test' })
  expect(s.toasts).toEqual(['the light is not running. Start it in a terminal: vibeaudio-light start'])
})

test('light takes 1-100, on, off and test, and nothing else', async ($, on) => {
  const s = await boot($, on, { light: { ...BULB } })
  for (const a of ['light 60', 'light on', 'light off', 'light test']) await run($, a)
  expect(s.lit.filter((a) => a[0] !== 'status')).toEqual([['brightness', '60'], ['on'], ['off'], ['test', '--running']])
  const n = s.lit.length
  for (const a of ['light', 'light 0', 'light 101', 'light --stop', 'light init']) await run($, a)
  expect(s.lit.length).toBe(n)
  expect(s.toasts[s.toasts.length - 1]).toBe('Usage: /vibeaudio light <1-100>|on|off|test')
})

test('the Light card draws on the Desktop app, lit and switched off', async ($, on) => {
  const bulb = { ...BULB }
  const s = await boot($, on, { light: bulb })
  await run($, '')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /orange . needs you/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', color: '#FF7A00' })).toBeDefined()
  expect((await ui.find({ key: 'light-up' }))?.props.label).toBe('Light +')
  bulb.on = false
  await s.clock.advance(5000)
  expect(await ui.find({ type: 'Text', text: /switched off/ })).toBeDefined()
})
