import { once } from 'node:events'
import { connect, initialize, type Database } from './db.js'
import { createApp } from './http.js'
import { createSocialDemo } from './social-demo.js'
import { istanbulDate } from '../shared/model.js'

// Keep the trial separate even when the shell is configured for the owner's PostgreSQL.
export function installation(args: string[], env: NodeJS.ProcessEnv = process.env) {
  const preview = args.includes('--preview')
  const socialDemo = args.includes('--social-demo')
  if (preview)
    return {
      preview,
      socialDemo,
      port: socialDemo ? 4320 : 4319,
      root: socialDemo ? '.data/preview/social-web' : '.data/preview/web',
      dataDir: socialDemo ? 'memory://' : '.data/preview-postgres',
      databaseUrl: undefined,
    }
  return {
    preview,
    socialDemo,
    port: socialDemo ? 4318 : Number(env.PORT ?? 4317),
    root: socialDemo ? '.data/social-web' : 'dist/web',
    dataDir: socialDemo ? 'memory://' : env.DATA_DIR || '.data/postgres',
    databaseUrl: socialDemo ? undefined : env.DATABASE_URL,
  }
}

type Installation = ReturnType<typeof installation>

async function openDatabase(options: Installation) {
  const day = istanbulDate()
  if (options.socialDemo) return createSocialDemo(day)
  const db = await connect(options.dataDir, options.databaseUrl)
  try {
    await initialize(db, day)
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}

// Reserve the desktop port before opening the data directory. A second launch
// on the same port must fail without opening a running instance's PGlite files.
export async function startDesktop(options: Installation, links: string[]) {
  const desktop = createApp(
    {
      transaction: (fn) => ready.then((db) => db.transaction(fn)),
      close: async () => (await ready).close(),
    },
    { links },
    istanbulDate,
    options.root,
  )
  const ready: Promise<Database> = once(desktop, 'listening').then(() => openDatabase(options))
  desktop.listen(options.port, '127.0.0.1')
  try {
    const db = await ready
    const address = desktop.address()
    if (!address || typeof address === 'string') throw Error('Нет локального адреса')
    return { desktop, db, port: address.port }
  } catch (error) {
    if (desktop.listening) await desktop.stop()
    throw error
  }
}
