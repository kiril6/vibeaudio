// VibeAudio controls for Claude Code. This mod never writes VibeAudio's
// settings itself: every change is the `vibe` CLI run with an argument list,
// so it cannot drift from the CLI. It reads ~/.vibeaudio/config.json and
// ~/.vibeaudio/muted (two small files the CLI owns) only to draw what is set, and
// the running light's light-status.json to draw the bulb's mark.
//
// Validation rules shape this file: `$` is passed only to top-level
// functions, event names are literals, and nothing is imported.

const PANE = 'vibeaudio'
// Keep in step with AVAILABLE_GENRES in src/player.js (a root test checks it).
const GENRES = ['lofi', 'synthwave', '8bit', 'electronic', 'jazz', 'zen', 'piano', 'drone', 'rain', 'ocean', 'house', 'dubtechno', 'shoegaze', 'gamelan', 'musicbox', 'newyear']
// A holiday song is picked by name, never landed on by pressing "next genre".
const NEXT_GENRES = GENRES.filter((g) => g !== 'newyear')
const DEFAULT_MUTE_MINUTES = 60
const REFRESH_MS = 30000
const NO_VIBE = 'could not run vibe - install it with: npm i -g vibeaudio'
const HELP = 'Usage: /vibeaudio [mute [min] | unmute | genre <name> | volume <5-100> | music on|off | speak off|auto|always | notify on|off | calls on|off | announce on|off | preview | card [days] | doctor | band on|off | usage on|off | light <1-100>|on|off|test | test | stop | status | help]'
const HELP_HERE = 'Add "here" to save for this project only: /vibeaudio genre jazz here'

// What the pane and the band draw, refreshed from the two files.
let view = { genre: 'lofi', volume: 40, music: true, speak: 'off', notify: false, calls: false, announce: true, muteUntil: undefined, here: false }
let note = ''
let cardFile = null
let cardIsPng = false
// The optional band above the prompt: off until asked, remembered in $.store.
let strip = false
// The band collapsed to one short row, remembered in $.store.
let mini = false
let others = []
let why = '' // `vibe --why`: the CLI's one-line answer to why it is playing or silent
let stuck = false // this session is `stuck` in `vibe --state` (failing tool calls); read with the band on
const POLL_MS = 5000
const RECHECK_MS = 3000
const FRAME_MS = 600
// This session's turn (turn.start / turn.complete), the last 7 days from
// history.jsonl, and the equalizer's frame.
let working = false
let stats = null
// Opt-in: context fill and rate limits on the band, from what the status line has.
let usageOn = false
let usage = null
let frame = 0
// Only the terminal's text bars need a redraw per frame; the SVG animates itself, and a redraw restarts it.
let ticks = false
// The pane's choice of where genre, volume and music are saved: everywhere or this project.
let scopeHere = false
// `vibe --doctor --json`'s checks ({level, label, detail, fix}), drawn in a pane
// of their own; `doctor` holds plain lines instead for a CLI too old for --json.
let doctor = []
let checks = null
const DOCTOR = 'vibeaudio-doctor'
// The only fixes that get a button: a doctor fix must equal one of these
// exactly, and the button runs the argument list beside it, never the text.
// Not `vibe --stop`: its only check is a stale pid file that clears itself, and a
// stop ends every session in flight, other agents' turns included.
const FIXES = {
  'vibe --install-hooks': ['--install-hooks'],
  'vibe --unmute': ['--unmute'],
  'vibe --no-notify': ['--no-notify'],
  'vibe --success-chime default': ['--success-chime', 'default'],
  'vibe --failure-chime default': ['--failure-chime', 'default'],
  'vibe --attention-chime default': ['--attention-chime', 'default'],
}
const MARK = { ok: '\u2714', warn: '!', fail: '\u2718' }
// `vibe --versions`, read when the pane opens; the Update panel draws only when something is behind.
let versions = null
let updating = false

// `vibeaudio-light status --json`, the optional smart bulb: null hides its card.
let light = null
const LIGHT_HELP = 'Usage: /vibeaudio light <1-100>|on|off|test'
// The band's bulb mark, from the file a running `vibeaudio-light start` rewrites on
// every change: read, not spawned, so it can follow the bulb each second. null = none.
let bulb = null
const BULB_MS = 1000
const BULB_STALE_MS = 30000 // `start` reports at least every 10 s

// Colours as in light/src/colors.js (a root test checks them).
const LIGHTS = {
  idle: { text: 'off \u00b7 nothing running' },
  working: { color: '#0096FF', text: 'blue \u00b7 working' },
  waiting: { color: '#FF7A00', text: 'orange \u00b7 needs you' },
  stuck: { color: '#DC2626', text: 'red \u00b7 stuck' },
  done: { color: '#00C83C', text: 'green \u00b7 finished' },
  failed: { color: '#9333EA', text: 'violet \u00b7 failed' },
}

// The site's design tokens (docs/index.html :root), in three strengths: the
// site's own neon for a dark theme, a deeper set for a light one, and a middle
// set when the theme is "auto" and nothing says which the terminal is.
const PALETTES = {
  dark: { pink: '#ff2e97', cyan: '#00e5ff', purple: '#a855f7', amber: '#ffb454', genre: { lofi: '#ffb454', synthwave: '#ff2e97', '8bit': '#39ff8d', electronic: '#00e5ff', jazz: '#ff7a45', zen: '#39ffc9', piano: '#7cb8ff', drone: '#c084fc', rain: '#5ab0ff', ocean: '#2dd4bf', house: '#ffd23f', dubtechno: '#8c7bff', shoegaze: '#ff9ad5', gamelan: '#e6b866', musicbox: '#ffc2e2', newyear: '#cfe3ff' } },
  mid: { pink: '#e6007e', cyan: '#0e91ad', purple: '#9b4de8', amber: '#bf7a00', genre: { lofi: '#bf7a00', synthwave: '#e6007e', '8bit': '#1f9d55', electronic: '#0e91ad', jazz: '#e0541b', zen: '#12a37f', piano: '#3b82d6', drone: '#a05be0', rain: '#2e86de', ocean: '#14a898', house: '#b88a00', dubtechno: '#6a55e0', shoegaze: '#d65aa6', gamelan: '#a87a2a', musicbox: '#c76a9c', newyear: '#5f7fb0' } },
  light: { pink: '#c4006a', cyan: '#00728a', purple: '#7a2fd0', amber: '#96590a', genre: { lofi: '#96590a', synthwave: '#c4006a', '8bit': '#17753f', electronic: '#00728a', jazz: '#b8400f', zen: '#0d7a5f', piano: '#1f5fb0', drone: '#7e3fc0', rain: '#1c64b8', ocean: '#0d7f73', house: '#856200', dubtechno: '#4b37b8', shoegaze: '#a83a7e', gamelan: '#7d5815', musicbox: '#964a72', newyear: '#3f5f92' } },
}
// The status chip: a dark block with neon text on a dark theme. On a light or auto theme
// it is plain bold text in the theme's ink, since a dark block on white looked heavy.
const CHIP = { bg: '#140c22', ...PALETTES.dark }
let INK = PALETTES.mid

