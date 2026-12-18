import { forCamera } from '../neural/index.js'

const neuralUrls = new Map([
  ['HD Pro Webcam C920 (046d:0892)', './neural/c920.bin']
])

const percent = value => Math.round(value <= 1 ? value * 100 : value) + ' %'
function describe({ trainedAt, tonightSentences, heldOutWordsRight, currentReaderWordsRight }) {
  const time = new Date(trainedAt).toTimeString().slice(0, 5)
  const current = currentReaderWordsRight == null ? '' : `, current reader ${percent(currentReaderWordsRight)}`
  return `Local reader trained on ${tonightSentences} of tonight's desk sentences, ${percent(heldOutWordsRight)} of unseen words right, updated ${time}${current}`
}

export function watchLocalReader(camera, size, signal, setReader) {
  const url = neuralUrls.get(camera)
  if (!url) return
  const label = document.getElementById('local').closest('label')
  const line = document.getElementById('localInfo')
  let reader, version, loading = false

  async function poll() {
    if (loading || signal.aborted) return
    loading = true
    try {
      const info = await fetch('./neural/c920.json', { cache: 'no-store', signal })
        .then(response => response.ok ? response.json() : null).catch(() => null)
      if (signal.aborted) return
      const next = info?.trainedAt
      if (next == null) line.hidden = true
      // The bundled weights work before the trainer has written its first report.
      if (!reader || next != null && next !== version) {
        const candidate = await forCamera(next == null ? url : url + '?v=' + encodeURIComponent(next), camera, size)
        if (signal.aborted) return
        // No weights for this camera (as in the public repository): stop asking.
        if (!candidate) { if (!reader && next == null) clearInterval(timer); return }
        reader = candidate
        version = next
        setReader(reader)
        label.hidden = false
      }
      if (next != null) {
        line.textContent = describe(info)
        line.hidden = false
      }
    } finally { loading = false }
  }

  poll()
  const timer = setInterval(poll, 5000)
  signal.addEventListener('abort', () => {
    clearInterval(timer)
    setReader(null)
    label.hidden = line.hidden = true
  }, { once: true })
}
