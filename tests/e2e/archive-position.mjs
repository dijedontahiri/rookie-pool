/** Install a known late-frame position in an isolated browser profile through the replay schema. */
export async function installArchivedPosition(page, replay) {
  await page.evaluate(
    (data) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('rookie-replays-v1', 2)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result,
            tx = db.transaction(['replays', 'catalog'], 'readwrite')
          tx.onerror = () => { db.close(); reject(tx.error) }
          data.trace.frames = data.trace.frames.map((f) => ({
            ...f,
            data: Float64Array.from(f.data),
          }))
          const summary = {
            id: data.id,
            name: data.name,
            sport: data.sport,
            createdAt: data.createdAt,
            duration: data.trace.duration,
            mode: 'hotseat',
            bytes: data.trace.frames.reduce((n, f) => n + f.data.byteLength, 0) + 8192,
          }
          tx.objectStore('replays').put({ schema: 1, summary, run: data })
          tx.objectStore('catalog').put(summary)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
        }
      }),
    replay,
  )
}
