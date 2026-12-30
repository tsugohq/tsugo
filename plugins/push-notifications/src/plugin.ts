import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { WORKER } from '@tsugo/plugins/push-notifications/worker'

const KEY = join(import.meta.dir, 'key.ts')

type Options = {
  /** From the command "push-notifications keys". It is not a secret: each browser receives it. */
  publicKey: string
}

/** Push notifications. The app must be a PWA, with public/icon.png. */
export function pushNotifications({ publicKey }: Options): Plugin {
  const bytes = Buffer.from(publicKey ?? '', 'base64url')

  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('pushNotifications() needs a correct "publicKey". Make the keys with: push-notifications keys')

  return {
    name: 'push-notifications',
    worker: WORKER,

    bundler: [
      {
        name: 'tsugo-push-notifications',

        setup(builder) {
          builder.onLoad({ filter: /[\\/]key\.ts$/ }, ({ path }) => (path === KEY ? { loader: 'ts', contents: `export const publicKey = ${JSON.stringify(publicKey)}\n` } : undefined))
        },
      },
    ],
  }
}
