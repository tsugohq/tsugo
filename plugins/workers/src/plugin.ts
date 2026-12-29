import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

/** Each file in app/workers gets one name. config/workers.ts receives the messages, with the library that the app likes. */
export function workers(): Plugin {
  return {
    name: 'workers',
    tasks: { folder: 'workers', file: join(import.meta.dir, 'tasks.ts'), config: 'config/workers.ts' },
  }
}