async function readTheme($) {
  try {
    const row = (await $.config.list()).find((r) => r.key === 'theme')
    const t = String((row && row.value) || '')
    INK = PALETTES[/light/i.test(t) ? 'light' : /dark/i.test(t) ? 'dark' : 'mid']
  } catch (err) {
    INK = PALETTES.mid
  }
}

// A titled card: rounded border in the section's colour.
function panel(Box, Text, title, color, children) {
  return Box({
    flexDirection: 'column',
    borderStyle: 'round',
    borderColor: color,
    paddingX: 1,
    children: [Text({ color, bold: true, children: [title] }), ...children],
  })
}

const stripAnsi = (s) => String(s).replace(/\u001b\[[0-9;]*m/g, '')
const firstLine = (s) => stripAnsi(s).split('\n').map((l) => l.trim()).find(Boolean) || ''

async function home($) {
  return (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
}

async function readJson($, file) {
  try {
    return JSON.parse(await $.fs.read(file))
  } catch (err) {
    return null
  }
}

// muteUntil: undefined = not muted, null = muted with no end, number = ends then.
async function refresh($) {
  // A redraw restarts the SVG's own animation, so the 30 s refresh draws only when something it shows changed.
  const before = JSON.stringify([view, stats, INK, usage, minutesLeft()])
  const dir = (await home($)) + '/.vibeaudio/'
  const config = (await readJson($, dir + 'config.json')) || {}
  const mute = await readJson($, dir + 'muted')
  const speak = String(config.speak ?? '').trim().toLowerCase()
  const mine = projectEntry(config, await $.session.cwd())
  const pick = (key) => (mine[key] !== undefined ? mine[key] : config[key])
  view = {
    genre: typeof pick('genre') === 'string' ? pick('genre') : 'lofi',
    volume: Number.isFinite(Number(pick('volume'))) ? Number(pick('volume')) : 40,
    music: !['off', '0', 'false', 'no'].includes(String(pick('music') ?? 'on').trim().toLowerCase()),
    here: ['genre', 'volume', 'music'].some((k) => mine[k] !== undefined),
    speak: speak === 'always' ? 'always' : ['1', 'true', 'on', 'yes', 'auto'].includes(speak) ? 'auto' : 'off',
    notify: ['1', 'true', 'on', 'yes'].includes(String(config.notify ?? '').trim().toLowerCase()),
    calls: ['1', 'true', 'on', 'yes'].includes(String(config.muteOnCalls ?? '').trim().toLowerCase()),
    announce: !['0', 'false', 'off', 'no'].includes(String(config.announce ?? '').trim().toLowerCase()),
    muteUntil: mute ? (mute.until ? Number(mute.until) : null) : undefined,
  }
  await readStats($)
  await readTheme($)
  if ((strip && !mini) || (await paneUp($))) await readWhy($)
  if (usageOn) {
    try { takeUsage(await $.session.usage()) } catch (err) { usage = null }
  }
  if (JSON.stringify([view, stats, INK, usage, minutesLeft()]) !== before) $.ui.invalidate('ui.render')
}

// The totals the week card shows, read from the CLI's own log; drawn only.
async function readStats($) {
  try {
    const text = await $.fs.read((await home($)) + '/.vibeaudio/history.jsonl')
    const since = Date.now() - 7 * 86400000
    let turns = 0
    let waited = 0
    const days = [0, 0, 0, 0, 0, 0, 0]
    for (const line of text.split('\n')) {
      let t = null
      try { t = JSON.parse(line) } catch (err) { t = null }
      if (!t || !(t.at >= since)) continue
      turns++
      const ms = Math.max(0, (Number(t.ms) || 0) - (Number(t.blockedMs) || 0))
      waited += ms
      // Local calendar days, as the card's dayTotals() buckets them; index 6 is today.
      const ago = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t.at).setHours(0, 0, 0, 0)) / 86400000)
      days[Math.max(0, 6 - ago)] += ms
    }
    stats = { turns, waited, days }
  } catch (err) {
    stats = null
  }
}

// One block per day, tallest = busiest, a dot for a day with nothing.
function sparkline(days) {
  const peak = Math.max(...days)
  const blocks = '\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588'
  return days.map((d) => (d > 0 ? blocks[Math.min(7, Math.floor((d / peak) * 7.99))] : '\u00b7')).join(' ')
}

function duration(ms) {
  const m = Math.round(ms / 60000)
  if (m < 1) return Math.round(ms / 1000) + 's'
  return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
}

// Context fill and rate-limit windows as one short string, and whether any is near its limit.
function usageText() {
  if (!usage) return null
  const parts = []
  if (usage.ctx !== undefined) parts.push('ctx ' + Math.round(usage.ctx) + '%')
  for (const l of usage.limits) {
    const tag = l.kind === 'five_hour' ? '5h' : l.kind === 'seven_day' ? '7d' : null
    if (tag) parts.push(tag + ' ' + Math.round(l.percentUsed) + '%')
  }
  if (!parts.length) return null
  const peak = Math.max(usage.ctx || 0, ...usage.limits.map((l) => l.percentUsed))
  return { text: parts.join('  '), hot: peak >= 80 }
}

function takeUsage(u) {
  usage = { ctx: u.context && typeof u.context.percent === 'number' ? u.context.percent : undefined, limits: Array.isArray(u.rateLimits) ? u.rateLimits : [] }
}

// Music is in the air: not muted, music on, and some agent is working.
function playing() {
  return minutesLeft() === undefined && view.music && (working || others.some((o) => o.state === 'working'))
}

