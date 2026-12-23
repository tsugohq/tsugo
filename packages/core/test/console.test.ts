import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { makeApp, page, removeApps } from '@test/app'

afterAll(removeApps)

test('the console has the deps, reads the app again, and stops the deps', async () => {
  const root = await makeApp({
    'app/views/index.tsx': page('home'),
    'app/deps/store.ts': 'export default { start: async () => ({ size: 41 }), stop: () => console.log("stopped") }',
  })

  const child = Bun.spawn([process.execPath, join(import.meta.dir, '../../cli/bin/tsugo.mjs'), 'console'], { cwd: root, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })

  child.stdin.write('store.size + 1\nawait Promise.resolve(store.size + 2)\n.reload\nstore.size + 3\n.exit\n')
  child.stdin.end()

  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])

  expect(code).toBe(0)

  for (const text of ['You have: settings, store', '42', '43', '44', 'stopped']) expect(out).toContain(text)
}, 15000)
