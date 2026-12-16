import { createApp } from './http.js'
import { installation, startDesktop } from './installation.js'
import { phoneAddresses } from './network.js'
import { istanbulDate } from '../shared/model.js'

const options = installation(process.argv)
const links: string[] = []
const { desktop, db, port } = await startDesktop(options, links)
const servers = [desktop]
const label = options.socialDemo ? ' · Демо в памяти' : options.preview ? ' · Тест с друзьями' : ''
console.log('Discipline' + label + ' · http://127.0.0.1:' + port)
if (process.env.PHONE !== '0') {
  for (const { name, address } of phoneAddresses()) {
    const app = createApp(db, { phone: { address } }, istanbulDate, options.root)
    app.on('error', () => console.warn('Не удалось открыть интерфейс ' + name))
    app.listen(port, address, () => {
      links.push('http://' + address + ':' + port + '/')
      console.log('Для подключения телефона откройте QR-код на компьютере')
    })
    servers.push(app)
  }
}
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
