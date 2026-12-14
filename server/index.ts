import { connect, initialize } from './db.js'
import { createApp } from './http.js'
import { phoneAddresses } from './network.js'
import { istanbulDate } from '../shared/model.js'

const db = await connect(process.env.DATA_DIR || '.data/postgres', process.env.DATABASE_URL)
await initialize(db, istanbulDate())
const links: string[] = []
const desktop = createApp(db, { links })
const servers = [desktop]
desktop.listen(Number(process.env.PORT ?? 4317), '127.0.0.1', () => {
  const bound = desktop.address()
  if (!bound || typeof bound === 'string') return
  const port = bound.port
  console.log('Дисциплина · http://127.0.0.1:' + port)
  if (process.env.PHONE === '0') return
  for (const { name, address } of phoneAddresses()) {
    const app = createApp(db, { phone: { address } })
    app.on('error', () => console.warn('Не удалось открыть интерфейс ' + name))
    app.listen(port, address, () => {
      links.push('http://' + address + ':' + port + '/')
      console.log('Для подключения телефона откройте QR-код на компьютере')
    })
    servers.push(app)
  }
})
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  console.log('Завершаем работу сервера…')
  await Promise.all(servers.map((app) => app.stop()))
  await db.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
