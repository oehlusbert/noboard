import { constants, lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const weights = fileURLToPath(new URL('./private/air-train/weights/', import.meta.url))
const read = path => readFile(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW })

// Only the watcher's numbered exports qualify. Never use a request value as a path.
async function newest(dir, camera) {
  if (!camera) return
  const files = (await readdir(dir)).filter(file => /^air-\d{8}-\d{6}-\d{6}\.bin$/.test(file))
  const candidates = await Promise.all(files.map(async file => {
    const stat = await lstat(join(dir, file)).catch(() => null)
    if (stat?.isFile()) return { file, version: stat.mtimeMs, time: stat.mtime }
  }))
  for (const info of candidates.filter(Boolean).sort((a, b) => b.version - a.version)) {
    try {
      const data = await read(join(dir, info.file))
      const end = 4 + data.readUInt32LE(0)
      if (end > data.length || end % 4) continue
      const header = JSON.parse(data.toString('utf8', 4, end))
      if (header.format === 'noboard-ctc1' && header.air === true && header.camera === camera)
        return { data, info, header }
    } catch { /* The watcher may still be writing this export. */ }
  }
}

export async function airWeights(res, camera, infoOnly, dir = weights) {
  res.setHeader('cache-control', 'no-store')
  const match = await newest(dir, camera).catch(() => null)
  if (!match) return res.writeHead(404, { 'content-type': 'application/json' }).end('{"none":true}')
  const { data, info, header } = match
  if (!infoOnly) return res.writeHead(200, {
    'content-type': 'application/octet-stream', 'x-air-version': String(info.version)
  }).end(data)

  // Evaluation finishes after the binary is published. Read the report again on every poll.
  const path = join(dir, info.file.replace(/\.bin$/, '.json'))
  const report = await read(path).then(JSON.parse).catch(() => null)
  const { train, sentences, score } = report ?? {}
  const trained = Array.isArray(train) ? train.length : [train, sentences, header.train].find(Number.isInteger) ?? null
  const heldTotal = Number.isInteger(score?.n) ? score.n : 0
  const pct = Number.isFinite(score?.pct) ? score.pct : null
  const heldRight = Math.round((pct ?? 0) * heldTotal / 100)
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    ...info, trained, heldRight, heldTotal, pct
  }))
}
