const ink = '#121a30', yellow = '#ffdf58', muted = '#505d76'
const turn = 2 * Math.PI
const pose = 'Make a fist, point with your right index finger. Touch your middle finger with your thumb to click.'

export function createPad({ onClose, onAgain }) {
  const pad = document.createElement('dialog')
  pad.className = 'pad'
  pad.setAttribute('aria-label', 'Nomouse practice')
  pad.innerHTML = `
    <header>
      <h1><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="10" fill="var(--signal)"/>
        <path d="M8 6L26 16L18 18L14 26Z" fill="currentColor"/>
      </svg>Nomouse</h1>
      <div role="status"><span></span><i aria-hidden="true"></i></div>
      <button>Close <kbd>Esc</kbd></button>
    </header>
    <div class="pad-field"></div>
    <canvas role="img" aria-label="Practice target, hand cursor and camera with fingertips"></canvas>
    <footer><div class="pad-camera"></div><div><strong></strong><div class="pad-guide"><p></p><p aria-hidden="true">${pose}</p></div></div></footer>
    <dialog aria-label="Practice results">
      <h2></h2><p></p><p></p>
      <button autofocus>Again</button> <button>Close</button>
    </dialog>`
  document.body.append(pad)
  const find = s => pad.querySelector(s)
  const canvas = find('canvas'), c = canvas.getContext('2d')
  const field = find('.pad-field'), camera = find('.pad-camera')
  const card = find('dialog'), [exit, again, done] = pad.querySelectorAll('button')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let w = 0, h = 0, preview, scale, lastMode, number, total

  // The canvas spans the field and the camera slot. Only the field accepts targets.
  function resize() {
    if (!pad.open) return
    const box = canvas.getBoundingClientRect(), cam = camera.getBoundingClientRect()
    w = field.clientWidth
    h = field.clientHeight
    preview = { x: cam.left - box.left, y: cam.top - box.top, w: cam.width, h: cam.height }
    scale = Math.max(1, Math.min(w, h * 2) / 1400)
    const d = devicePixelRatio
    const width = Math.round(box.width * d), height = Math.round(box.height * d)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    c.setTransform(d, 0, 0, d, 0, 0)
    c.lineCap = 'round'
  }
  const observer = new ResizeObserver(resize)
  function open() {
    if (pad.open) return
    lastMode = number = total = null
    pad.showModal()
    resize()
    c.clearRect(0, 0, canvas.width, canvas.height)
    observer.observe(field)
    observer.observe(camera)
    window.addEventListener('resize', resize)
  }
  function close() {
    observer.disconnect()
    window.removeEventListener('resize', resize)
    card.close()
    pad.close()
  }
  exit.onclick = done.onclick = pad.oncancel = card.oncancel = e => {
    e.preventDefault()
    close()
    onClose?.()
  }
  again.onclick = () => {
    card.close()
    onAgain?.()
  }

  function circle(x, y, r, fill, stroke, width = 2, fraction = 1) {
    c.beginPath()
    if (fraction === 1) c.arc(x, y, r, 0, turn)
    else c.arc(x, y, r, -turn / 4, turn * (fraction - .25))
    if (fill) { c.fillStyle = fill; c.fill() }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke() }
  }

  function pointer({ x, y }, mode, pinch) {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    const idle = mode === 'away' || mode === 'rest'
    const down = mode === 'press'
    const r = down ? 14 : 19
    circle(0, 0, r, null, 'white', 9)
    if (idle) c.setLineDash([6, 6])
    circle(0, 0, r, null, idle ? muted : ink, 5)
    c.setLineDash([])
    if (!idle && (down || pinch)) circle(0, 0, r, null, yellow, 3, down ? 1 : pinch)
    circle(0, 0, down ? 9 : 5, idle ? 'white' : ink, idle ? muted : 'white')
    c.restore()
  }

  function feedback(event, t, miss) {
    if (!event || t < event.t || t - event.t >= 420) return
    const p = reduced.matches ? 0 : (t - event.t) / 420
    c.save()
    c.translate(event.x, event.y)
    c.scale(scale, scale)
    c.globalAlpha = 1 - p * p
    if (!miss) circle(0, 0, 28 + p * 26, null, ink, 3)
    c.translate(0, event.y < 60 * scale ? 40 : -40)
    circle(0, 0, 14, miss ? '#af2437' : ink)
    c.beginPath()
    if (miss) {
      c.moveTo(-5, -5); c.lineTo(5, 5)
      c.moveTo(-5, 5); c.lineTo(5, -5)
    } else {
      c.moveTo(-6, 0); c.lineTo(-2, 4); c.lineTo(6, -5)
    }
    c.strokeStyle = miss ? 'white' : yellow
    c.lineWidth = 3
    c.stroke()
    c.restore()
  }

  function draw({ t, source, tips, cursor, mode, pinch, target, hit, slip, n, of, result }) {
    if (!pad.open || card.open) return
    if (number !== n || total !== of) {
      number = n
      total = of
      find('span').textContent = 'Target ' + n + ' of ' + of
      find('i').style.setProperty('--step', 100 / of + '%')
      find('i').style.setProperty('--progress', 100 * n / of + '%')
    }
    if (lastMode !== mode) {
      lastMode = mode
      find('strong').textContent = { away: 'Show your right hand', rest: 'Hand in view', point: 'Pointing', press: 'Pressed' }[mode]
      find('footer p').textContent = mode === 'point' ? 'Pinch your thumb and middle finger to click the yellow target.'
        : mode === 'press' ? 'Separate your fingers to release.' : pose
    }
    c.clearRect(0, 0, w, preview.y + preview.h + 1)
    if (source) {
      const { x, y, w, h } = preview
      c.save()
      c.beginPath()
      c.roundRect(x, y, w, h, 12)
      c.clip()
      c.drawImage(source, x, y, w, h)
      for (const tip of tips) circle(x + tip.x * w / source.width, y + tip.y * h / source.height, 5 * scale, yellow, ink)
      c.restore()
    }
    if (target) {
      const { x, y, r } = target
      circle(x, y, r + 10 * scale, null, '#121a3044')
      circle(x, y, r, yellow, ink, 3)
      circle(x, y, 3, ink)
    }
    pointer(cursor, mode, pinch)
    feedback(hit, t, false)
    feedback(slip, t, true)
    if (result) {
      const { hits, of, medianMs, slips } = result
      find('h2').textContent = 'You hit ' + hits + ' out of ' + of
      const [time, misses] = card.querySelectorAll('p')
      time.textContent = hits && Number.isFinite(medianMs) ? 'A typical target took ' + (medianMs / 1000).toFixed(2) + ' seconds' : 'No time recorded'
      misses.textContent = slips + (slips === 1 ? ' click' : ' clicks') + ' beside a target'
      card.showModal()
    }
  }

  return { open, close, size: () => ({ w, h }), draw }
}
