// Serves the page on this computer and, if the Codex CLI is signed in, lets GPT-6.3 Astra read the taps.
// Usage: node server.mjs        then open http://localhost:4188
import { createServer } from 'node:http'
import { readFile, mkdtemp, rm, access } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, normalize, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { question } from './read/prompt.js'
import { airWeights } from './air-weights.mjs'

const ROOT = fileURLToPath(new URL('.', import.meta.url)), PORT = +(process.env.PORT ?? 4188), MODEL = process.env.NOBOARD_MODEL ?? 'gpt-6.3-astra'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4' }
const OPEN = ['index.html', 'app.js', 'track', 'decoder', 'neural', 'ui', 'train', 'read', 'vendor']   // nothing else is served
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`]                    // a foreign name that points here is refused
const ORIGINS = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]

// Codex is an agent. Here it only has to read: without tools it cannot open a file or a page, whatever the text says.
const TOOLS_OFF = ['--ignore-user-config', '--ignore-rules', '-c', 'web_search="disabled"',
  ...['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'in_app_browser', 'image_generation', 'view_image', 'multi_agent', 'hooks'].flatMap(f => ['--disable', f])]
async function ask(prompt) {
  const dir = await mkdtemp(join(tmpdir(), 'noboard-'))   // an empty folder: the model has nothing to look at
  try {
    const out = join(dir, 'answer.txt')
    await new Promise((ok, no) => {
      const p = spawn('codex', ['exec', '--skip-git-repo-check', '--ephemeral', '-C', dir, '-s', 'read-only', ...TOOLS_OFF, '-m', MODEL, '-c', 'model_reasoning_effort="low"', '-o', out, '-'], { stdio: ['pipe', 'ignore', 'pipe'] })
      let err = ''; const timer = setTimeout(() => p.kill(), 45000)
      p.stderr.on('data', d => { err = (err + d).slice(-400) })
      p.on('error', e => { clearTimeout(timer); no(e) })
      p.on('close', c => { clearTimeout(timer); c === 0 ? ok() : no(Error(err || `codex ended with ${c}`)) })
      p.stdin.on('error', () => {}); p.stdin.end(prompt)
    })
    return (await readFile(out, 'utf8')).trim().split('\n').at(-1).trim()
  } finally { await rm(dir, { recursive: true, force: true }) }
}

// Types into the app in front through the small helper in mac/ (build: swiftc -O mac/type.swift -o mac/noboard-type).
function helper(args, input = '') {
  return new Promise(ok => {
    let said = ''
    const p = spawn(new URL('./mac/noboard-type', import.meta.url).pathname, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    p.stdout.on('data', d => { said += d })
    p.on('error', () => ok({ code: 127 })); p.on('close', code => ok({ code, said })); p.stdin.on('error', () => {}); p.stdin.end(input)
  })
}
async function type(req, res) {
  if (!ORIGINS.includes(req.headers.origin) || !/^application\/json/.test(req.headers['content-type'] ?? '')) return res.writeHead(403).end()
  let body = ''
  for await (const c of req) { body += c; if (body.length > 4000) return res.writeHead(413).end() }
  let d; try { d = JSON.parse(body) } catch { return res.writeHead(400).end() }
  if (typeof d.text !== 'string' || d.text && !(Number.isInteger(d.pid) && d.pid > 0)) return res.writeHead(400).end()
  const { code, said } = d.text ? await helper(['--pid', String(d.pid)], d.text) : await helper(['--front'])   // no text: only ask which app is in front
  const [, pid, name] = said?.match(/^(\d+) (.*)/) ?? []
  const reply = code === 0 ? { ok: true, pid: +pid, name } : code === 4 ? { ok: false, why: 'That app is not open any more. Click into the app where the text should go.' } : { ok: false, why: code === 127 ? 'The typing helper is not built. Run: swiftc -O mac/type.swift -o mac/noboard-type'
    : 'macOS has not allowed it yet. Open System Settings > Privacy & Security > Accessibility and switch on the app you started Noboard from (Terminal, for example).' }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
}

// Holds the lens of a Logitech C920 still (mac/focus.c): its autofocus follows the hands and blurs them.
async function focus(req, res) {
  if (!ORIGINS.includes(req.headers.origin) || !/^application\/json/.test(req.headers['content-type'] ?? '')) return res.writeHead(403).end()
  let body = ''
  for await (const c of req) { body += c; if (body.length > 100) return res.writeHead(413).end() }
  let d; try { d = JSON.parse(body) } catch { return res.writeHead(400).end() }
  if (d.at !== 'auto' && !(Number.isInteger(d.at) && d.at >= 0 && d.at <= 255)) return res.writeHead(400).end()
  const code = await new Promise(ok => spawn(new URL('./mac/noboard-focus', import.meta.url).pathname, [String(d.at)], { stdio: 'ignore' }).on('error', () => ok(127)).on('close', ok))
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: code === 0 }))
}

const number = v => typeof v === 'number' && Number.isFinite(v)
async function read(req, res) {
  // Only our own page may spend the user's plan: other sites in the same browser are turned away.
  if (!ORIGINS.includes(req.headers.origin) || !/^application\/json/.test(req.headers['content-type'] ?? '')) return res.writeHead(403).end()
  let body = ''
  for await (const c of req) { body += c; if (body.length > 200000) return res.writeHead(413).end() }
  let d; try { d = JSON.parse(body) } catch { return res.writeHead(400).end() }
  if (!Array.isArray(d.taps) || d.taps.length > 400 || !d.taps.every(t => [t?.t, t?.x, t?.y, t?.finger, t?.conf].every(number))) return res.writeHead(400).end()
  try {
    const text = await ask(question(d.taps, typeof d.before === 'string' ? d.before : '', typeof d.vocabulary === 'string' ? d.vocabulary : '', d.swapped === true))
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: text === '-' ? '' : text, model: MODEL }))
  } catch (e) { console.error('reading failed:', e.message); res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'The model could not be reached. Is the Codex CLI signed in?' })) }
}

const deskPath = join(ROOT, 'mac/noboard-desk')
let viewer
function desk(req, res) {
  viewer?.kill()
  const p = viewer = spawn(deskPath, [], { stdio: ['ignore', 'pipe', 'inherit'] })
  res.setHeader('content-type', 'multipart/x-mixed-replace; boundary=frame')
  res.setHeader('cache-control', 'no-store')
  res.on('close', () => p.kill())
  p.on('error', e => console.error(e.message))
  p.on('close', () => {
    if (viewer === p) viewer = undefined
    if (!res.headersSent) res.statusCode = 503
    res.end()
  })
  p.stdout.pipe(res, { end: false })
}

// What works on this computer.
const can = Promise.all([
  new Promise(ok => spawn('codex', ['login', 'status'], { stdio: 'ignore' }).on('error', () => ok(false)).on('close', c => ok(c === 0))),
  access(new URL('./mac/noboard-type', import.meta.url)).then(() => process.platform === 'darwin', () => false),
  access(new URL('./mac/noboard-focus', import.meta.url)).then(() => process.platform === 'darwin', () => false),
  access(deskPath).then(() => process.platform === 'darwin', () => false),
]).then(([read, type, focus, desk]) => ({ read, type, focus, desk }))

createServer(async (req, res) => {
  if (!HOSTS.includes(req.headers.host)) return res.writeHead(403).end()
  let url, path; try { url = new URL(req.url, 'http://x'); path = decodeURIComponent(url.pathname) } catch { return res.writeHead(400).end() }
  if (req.method === 'GET' && path === '/can') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await can))
  if (req.method === 'GET' && ['/desk', '/air-weights', '/air-weights/info'].includes(path)) {
    const { origin, 'sec-fetch-site': site } = req.headers
    if (origin !== undefined && !ORIGINS.includes(origin) || site !== undefined && site !== 'same-origin') return res.writeHead(403).end()
    if (path === '/desk') return desk(req, res)
    return airWeights(res, url.searchParams.get('camera'), path === '/air-weights/info')
  }
  if (req.method === 'POST' && path === '/read') return read(req, res)
  if (req.method === 'POST' && path === '/type') return type(req, res)
  if (req.method === 'POST' && path === '/focus') return focus(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  const file = normalize(path === '/' ? 'index.html' : path.endsWith('/') ? path.slice(1) + 'index.html' : path.slice(1))
  if (!OPEN.includes(file.split(sep)[0]) && !/^neural\/(index|net|features|decode|segment)\.js$/.test(file)) return res.writeHead(404).end()
  try { const data = await readFile(join(ROOT, file)); res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'content-security-policy': "frame-ancestors 'none'", 'x-content-type-options': 'nosniff' }).end(data) }
  catch { res.writeHead(404).end() }
}).listen(PORT, '127.0.0.1', () => console.log(`Noboard: http://localhost:${PORT}`))
