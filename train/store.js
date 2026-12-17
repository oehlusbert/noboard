// Practice rounds live in this browser (IndexedDB). Finger positions and key presses, never video.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('noboard', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('rounds', { autoIncrement: true })
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)
})
async function run(mode, fn) {
  const db = await open()
  try {
    return await new Promise((ok, no) => { const t = db.transaction('rounds', mode), q = fn(t.objectStore('rounds')); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error) })
  } finally { db.close() }
}
export const addRounds = rounds => run('readwrite', s => { for (const r of rounds) s.add(r) })
export const allRounds = () => run('readonly', s => s.getAll())
// Every camera sees the hands differently, so each learns from its own rounds.
export const fits = (r, camera, size) => r.size.join() === size.join() && (r.camera ?? '') === camera
export const forget = () => run('readwrite', s => s.clear())
