/**
 * Uses examples/app as a real user does: the packages come from tarballs, the app is outside the
 * repository, and it runs in Docker with Postgres. Run it with "pnpm e2e".
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { $ } from 'bun'

const root = join(import.meta.dir, '..')
const place = mkdtempSync(join(tmpdir(), 'tsugo-e2e-'))
const project = `tsugo-e2e-${process.pid}`
const port = 20000 + (process.pid % 20000)
const url = `http://localhost:${port}`
const env = { ...process.env, BUILDKIT_PROGRESS: 'plain', PORT: String(port), SESSION_SECRET: 'only-for-the-test-0123456789-abcdef' }

let failed = 0

function check(name: string, value: unknown, expected: unknown) {
  const isOk = Bun.deepEquals(value, expected)

  if (!isOk) failed++

  console.log(isOk ? `✓ ${name}` : `✗ ${name}: ${JSON.stringify(value)}, and not ${JSON.stringify(expected)}`)
}

try {
  await copyApp()
  await $`docker compose -p ${project} up --build --detach --wait db`.cwd(place).env(env).quiet()
  await $`docker compose -p ${project} up --build --detach app`.cwd(place).env(env).quiet()
  await waitForApp()
  await useWithoutBrowser()
  await useWithBrowser()
  await measure()
} catch (error) {
  failed++

  console.error(error instanceof $.ShellError ? `${error.stdout}\n${error.stderr}` : error)

  await $`docker compose -p ${project} logs app --tail 30`.cwd(place).env(env).nothrow()
} finally {
  await $`docker compose -p ${project} down --volumes --rmi local`.cwd(place).env(env).quiet().nothrow()

  rmSync(place, { recursive: true, force: true })
}

process.exit(failed ? 1 : 0)

async function copyApp() {
  const isSource = (path: string) => !['node_modules', '.tsugo', 'out'].includes(basename(path))

  cpSync(join(root, 'examples/app'), place, { recursive: true, filter: isSource })

  const overrides: string[] = []

  for (const [name, folder] of [['@tsugo/cli', 'cli'], ['@tsugo/core', 'core']] as const) {
    const packed = await $`pnpm pack --pack-destination ${place}/packed --json`.cwd(join(root, 'packages', folder)).json()
    const file = basename((Array.isArray(packed) ? packed[0] : packed).filename)

    overrides.push(`  '${name}': file:./packed/${file}`)
  }

  const workspace = Bun.file(join(place, 'pnpm-workspace.yaml'))
  const manifest = Bun.file(join(place, 'package.json'))

  // drizzle-kit uses esbuild, which works without its install script.
  await workspace.write(`allowBuilds:\n  esbuild: false\n\noverrides:\n${overrides.join('\n')}\n`)
  await manifest.write((await manifest.text()).replaceAll('"workspace:*"', '"0.0.0"'))
  await $`pnpm install --lockfile-only`.cwd(place).quiet()
}

async function waitForApp() {
  for (let i = 0; i < 60; i++) {
    if (await fetch(url).then(({ ok }) => ok, () => false)) return

    await Bun.sleep(250)
  }

  throw new Error('The app did not start')
}

async function useWithoutBrowser() {
  const form = { 'accept': 'text/html', 'content-type': 'application/x-www-form-urlencoded' }

  const send = (path: string, body: string, headers: Record<string, string> = {}) =>
    fetch(url + path, { method: 'POST', body, headers: { ...form, ...headers }, redirect: 'manual' })

  const closed = await fetch(`${url}/notes`, { headers: { accept: 'text/html' }, redirect: 'manual' })

  check('the protected page sends a visitor to sign-in', [closed.status, closed.headers.get('location')], [303, '/sign-in'])
  check('the protected action refuses a visitor', (await fetch(`${url}/notes`, { method: 'POST', body: '{"text":"x"}', headers: { 'content-type': 'application/json' } })).status, 401)

  const manifest = await (await fetch(`${url}/manifest.webmanifest`)).json()
  const icon = await fetch(url + manifest.icons[0].src)
  const worker = await fetch(`${url}/sw.js`)

  check('the app can be installed', [manifest.name, icon.status, icon.headers.get('content-type')], ['Notes', 200, 'image/png'])
  check('the browser asks for the worker again each time', [worker.status, worker.headers.get('cache-control')], [200, 'public, max-age=0, must-revalidate'])
  check('the offline page is ready', (await (await fetch(`${url}/_offline`)).text()).includes('You are offline'), true)

  const ana = await send('/sign-up', 'email=ana%40example.com&password=a-long-password')
  const cookie = ana.headers.getSetCookie()[0]!.split(';')[0]!

  check('sign-up opens the notes', [ana.status, ana.headers.get('location')], [303, '/notes'])
  check('another site cannot use the session', (await send('/notes', 'text=evil', { cookie, 'origin': 'https://evil.com', 'sec-fetch-site': 'cross-site' })).status, 403)

  const { id } = await (await send('/notes', 'text=note+of+ana', { cookie })).json()
  const bob = (await send('/sign-up', 'email=bob%40example.com&password=a-long-password')).headers.getSetCookie()[0]!.split(';')[0]!

  check('another user cannot delete the note', (await send(`/notes/${id}/delete`, '', { cookie: bob })).status, 404)
  check('another user cannot see the note', (await (await fetch(`${url}/notes`, { headers: { cookie: bob } })).text()).includes('note of ana'), false)
  check('the Go action counts the words of the owner only', (await Promise.all([cookie, bob].map(async cookie => (await fetch(`${url}/notes/stats`, { headers: { cookie } })).json()))), [{ notes: 1, words: 3 }, { notes: 0, words: 0 }])
  check('the Go action refuses a visitor', (await fetch(`${url}/notes/stats`)).status, 401)
  check('the WebSocket refuses a visitor', (await fetch(`${url}/room/ws`)).status, 401)
  check('two people write to each other over the WebSocket in Go', await talk(cookie, bob), 'ana@example.com: hello')
  check('the owner sees the note', (await (await fetch(`${url}/notes`, { headers: { cookie } })).text()).includes('note of ana'), true)
}

/** The first person writes, and the result is what the second one receives. */
async function talk(from: string, to: string) {
  const connect = async (cookie: string) => {
    const ws = new WebSocket(`${url.replace('http', 'ws')}/room/ws`, { headers: { cookie } })

    await new Promise((done, fail) => {
      ws.onopen = done
      ws.onclose = fail
    })

    return ws
  }

  const [first, second] = await Promise.all([connect(from), connect(to)])

  const received = new Promise<string>((done, fail) => {
    second.onmessage = ({ data }) => done(data)

    setTimeout(() => fail(new Error('No message arrived')), 5000)
  })

  first.send('hello')

  const text = await received

  first.close()
  second.close()

  return text
}

