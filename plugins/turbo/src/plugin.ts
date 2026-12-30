import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { FOLDER } from '@tsugo/plugins/turbo/channel_address'
import { CONFIG } from '@tsugo/plugins/turbo/messenger'
import { PROGRESS_BAR } from '@tsugo/plugins/turbo/progress_bar'

/** Links and forms change the page without a reload, with Turbo 8. The tags of Turbo work as in its handbook. */
export function turbo(): Plugin {
  return {
    name: 'turbo',
    styles: [PROGRESS_BAR],
    server: { folder: FOLDER, file: join(import.meta.dir, 'server.ts'), config: CONFIG },
    jsxType: 'text/vnd.turbo-stream.html',

    // Turbo does a normal load when this tag changes, and that is after each deploy.
    client: { file: join(import.meta.dir, 'client/main.ts'), attributes: { 'data-turbo-track': 'reload' } },
  }
}