// The logo: headphones around three level bars, which move while music plays.
function logoSvg(on) {
  const bar = (x, base, frames) => {
    const hs = on ? frames : [base]
    const anim = on
      ? '<animate attributeName="height" values="' + hs.join(';') + '" dur="1.2s" repeatCount="indefinite"/>' +
        '<animate attributeName="y" values="' + hs.map((h) => 354 - h / 2).join(';') + '" dur="1.2s" repeatCount="indefinite"/>'
      : ''
    return '<rect x="' + x + '" y="' + (354 - hs[0] / 2) + '" width="22" height="' + hs[0] + '" rx="11" fill="' + INK.cyan + '">' + anim + '</rect>'
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="70 120 372 320"><defs>' +
    '<linearGradient id="g" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="' + INK.purple + '"/><stop offset="0.55" stop-color="' + INK.pink + '"/><stop offset="1" stop-color="' + INK.amber + '"/></linearGradient></defs>' +
    '<path d="M120 300V272a136 136 0 0 1 272 0V300" fill="none" stroke="url(#g)" stroke-width="30" stroke-linecap="round"/>' +
    '<rect x="86" y="286" width="76" height="136" rx="32" fill="url(#g)"/><rect x="350" y="286" width="76" height="136" rx="32" fill="url(#g)"/>' +
    bar(212, 56, [56, 112, 40, 96, 56]) + bar(245, 116, [116, 60, 120, 52, 116]) + bar(278, 72, [72, 30, 104, 64, 72]) + '</svg>'
}

// The same three bars as text, for the terminal, which has no SVG.
function logoText(on) {
  const g = '\u2581\u2582\u2583\u2584\u2585\u2586\u2587'
  if (!on) return '\u2583\u2587\u2585'
  return [0, 1, 2].map((i) => g[(frame * 3 + i * 5) % 7]).join('')
}

// The settings saved for this folder: the nearest entry walking up from the
// session's directory, as the CLI's projectSettings() does.
function projectEntry(config, cwd) {
  const projects = config.projects
  if (!projects || typeof projects !== 'object' || typeof cwd !== 'string') return {}
  let dir = cwd.length > 1 ? cwd.replace(/[\\/]+$/, '') : cwd
  for (let i = 0; i < 64; i++) {
    const entry = projects[dir]
    if (entry && typeof entry === 'object') return entry
    const parent = dir.replace(/[\\/][^\\/]*$/, '')
    if (parent === dir || parent === '') return {}
    dir = parent
  }
  return {}
}

function minutesLeft() {
  if (view.muteUntil === undefined) return undefined
  if (view.muteUntil === null) return null
  const left = Math.ceil((view.muteUntil - Date.now()) / 60000)
  return left > 0 ? left : undefined
}

// Runs the CLI. Never throws: a failure is { ok: false, message }.
async function vibe($, argv, timeoutMs) {
  try {
    const r = await $.process.run(['vibe', ...argv], { timeoutMs: timeoutMs || 15000 })
    if (r.exitCode === 0) return { ok: true, out: r.stdout }
    return { ok: false, out: r.stdout, message: firstLine(r.stderr) || firstLine(r.stdout) || 'vibe exited with ' + r.exitCode }
  } catch (err) {
    return { ok: false, message: NO_VIBE }
  }
}

async function draws($) {
  const surfaces = await $.session.surfaces()
  return surfaces.some((s) => s === 'terminal' || s === 'desktop')
}

// A toast where something draws; text where nothing does (VS Code, -p). Text
// is read by the model, so it is used only when a toast would not be seen.
async function say($, text) {
  if (await draws($)) {
    note = text
    $.ui.toast(text)
    $.ui.invalidate('ui.render')
    return {}
  }
  return { text }
}

async function change($, argv, okText) {
  const r = await vibe($, argv)
  await refresh($)
  return say($, r.ok ? okText : r.message)
}

async function makeCard($, days) {
  const r = await vibe($, ['--report', String(days), '--card'], 25000)
  if (!r.ok) return say($, r.message)
  const dir = (await home($)) + '/.vibeaudio/card.'
  cardIsPng = await $.fs.exists(dir + 'png')
  cardFile = dir + (cardIsPng ? 'png' : 'svg')
  return say($, 'Card saved: ' + cardFile)
}

async function openCard($) {
  if (!cardFile) return say($, 'Make the card first')
  for (const opener of ['open', 'xdg-open']) {
    try {
      const r = await $.process.run([opener, cardFile], { timeoutMs: 10000 })
      if (r.exitCode === 0) return {}
    } catch (err) {
      // not installed here; try the next
    }
  }
  return say($, 'Card is at ' + cardFile)
}

// The CLI's own words (explainMusic), so the pane and band cannot disagree with --status.
// Spawned only while the band or the pane shows it (#60).
async function readWhy($) {
  const r = await vibe($, ['--why'], 5000)
  const next = r.ok ? firstLine(r.out) : ''
  if (next !== why) {
    why = next
    $.ui.invalidate('ui.render')
  }
}

async function paneUp($) {
  try {
    return (await $.ui.panes()).some((p) => p.id === PANE)
  } catch (err) {
    return false
  }
}

// Other agents on this machine, and whether this session is stuck, from one
// `vibe --state`; only polled while the band is on.
async function pollOthers($) {
  if (light && (await paneUp($))) await readLight($)
  if (!strip) return
  if (!mini) await readWhy($)
  const r = await vibe($, ['--state'], 5000)
  let next = []
  let mineStuck = false
  try {
    const own = await $.session.id()
    const sessions = JSON.parse(r.out).sessions
    mineStuck = sessions.some((x) => x.session === own && x.state === 'stuck')
    next = sessions
      .filter((x) => x.session !== own)
      .map((x) => ({ name: String(x.project || '').split(/[\\/]/).filter(Boolean).pop() || 'agent', state: x.state }))
  } catch (err) {
    next = []
  }
  if (JSON.stringify(next) !== JSON.stringify(others) || mineStuck !== stuck) {
    others = next
    stuck = mineStuck
    $.ui.invalidate('ui.render')
  }
}

// A failed read keeps the last answer; opening the pane clears it first, so
// without the light installed this is one spawn per opening and nothing after.
async function readLight($) {
  try {
    const r = await $.process.run(['vibeaudio-light', 'status', '--json'], { timeoutMs: 5000 })
    const next = JSON.parse(r.stdout)
    if (r.exitCode !== 0 || next.v !== 1 || JSON.stringify(next) === JSON.stringify(light)) return
    light = next
    $.ui.invalidate('ui.render')
  } catch (err) {
    // not installed, or an older one
  }
}

// Only saves settings and asks: a running `vibeaudio-light start` does the rest.
// Nothing here may open the bulb, since macOS kills Bluetooth started from Claude Code.
async function changeLight($, argv) {
  let text
  try {
    const r = await $.process.run(['vibeaudio-light', ...argv], { timeoutMs: 10000 })
    text = firstLine(r.exitCode === 0 ? r.stdout : r.stderr).replace(/^vibeaudio-light: /, '') || 'vibeaudio-light exited with ' + r.exitCode
  } catch (err) {
    return say($, 'could not run vibeaudio-light - is it installed?')
  }
  await readLight($)
  return say($, text)
}

// What the bulb shows, as { text, color }.
function lightLine() {
  if (!light.running) return { text: 'not running \u00b7 in a terminal: vibeaudio-light start' }
  if (light.error) return { text: 'cannot reach the bulb: ' + light.error, color: INK.amber }
  if (!light.on) return { text: 'switched off \u00b7 stays dark until you turn it on' }
  return Object.hasOwn(LIGHTS, light.shown) ? LIGHTS[light.shown] : { text: 'connecting' }
}

async function setUsage($, on) {
  usageOn = on
  await $.store.set('usage', on)
  usage = null
  await refresh($)
  $.ui.invalidate('ui.render') // refresh redraws only on a change in what it reads, and this flag is not one
  return say($, on ? 'Usage on the band' : 'Usage off the band')
}

async function readBulb($) {
  if (!strip) return
  let next = null
  try {
    const s = JSON.parse(await $.fs.read((await home($)) + '/.vibeaudio/light-status.json'))
    if (Math.abs(Date.now() - s.at) <= BULB_STALE_MS) next = { shown: s.shown, on: s.on !== false, error: Boolean(s.error) }
  } catch (err) {
    // no light, or its `start` is not running
  }
  if (JSON.stringify(next) === JSON.stringify(bulb)) return
  bulb = next
  $.ui.invalidate('ui.render')
}

// A dot in the bulb's colour; hollow while it is dark.
function bulbMark() {
  if (!bulb) return null
  if (bulb.on && bulb.error) return { mark: '\u26a0', text: 'light unreachable', color: 'warning' }
  const color = bulb.on && Object.hasOwn(LIGHTS, bulb.shown) ? LIGHTS[bulb.shown].color : undefined
  return { mark: color ? '\u25cf' : '\u25cb', text: 'light', color }
}

async function setMini($, on) {
  mini = on
  $.ui.invalidate('ui.render') // before any spawn, so the press feels instant
  await $.store.set('mini', on)
  if (!on) await readWhy($)
}

async function setStrip($, on) {
  strip = on
  await $.store.set('strip', on)
  others = []
  stuck = false
  await refresh($)
  $.ui.invalidate('ui.render')
  await pollOthers($)
  await readBulb($)
  return say($, on ? 'Band on' : 'Band off')
}

function anyOutdated() {
  return Boolean(versions && (versions.cliOutdated || versions.modOutdated))
}

// A CLI too old to know --versions is itself the thing to update.
async function readVersions($) {
  const r = await vibe($, ['--versions'], 5000)
  let next = null
  try {
    next = r.ok ? JSON.parse(r.out) : /--versions/.test(r.message) ? { cliOutdated: true } : null
  } catch (err) {
    next = null
  }
  versions = next
  $.ui.invalidate('ui.render')
}

// The two update buttons: fixed argument lists, run only on a press.
async function update($, commands, stillOld, doneText) {
  if (updating) return {}
  updating = true
  try {
    await say($, 'Updating...')
    for (const argv of commands) {
      let failed = ''
      try {
        const r = await $.process.run(argv, { timeoutMs: 120000 })
        if (r.exitCode !== 0) failed = firstLine(r.stderr) || firstLine(r.stdout) || 'exit ' + r.exitCode
      } catch (err) {
        failed = firstLine(err.message) || 'could not run ' + argv[0]
      }
      if (failed) return say($, 'Update failed (' + failed + '). Run: ' + commands.map((c) => c.join(' ')).join(' && '))
    }
    await readVersions($)
    return say($, versions && versions[stillOld] ? 'Still old. Run: ' + commands.map((c) => c.join(' ')).join(' && ') : doneText)
  } finally {
    updating = false
  }
}

function updateCli($) {
  return update($, [['npm', 'i', '-g', 'vibeaudio']], 'cliOutdated', 'vibe updated')
}

function updateMod($) {
  return update($, [['claude', 'plugin', 'marketplace', 'update', 'vibeaudio'], ['claude', 'plugin', 'update', 'vibeaudio-mod@vibeaudio']], 'modOutdated', 'Mod updated - run /reload-plugins, or restart Claude Code')
}

// vibe --doctor exits 1 when it finds a problem, and its report is still the
// answer, so the output is used whatever the exit code was.
let doctorBusy = false

// The check takes a few seconds, so the pane opens at once with a waiting line, and a second press while it runs does nothing.
async function runDoctor($) {
  if (doctorBusy) return {}
  doctorBusy = true
  try {
    const pane = await draws($)
    if (pane) {
      doctor = ['Checking your setup...']
      checks = null
      await $.ui.open({ id: DOCTOR, title: 'Doctor', focus: true, closeOnEscape: true })
      $.ui.invalidate('ui.render')
    }
    checks = await readChecks($)
    if (checks) {
      doctor = []
      if (!pane) return { text: checks.filter((c) => c.level !== 'ok').map(checkText).join('\n') || 'No problems.' }
      $.ui.invalidate('ui.render')
      return {}
    }
    const r = await vibe($, ['--doctor'], 30000)
    const text = stripAnsi(r.out || '')
    if (!text.trim()) {
      doctor = [r.message || 'doctor printed nothing']
      if (pane) $.ui.invalidate('ui.render')
      return pane ? {} : say($, doctor[0])
    }
    doctor = text.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '')
    if (!pane) {
      const interesting = doctor.filter((l) => !/^\s+[\u2714]/.test(l) && !/doctor\s*$/.test(l))
      return { text: interesting.join('\n') }
    }
    $.ui.invalidate('ui.render')
    return {}
  } finally {
    doctorBusy = false
  }
}

