import { addRound, airRound, summary } from '../train/store.js'

export function readTake(reader, frames) {
  const start = performance.now()
  const { text, words } = reader.read(frames, '')
  return { text, words, ms: Math.round(performance.now() - start) }
}

const local = fetch('can').then(r => r.ok, () => false)
const missing = 'No air reader yet. Record air lessons and press Save data first.'
const help = 'Press Space to start a sentence. Press Space again to read it. Escape stops.'
const $ = id => document.getElementById(id)

function describe({ trained, pct, heldTotal, time }) {
  const count = trained == null ? 'Reader ready' : `Reader trained on ${trained} of your air sentences`
  const score = heldTotal && pct != null ? `, ${Math.round(pct)} % of unseen words right` : ''
  return `${count}${score}, updated ${new Date(time).toTimeString().slice(0, 5)}`
}

// Poll while this air camera is running, including during lessons. A stopped
// camera's outstanding requests must never replace the next camera's reader.
function watch(camera, update) {
  let stopped = false, loading = false, version, reader
  const query = 'camera=' + encodeURIComponent(camera)
  async function poll() {
    if (loading) return
    loading = true
    try {
      // Only the local server has air weights. Never send the camera name anywhere else.
      if (!await local) { clearInterval(timer); return update(null, missing) }
      if (stopped) return
      const response = await fetch('/air-weights/info?' + query, { cache: 'no-store' })
      if (stopped) return
      if (response.status === 404) {
        reader = version = undefined
        return update(null, missing)
      }
      if (!response.ok) throw Error()
      const info = await response.json()
      if (info.version !== version) {
        const { createNeuralReader } = await import('../neural/index.js')
        const weightsUrl = `/air-weights?${query}&v=${info.version}`
        reader = await createNeuralReader({ weightsUrl })
        version = info.version
      }
      if (!stopped) update(reader, describe(info))
    } catch {
      if (!stopped && !reader) update(null, 'Could not load the air reader. Trying again shortly.')
    } finally { loading = false }
  }
  poll()
  const timer = setInterval(poll, 5000)
  return () => { stopped = true; clearInterval(timer) }
}

// Use the desk review panel's yellow underline. Clicking a word selects it for replacement.
function review({ text, words, ms }, display) {
  const panel = document.createElement('div')
  panel.className = 'doubt'
  panel.innerHTML = `<div class="doubt-line"></div>
    <div class="doubt-tools"><input aria-label="Correct the sentence" autocomplete="off" style="flex:1;min-width:0">
    <small>Read in ${ms} ms</small></div>`
  const line = panel.querySelector('.doubt-line'), input = panel.querySelector('input')
  let offset = 0
  for (const word of words) {
    if (offset) line.append(' ')
    if (word.confidence < 0.5) {
      const button = document.createElement('button'), start = offset
      button.textContent = word.text
      button.title = 'Check ' + word.text
      button.onclick = () => { input.focus(); input.setSelectionRange(start, start + word.text.length) }
      line.append(button)
    } else line.append(word.text)
    offset += word.text.length + 1
  }
  input.value = text
  input.oninput = () => { line.textContent = input.value; display(input.value) }
  $('doubt').append(panel)
  display(text)
  input.focus()
  input.select()
  return { input, panel }
}

export function createAirType({ say, stopMode, countAir, settings }) {
  const button = $('airtype'), info = $('airReader')
  let unwatch, reader, active = false, take, pending, hint, shown = ''
  const display = text => { shown = $('caption').textContent = text }

  function camera(name) {
    unwatch?.()
    reader = null
    hint = 'Looking for your air reader...'
    button.disabled = info.hidden = !name
    info.textContent = ''
    if (name) unwatch = watch(name, (next, message) => {
      reader = next
      info.textContent = next ? message : ''
      const nextHint = next ? help : message
      if (active && !take && !pending && hint !== nextHint) say(nextHint)
      hint = nextHint
    })
  }

  function reset(text = '') {
    take = null
    pending?.panel.remove()
    pending = null
    display(text)
    if (active) say(hint)
  }

  function toggle(on) {
    active = on
    button.setAttribute('aria-pressed', on)
    button.textContent = on ? 'Stop' : 'Type in the air'
    reset()
    if (!on) say('Air typing stopped.')
  }

  async function finish(current, t1) {
    current.t1 = t1
    say('Reading...')
    await new Promise(resolve => setTimeout(resolve, 300))
    if (take !== current) return
    take = null
    const { frames, t0 } = current
    current.frames = frames.filter(f => t0 <= f.t && f.t <= t1)
    if (!current.frames.some(f => f.hands.length)) return say('No hands seen. Press Space to try again.')
    try {
      const result = readTake(current.reader, current.frames)
      pending = { current, ...review(result, display) }
      say('Press Enter to save, type to correct, or press Escape to discard.')
    } catch { say('Could not read that sentence. Press Space to try again.') }
  }

  async function save(item) {
    const text = item.input.value.trim()
    if (!text) return say('Type the sentence before saving or press Escape to discard.')
    item.input.readOnly = true
    try {
      const round = airRound({ ...item.current, text })
      await addRound(round)
      if (round.camera === settings().camera) countAir([summary(round)])
      if (pending === item) reset(text)
    } catch {
      item.input.readOnly = false
      if (pending === item) say('Could not save this take. Press Enter to retry or Escape to discard.')
    }
  }

  function key(e) {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !document.hasFocus()) return
    if (e.target !== pending?.input && (e.target.matches?.('input, textarea, select') || e.target.isContentEditable)) return
    if (e.key !== 'Escape' && e.key !== (pending ? 'Enter' : ' ')) return
    e.preventDefault()
    if (e.repeat || pending?.input.readOnly) return
    if (e.key === 'Escape') return pending ? reset() : stopMode()
    if (pending) return save(pending)
    if (take) {
      if (take.t1 == null) return finish(take, e.timeStamp)
      return
    }
    if (!reader) return say(hint)
    display('')
    take = { ...settings(), reader, t0: e.timeStamp, frames: [] }
    say('Recording. Press Space to read the sentence.')
  }

  return {
    camera, toggle, key,
    frame(t, hands) { take?.frames.push({ t, hands }) },
    get text() { return shown }
  }
}
