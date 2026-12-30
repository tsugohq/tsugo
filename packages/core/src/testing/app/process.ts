import { type Served, serve } from '@tsugo/core/testing/app/serve'

/** What this process tells the one that started it. */
export type Message = Pick<Served, 'address' | 'site' | 'key'> | { error: string }

/** The app has its own process, as in production, so a test cannot change its modules. */
if (import.meta.main) {
  const tell = (message: Message) => process.send!(message)

  try {
    const { address, site, key, close } = await serve(process.cwd(), process.env)

    const stop = async () => {
      await close()

      process.exit(0)
    }

    process.once('SIGTERM', stop)

    // The tests ended without a message, for example after a "kill".
    process.once('disconnect', stop)

    tell({ address, site, key })
  } catch (error) {
    tell({ error: error instanceof Error ? error.message : String(error) })

    process.exit(1)
  }
}