// null when the CLI is too old for --json (or printed nothing usable): the
// caller falls back to the text report.
async function readChecks($) {
  const r = await vibe($, ['--doctor', '--json'], 30000)
  try {
    const list = JSON.parse(r.out || '').checks
    if (!Array.isArray(list)) return null
    return list
      .filter((c) => c && MARK[c.level])
      .map((c) => ({ level: c.level, label: String(c.label || ''), detail: String(c.detail || ''), fix: String(c.fix || '') }))
  } catch (err) {
    return null
  }
}

function checkText(c) {
  return MARK[c.level] + ' ' + c.label + (c.detail ? '  ' + c.detail : '') + (c.fix ? '\n    fix: ' + c.fix : '')
}

// One press, one allowed command; the report runs again so the fixed line turns green.
let fixing = false
async function runFix($, c) {
  const argv = Object.hasOwn(FIXES, c.fix) ? FIXES[c.fix] : null
  if (!argv || fixing) return
  fixing = true
  try {
    const r = await vibe($, argv, 30000)
    await say($, r.ok ? 'Ran: ' + c.fix : r.message)
  } finally {
    fixing = false
  }
  await runDoctor($)
}

function summary() {
  const left = minutesLeft()
  const sound = left === undefined ? 'sound on' : left === null ? 'muted' : 'muted ' + left + ' min'
  return view.genre + ' - ' + view.volume + '% - music ' + (view.music ? 'on' : 'off') + ' - ' + sound + (view.here ? ' - this project' : '')
}