async function useWithBrowser() {
  const view = new Bun.WebView({ width: 390, height: 780 })

  const waitFor = async (script: string) => {
    for (let i = 0; i < 60; i++) {
      if (await view.evaluate(`Boolean(${script})`).catch(() => false)) return true

      await Bun.sleep(100)
    }

    return false
  }

  const text = (value: string) => `document.body.innerText.includes(${JSON.stringify(value)})`
  const fill = (name: string, value: string) => view.evaluate(`document.querySelector('[name=${name}]').value = ${JSON.stringify(value)}`)
  const press = (label: string) => view.evaluate(`[...document.querySelectorAll('main button, header button')].find(b => b.innerText === ${JSON.stringify(label)}).click()`)

  await view.navigate(`${url}/sign-in`)
  await fill('email', 'ana@example.com')
  await fill('password', 'wrong-password')
  await press('Sign in')

  check('browser: a wrong password shows the error', await waitFor(text('The email or the password is not correct')), true)
  await shoot(view, 'sign-in')

  await fill('email', 'ana@example.com')
  await fill('password', 'a-long-password')
  await press('Sign in')

  check('browser: sign-in opens the notes, with the words from Go', await waitFor(`${text('note of ana')} && ${text('3 words')}`), true)

  await press('Add')

  check('browser: the island shows the error of the schema', await waitFor(text('Write something first')), true)

  await fill('text', 'from the island')
  await press('Add')

  check('browser: the island adds a note', await waitFor(`document.querySelector('.notes').innerText.includes('from the island')`), true)
  await shoot(view, 'notes')

  await press('Delete')

  check('browser: a form deletes the last note', await waitFor(`!${text('from the island')} && ${text('note of ana')}`), true)

  await view.navigate(`${url}/room`)
  await waitFor(`document.querySelector('main button:enabled')`)
  await fill('text', 'from the browser')
  await press('Send')

  check('browser: the room shows the message', await waitFor(text('ana@example.com: from the browser')), true)
  await shoot(view, 'room')

  await press('Sign out')

  check('browser: sign-out works', await waitFor(text('Write it down.')), true)

  view.close()
}

async function shoot(view: Bun.WebView, name: string) {
  const folder = process.env.SCREENSHOTS

  if (folder) await Bun.write(join(folder, `${name}.png`), await view.screenshot())
}

async function measure() {
  const compose = (...args: string[]) => $`docker compose -p ${project} ${args}`.cwd(place).env(env).quiet()
  const id = (await compose('ps', '-q', 'app').text()).trim()
  const image = (await $`docker inspect ${id} --format {{.Image}}`.text()).trim()
  const memory = (await $`docker stats ${id} --no-stream --format {{.MemUsage}}`.text()).trim()
  const size = Number(await $`docker image inspect ${image} --format {{.Size}}`.text())

  console.log(`  memory ${memory}, image ${Math.round(size / 1e6)} MB`)

  const files = await $`docker export ${id} | tar -t`.text()

  check('the image has no Go tools and no node_modules', /usr\/local\/go\/|node_modules|bin\/node$/m.test(files), false)
  check('the image has the Go program', files.includes('app/actions'), true)

  await compose('stop', 'app')

  check('the container stops without an error', (await $`docker inspect ${id} --format {{.State.ExitCode}}`.text()).trim(), '0')
}
