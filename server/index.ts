import { randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { connect, initialize } from './db.js'
import { createApp } from './http.js'
import { istanbulDate } from '../shared/model.js'

const port = Number(process.env.PORT ?? 4317)
const db = await connect(process.env.DATA_DIR || '.data/postgres', process.env.DATABASE_URL)
await initialize(db, istanbulDate())
const links: string[] = []
const desktop = createApp(db, { links })
const servers = [desktop]
desktop.listen(port, '127.0.0.1', () => {
  console.log('Дисциплина · http://127.0.0.1:' + port)
  if (process.env.PHONE === '0') return
  const key = randomBytes(24).toString('base64url')
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (!/^(en|wl|eth|wi-fi)/i.test(name)) continue
    for (const { address, family, internal } of addresses || []) {
      if (family !== 'IPv4' || internal || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
        continue
      const app = createApp(db, { phone: { address, key } })
      app.on('error', () => console.warn('Не удалось открыть интерфейс ' + name))
      app.listen(port, address, () => {
        links.push('http://' + address + ':' + port + '/#' + key)
        console.log('Для подключения телефона откройте QR-код на компьютере')
      })
      servers.push(app)
    }
  }
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await Promise.all(servers.map((app) => new Promise((resolve) => app.close(resolve))))
    await db.close()
  })
}