const INT = /^\d{1,4}$/
const WORD = /^[a-z0-9]{1,24}$/i

// One typed line to one CLI call. Every argument is checked before it can
// become a flag.
async function runLine($, line) {
  const [cmd, arg, extra] = line.trim().split(/\s+/)
  const sub = (cmd || '').toLowerCase()
  switch (sub) {
    case '':
    case 'pane':
      if (!(await draws($))) return say($, summary())
      await refresh($)
      await $.ui.open({ id: PANE, title: 'VibeAudio', focus: true, closeOnEscape: true })
      // refresh() ran before the pane was up, so with the band off or collapsed it skipped this.
      if (!strip || mini) await readWhy($)
      light = null
      await readLight($)
      await readVersions($)
      // That call answers from the last daily check and may only have started a
      // new one, so look again once it has had time to land.
      if (!anyOutdated()) $.clock.after(RECHECK_MS, async () => { if (!updating && (await paneUp($))) await readVersions($) })
      return {}
    case 'status':
      await refresh($)
      return say($, summary())
    case 'mute': {
      if (arg !== undefined && !INT.test(arg)) return say($, HELP)
      const minutes = arg === undefined ? DEFAULT_MUTE_MINUTES : Number(arg)
      return change($, arg === undefined ? ['--mute'] : ['--mute', arg], minutes === 0 ? 'Muted until you unmute' : 'Muted for ' + minutes + ' min')
    }
    case 'unmute':
      return change($, ['--unmute'], 'Unmuted')
    case 'genre':
      if (!arg || !WORD.test(arg)) return say($, 'Genres: ' + GENRES.join(', ') + ', random')
      if (extra !== undefined && extra !== 'here') return say($, HELP_HERE)
      return change($, ['--genre', arg.toLowerCase(), ...(extra ? ['--here'] : [])], 'Genre: ' + arg.toLowerCase() + (extra ? ' for this project' : ''))
    case 'volume':
      if (!arg || !INT.test(arg)) return say($, 'Volume is 5-100')
      if (extra !== undefined && extra !== 'here') return say($, HELP_HERE)
      return change($, ['--volume', arg, ...(extra ? ['--here'] : [])], 'Volume: ' + arg + '%' + (extra ? ' for this project' : ''))
    case 'music':
      if (arg !== 'on' && arg !== 'off') return say($, 'Usage: /vibeaudio music on|off')
      if (extra !== undefined && extra !== 'here') return say($, HELP_HERE)
      return change($, ['--music', arg, ...(extra ? ['--here'] : [])], 'Music: ' + arg + (extra ? ' for this project' : ''))
    case 'doctor':
      return runDoctor($)
    case 'announce':
      if (arg !== 'on' && arg !== 'off') return say($, 'Usage: /vibeaudio announce on|off')
      return change($, ['--announcements', arg], 'Announcements: ' + arg)
    case 'preview': {
      const g = GENRES.includes(view.genre) || view.genre === 'random' ? view.genre : 'lofi'
      const r = await vibe($, ['--preview', g], 40000)
      return say($, r.ok ? 'Previewed ' + g : r.message)
    }
    case 'speak': {
      const flag = { off: '--no-speak', auto: '--speak', always: '--speak-always' }[arg]
      if (!flag) return say($, 'Usage: /vibeaudio speak off|auto|always')
      return change($, [flag], 'Speak: ' + arg)
    }
    case 'notify':
      if (arg !== 'on' && arg !== 'off') return say($, 'Usage: /vibeaudio notify on|off')
      return change($, [arg === 'on' ? '--notify' : '--no-notify'], 'Banners: ' + arg)
    case 'calls':
      if (arg !== 'on' && arg !== 'off') return say($, 'Usage: /vibeaudio calls on|off')
      return change($, [arg === 'on' ? '--mute-on-calls' : '--no-mute-on-calls'], 'Quiet on calls: ' + arg)
    case 'card':
      if (arg !== undefined && !INT.test(arg)) return say($, HELP)
      return makeCard($, arg === undefined ? 7 : Number(arg))
    case 'band':
    case 'strip': // the old name
      if (arg !== 'on' && arg !== 'off') return say($, 'Usage: /vibeaudio band on|off')
      return setStrip($, arg === 'on')
    case 'usage':
      if (arg !== 'on' && arg !== 'off') return say($, 'Usage: /vibeaudio usage on|off')
      return setUsage($, arg === 'on')
    case 'light':
      if (['on', 'off'].includes(arg)) return changeLight($, [arg])
      if (arg === 'test') return changeLight($, ['test', '--running'])
      if (INT.test(arg || '') && Number(arg) >= 1 && Number(arg) <= 100) return changeLight($, ['brightness', String(Number(arg))])
      return say($, LIGHT_HELP)
    case 'test': {
      const r = await vibe($, ['--announce', 'VibeAudio test'])
      return say($, r.ok ? 'Test signal sent' : r.message)
    }
    case 'stop':
      return change($, ['--stop'], 'Music stopped')
    case 'help':
      return say($, HELP + '\n' + HELP_HERE)
    default:
      return say($, HELP)
  }
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    // A taken name throws and a throwing hook is skipped, so register last.
    try {
      await $.command.register({
        name: 'vibeaudio',
        description: 'Control VibeAudio: mute, genre, volume, music, speech, share card',
        argumentHint: '[mute | unmute | genre <name> | volume <n> | card | band on|off | usage on|off | announce on|off | light <n>|on|off | preview | help ...]',
        immediate: true,
      })
    } catch (err) {
      $.ui.log('vibeaudio-mod: ' + err.message)
    }
    strip = (await $.store.get('strip')) === true
    mini = (await $.store.get('mini')) === true
  usageOn = (await $.store.get('usage')) === true
    await refresh($)
    await pollOthers($)
    $.clock.every(POLL_MS, () => pollOthers($))
    await readBulb($)
    $.clock.every(BULB_MS, () => readBulb($))
    ticks = (await $.session.surfaces()).includes('terminal')
    $.clock.every(FRAME_MS, () => {
      if (ticks && strip && !mini && playing()) {
        frame++
        $.ui.invalidate('ui.render')
      }
    })
    // Catches an unmute or mute made elsewhere, and redraws the minutes left.
    $.clock.every(REFRESH_MS, () => refresh($))
    return next(e)
  })

  // The status line's own figures, pushed when they move.
  on('session.measure', async ($, e, next) => {
    if (usageOn) {
      const before = JSON.stringify(usageText())
      takeUsage(e)
      // A redraw restarts the logo's animation, so only a figure that changed gets one.
      if (JSON.stringify(usageText()) !== before) $.ui.invalidate('ui.render')
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    working = true
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    working = false
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // With the band on, the spinner says what is playing while Claude works, and
  // `stuck?` while the stuck heartbeat plays: nothing else in Claude Code shows it.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    if (!strip) return next(e)
    const music = minutesLeft() !== undefined ? ' \u00b7 \u266a muted' : playing() ? ' \u00b7 \u266a ' + view.genre : ''
    const tag = music + (stuck ? ' \u00b7 stuck?' : '')
    if (!tag) return next(e)
    const base = String(e.props.suffix ?? '\u2026')
    return next({ ...e, props: { ...e.props, suffix: base.replace(/\u2026$/, '') + tag + '\u2026' } })
  })

  on('command.run', { command: 'vibeaudio' }, async ($, e) => runLine($, e.args || ''))

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const { Box, Text, Button: Raw, Select, Image, Svg, Link } = $.ui.resolve(e)
    // The terminal shows no hotkey on a bracketed button, so the label names it; the Desktop app draws its own.
    const Button = (props) => Raw(e.surface === 'terminal' ? props : { ...props, label: props.label.replace(/ \([a-z0-9]\)$/, '') })
    const left = minutesLeft()
    const muted = left !== undefined
    const live = playing()
    const run = (argv, okText) => async () => { await change($, argv, okText) }
    const cycle = { off: 'auto', auto: 'always', always: 'off' }
    const speakArg = { off: '--no-speak', auto: '--speak', always: '--speak-always' }
    const volDown = Math.max(5, view.volume - 10)
    const volUp = Math.min(100, view.volume + 10)
    const nextSpeak = cycle[view.speak]
    const scopeArg = scopeHere ? ['--here'] : []
    const accent = INK.genre[view.genre] || INK.pink
    const row = (children) => Box({ flexDirection: 'row', columnGap: 2, flexWrap: 'wrap', children })

    const picture = e.surface === 'terminal' && cardFile && cardIsPng
      ? [Image({ key: 'card-image', source: { file: cardFile, format: 'png' }, columns: 36, rows: 18, alt: 'Your week as a card: ' + cardFile })]
      : []

    const logo = e.surface === 'terminal'
      ? Text({ color: INK.pink, bold: true, children: [logoText(live)] })
      : Svg({ source: logoSvg(live), alt: 'VibeAudio', width: 48, height: 42, isInteractive: live })
    const ink = INK === PALETTES.dark ? CHIP : INK
    const pill = muted
      ? { text: ' MUTED ' + (left === null ? '' : left + ' MIN '), color: ink.amber }
      : live ? { text: ' PLAYING ', color: ink.cyan } : view.music ? { text: ' READY ', color: INK === PALETTES.dark ? '#b3a3d6' : undefined } : { text: ' MUSIC OFF ', color: INK === PALETTES.dark ? '#b3a3d6' : undefined }
    const week = stats ? stats.turns + (stats.turns === 1 ? ' turn' : ' turns') + (stats.turns ? ', ' + duration(stats.waited) + ' waited' : '') : 'no history yet'
    const filled = Math.round(view.volume / 10)

    return Box({
      flexDirection: 'column',
      rowGap: 1,
      children: [
        Box({
          flexDirection: 'row',
          columnGap: 2,
          alignItems: 'center',
          children: [
            logo,
            Box({
              flexDirection: 'column',
              children: [
                Box({ flexDirection: 'row', children: [Text({ bold: true, children: ['VIBE'] }), Text({ color: INK.pink, bold: true, children: ['AUDIO'] })] }),
                Text({ dimColor: true, children: ['Focus music while your AI codes'] }),
              ],
            }),
            INK === PALETTES.dark
              ? Text({ color: pill.color, bold: true, backgroundColor: CHIP.bg, children: [pill.text] })
              : Text({ ...(pill.color ? { color: pill.color } : { dimColor: true }), bold: true, children: [pill.text.trim()] }),
          ],
        }),
        ...(anyOutdated() ? [panel(Box, Text, 'UPDATE', INK.amber, [
          ...(versions.cliOutdated ? [Text({ children: ['vibe ' + (versions.cli ? versions.cli + ' is behind ' + versions.latest : 'is out of date')] })] : []),
          ...(versions.modOutdated ? [Text({ children: ['this mod ' + versions.mod + ' is behind'] })] : []),
          row([
            ...(versions.cliOutdated ? [Button({ key: 'update-cli', label: 'Update vibe (v)', hotkey: 'v', onPress: async () => { await updateCli($) } })] : []),
            ...(versions.modOutdated ? [Button({ key: 'update-mod', label: 'Update mod (r)', hotkey: 'r', onPress: async () => { await updateMod($) } })] : []),
          ]),
        ])] : []),
        panel(Box, Text, 'NOW PLAYING', accent, [
          Box({
            flexDirection: 'row',
            columnGap: 2,
            children: [
              Text({ color: accent, bold: true, children: [view.genre.toUpperCase()] }),
              Text({ color: INK.cyan, children: ['█'.repeat(filled) + '░'.repeat(10 - filled)] }),
              Text({ children: [view.volume + '%'] }),
            ],
          }),
          Text({ dimColor: true, children: [summary().replace(view.genre + ' - ' + view.volume + '% - ', '')] }), // genre and volume are on the line above
          ...(why ? [Text({ children: [why] })] : []),
          row([
            muted
              ? Button({ key: 'unmute', label: 'Unmute (m)', hotkey: 'm', onPress: run(['--unmute'], 'Unmuted') })
              : Button({ key: 'mute', label: 'Mute 1h (m)', hotkey: 'm', onPress: run(['--mute'], 'Muted for ' + DEFAULT_MUTE_MINUTES + ' min') }),
            Button({ key: 'mute-short', label: 'Mute 15 min (f)', hotkey: 'f', onPress: run(['--mute', '15'], 'Muted for 15 min') }),
            Button({ key: 'music', label: 'Music ' + (view.music ? 'off' : 'on') + ' (o)', hotkey: 'o', onPress: run(['--music', view.music ? 'off' : 'on', ...scopeArg], 'Music: ' + (view.music ? 'off' : 'on')) }),
            Button({ key: 'stop', label: 'Stop (z)', hotkey: 'z', onPress: async () => { await runLine($, 'stop') } }),
            Button({ key: 'test', label: 'Test (t)', hotkey: 't', onPress: async () => { await runLine($, 'test') } }),
          ]),
        ]),
        panel(Box, Text, 'SOUND', INK.purple, [
          Select({
            key: 'genre',
            label: 'Genre',
            options: GENRES.map((g) => ({ value: g, label: g })),
            value: GENRES.includes(view.genre) ? view.genre : 'lofi',
            onSelect: async (value) => { await runLine($, 'genre ' + value + (scopeHere ? ' here' : '')) },
          }),
          row([
            Button({ key: 'vol-down', label: 'Volume - (d)', hotkey: 'd', onPress: run(['--volume', String(volDown), ...scopeArg], 'Volume: ' + volDown + '%') }),
            Button({ key: 'vol-up', label: 'Volume + (u)', hotkey: 'u', onPress: run(['--volume', String(volUp), ...scopeArg], 'Volume: ' + volUp + '%') }),
            Button({ key: 'preview', label: 'Preview (p)', hotkey: 'p', onPress: async () => { await runLine($, 'preview') } }),
            Button({ key: 'scope', label: 'Saving: ' + (scopeHere ? 'this project' : 'everywhere') + ' (e)', hotkey: 'e', onPress: () => { scopeHere = !scopeHere; $.ui.invalidate('ui.render') } }),
          ]),
        ]),
        panel(Box, Text, 'ALERTS', INK.cyan, [
          row([
            Button({ key: 'speak', label: 'Speech: ' + view.speak + ' (s)', hotkey: 's', onPress: run([speakArg[nextSpeak]], 'Speak: ' + nextSpeak) }),
            Button({ key: 'announce', label: 'Announce: ' + (view.announce ? 'on' : 'off') + ' (a)', hotkey: 'a', onPress: run(['--announcements', view.announce ? 'off' : 'on'], 'Announcements: ' + (view.announce ? 'off' : 'on')) }),
            Button({ key: 'notify', label: 'Banners: ' + (view.notify ? 'on' : 'off') + ' (n)', hotkey: 'n', onPress: run([view.notify ? '--no-notify' : '--notify'], 'Banners: ' + (view.notify ? 'off' : 'on')) }),
            Button({ key: 'calls', label: 'Calls: ' + (view.calls ? 'quiet' : 'off') + ' (l)', hotkey: 'l', onPress: run([view.calls ? '--no-mute-on-calls' : '--mute-on-calls'], 'Quiet on calls: ' + (view.calls ? 'off' : 'on')) }),
          ]),
        ]),
        ...(light ? [panel(Box, Text, 'LIGHT', INK.pink, [
          Text({ wrap: 'truncate-end', children: [Text({ ...(lightLine().color ? { color: lightLine().color } : { dimColor: true }), children: ['\u25cf '] }), lightLine().text, ...(light.running && light.on && !light.error ? [Text({ dimColor: true, children: ['   following your agents'] })] : [])] }),
          ...(light.brightness === null ? [] : [Box({
            flexDirection: 'row',
            columnGap: 2,
            children: [
              Text({ children: ['Brightness'] }),
              Text({ color: INK.cyan, children: ['\u2588'.repeat(Math.round(light.brightness / 10)) + '\u2591'.repeat(10 - Math.round(light.brightness / 10))] }),
              Text({ children: [light.brightness + '%'] }),
            ],
          })]),
          row([
            ...(light.brightness === null ? [] : [
              Button({ key: 'light-down', label: 'Light - (h)', hotkey: 'h', onPress: async () => { await runLine($, 'light ' + Math.max(5, light.brightness - 10)) } }),
              Button({ key: 'light-up', label: 'Light + (j)', hotkey: 'j', onPress: async () => { await runLine($, 'light ' + Math.min(100, light.brightness + 10)) } }),
            ]),
            Button({ key: 'light-power', label: 'Light ' + (light.on ? 'off' : 'on') + ' (i)', hotkey: 'i', onPress: async () => { await runLine($, 'light ' + (light.on ? 'off' : 'on')) } }),
            Button({ key: 'light-test', label: 'Test colours (w)', hotkey: 'w', onPress: async () => { await runLine($, 'light test') } }),
          ]),
        ])] : []),
        panel(Box, Text, 'SHARE', INK.amber, [
          Text({ dimColor: true, children: ['last 7 days: ' + week] }),
          ...(stats && stats.turns ? [Text({ color: INK.amber, children: [sparkline(stats.days)] })] : []),
          row([
            Button({ key: 'card', label: 'Week card (k)', hotkey: 'k', onPress: async () => { await runLine($, 'card') } }),
            ...(cardFile ? [Button({ key: 'card-open', label: 'Open card (c)', hotkey: 'c', onPress: async () => { await openCard($) } })] : []),
          ]),
          ...picture,
        ]),
        row([
          Button({ key: 'strip', label: 'Band ' + (strip ? 'off' : 'on') + ' (b)', hotkey: 'b', onPress: async () => { await setStrip($, !strip) } }),
          Button({ key: 'usage', label: 'Usage ' + (usageOn ? 'off' : 'on') + ' (g)', hotkey: 'g', onPress: async () => { await setUsage($, !usageOn) } }),
          Button({ key: 'doctor', label: 'Doctor (x)', hotkey: 'x', onPress: async () => { await runDoctor($) } }),
        ]),
        Box({
          flexDirection: 'row',
          columnGap: 2,
          children: [
            Text({ dimColor: true, children: [note || 'Esc closes.'] }),
            Link({ href: 'https://kiril6.github.io/vibeaudio', label: 'kiril6.github.io/vibeaudio' }),
          ],
        }),
      ],
    })
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== DOCTOR) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const mark = (l) => (/^\s*\u2714/.test(l) ? { color: 'success' } : /^\s*!/.test(l) ? { color: 'warning' } : /^\s*[\u2718\u00d7]\s/.test(l) ? { color: 'error' } : /^\s+fix:/.test(l) ? { dimColor: true } : {})
    return Box({
      flexDirection: 'column',
      children: [
        ...(checks
          ? checks.flatMap((c, i) => [
              Text({ color: c.level === 'ok' ? 'success' : c.level === 'warn' ? 'warning' : 'error', wrap: 'truncate-end', children: [MARK[c.level] + ' ' + c.label + (c.detail ? '  ' + c.detail : '')] }),
              ...(c.fix
                ? [Box({
                    flexDirection: 'row',
                    columnGap: 2,
                    children: [
                      Text({ dimColor: true, wrap: 'truncate-end', children: ['  fix: ' + c.fix] }),
                      ...(Object.hasOwn(FIXES, c.fix) ? [Button({ key: 'fix-' + i, label: 'Fix', onPress: async () => { await runFix($, c) } })] : []),
                    ],
                  })]
                : []),
            ])
          : doctor.map((l) => Text({ ...mark(l), wrap: 'truncate-end', children: [l] }))),
        Box({
          flexDirection: 'row',
          columnGap: 2,
          children: [
            Button({ key: 'doctor-again', label: 'Run again (r)', hotkey: 'r', onPress: async () => { await runDoctor($) } }),
            Button({ key: 'doctor-test', label: 'Test signal (t)', hotkey: 't', onPress: async () => { await runLine($, 'test') } }),
          ],
        }),
      ],
    })
  })

  // The band above the prompt. Off by default: nothing is drawn unless you are
  // muted (a forgotten mute looks like a broken tool) or you turned the band
  // on. Other mods share this band, so theirs is kept underneath.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const left = minutesLeft()
    if (left === undefined && !strip) return next(e)
    const { Box, Text, Button, Svg } = $.ui.resolve(e)
    const muted = left !== undefined
    const rows = []
    const scopeArg = scopeHere ? ['--here'] : []
    const volDown = Math.max(5, view.volume - 10)
    const volUp = Math.min(100, view.volume + 10)
    const nextGenre = NEXT_GENRES[(NEXT_GENRES.indexOf(view.genre) + 1) % NEXT_GENRES.length]
    if (muted && !strip) {
      rows.push(Text({ color: 'warning', children: ['VibeAudio muted - ' + (left === null ? 'until you unmute' : left + ' min left') + '  (/vibeaudio unmute)'] }))
    }
    if (strip) {
      const live = playing()
      const state = muted ? 'muted ' + (left === null ? 'until you unmute' : left + ' min left') : live ? 'playing' : view.music ? '' : 'music off'
      const line = '\u266a ' + view.genre + ' ' + view.volume + '%' + (state ? ' - ' + state : '')
      const week = stats ? ['7 days', stats.turns + (stats.turns === 1 ? ' turn' : ' turns'), ...(stats.turns ? [duration(stats.waited) + ' waited'] : [])] : ['no history yet']
      const btn = (key, label, argv, okText) => Button({ key, label, onPress: async () => { await change($, argv, okText) } })
      const buttons = [
        muted ? btn('strip-unmute', '🔇', ['--unmute'], 'Unmuted') : btn('strip-mute', '🔊', ['--mute'], 'Muted for ' + DEFAULT_MUTE_MINUTES + ' min'),
        btn('strip-music', '♪ ' + (view.music ? 'on' : 'off'), ['--music', view.music ? 'off' : 'on', ...scopeArg], 'Music: ' + (view.music ? 'off' : 'on')),
        btn('strip-genre', '♫ ' + view.genre, ['--genre', nextGenre, ...scopeArg], 'Genre: ' + nextGenre),
        btn('strip-vol-down', '−', ['--volume', String(volDown), ...scopeArg], 'Volume: ' + volDown + '%'),
        btn('strip-vol-up', '+', ['--volume', String(volUp), ...scopeArg], 'Volume: ' + volUp + '%'),
        Button({ key: 'strip-card', label: '▤ week', onPress: async () => { await runLine($, 'card') } }),
        ...(cardFile ? [Button({ key: 'strip-card-open', label: '↗', onPress: async () => { await openCard($) } })] : []),
        Button({ key: 'strip-pane', label: '⚙', onPress: async () => { await runLine($, 'pane') } }),
      ]
      const use = usageOn ? usageText() : null
      const useText = use ? [Text({ ...(use.hot ? { color: 'warning' } : { dimColor: true }), children: [use.text] })] : []
      const head = Text({ ...(muted ? { color: 'warning' } : live ? { color: INK.genre[view.genre] || INK.pink } : { dimColor: true }), children: [line] })
      const toggle = Button({ key: 'strip-collapse', label: mini ? '▾' : '▴', onPress: async () => { await setMini($, !mini) } })
      const lit = bulbMark()
      // The full band names it; the one-row layouts keep just the mark.
      const lamp = (named) => (lit ? [Text({ ...(lit.color ? { color: lit.color } : { dimColor: true }), children: [lit.mark + (named ? ' ' + lit.text : lit.color === 'warning' ? ' light' : '')] })] : [])
      // Content on the left, the collapse button in the top right corner.
      const corner = (content) => Box({ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', columnGap: 2, children: [content, toggle] })
      if (mini) {
        // By position: mute, then the two volume buttons.
        const keep = [buttons[0], buttons[3], buttons[4]]
        rows.push(corner(Box({ flexDirection: 'row', columnGap: 2, children: [head, ...lamp(false), ...keep] })))
      } else if (e.props.maxRows < 4) {
        rows.push(corner(Box({ flexDirection: 'row', columnGap: 2, children: [head, ...lamp(false), ...useText, ...buttons] })))
      } else {
        const logo = e.surface === 'terminal'
          ? Text({ color: INK.pink, bold: true, children: [logoText(live)] })
          : Svg({ source: logoSvg(live), alt: 'VibeAudio' + (live ? ', music playing' : ''), width: 44, height: 38, isInteractive: live })
        rows.push(corner(Box({
          flexDirection: 'row',
          flexGrow: 1,
          columnGap: 2,
          alignItems: 'center',
          children: [
            logo,
            Box({
              flexDirection: 'column',
              // The Desktop app draws buttons taller than a text line, so its rows need air; a terminal has none to spare.
              rowGap: e.surface === 'terminal' ? 0 : 1,
              children: [
                Box({ flexDirection: 'row', columnGap: 2, flexWrap: 'wrap', children: [
                  Box({ flexDirection: 'row', children: [Text({ bold: true, children: ['VIBE'] }), Text({ color: INK.pink, bold: true, children: ['AUDIO'] })] }),
                  head,
                  ...lamp(true),
                  Box({ flexDirection: 'row', columnGap: 2, children: week.map((w) => Text({ dimColor: true, children: [w] })) }),
                ] }),
                Box({ flexDirection: 'row', columnGap: 2, flexWrap: 'wrap', children: buttons }),
                // Usage sits with the why line: on the first line it wrapped onto the buttons.
                ...(why || use ? [Box({ flexDirection: 'row', columnGap: 3, flexWrap: 'wrap', children: [...(why ? [Text({ dimColor: true, children: [why] })] : []), ...useText] })] : []),
              ],
            }),
          ],
        })))
      }
    }
    return Box({ flexDirection: 'column', children: [...rows, await next(e)] })
  })
}
