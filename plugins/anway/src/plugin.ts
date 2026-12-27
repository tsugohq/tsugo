import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

/** Each file in app/workers gets one event of Anway. config/anway.ts has the workers and their queues. */
export function anway(): Plugin {
  return {
    name: 'anway',
    tasks: { folder: 'workers', file: join(import.meta.dir, 'tasks.ts'), config: 'config/anway.ts', exports: ['options'] },
  }
}
