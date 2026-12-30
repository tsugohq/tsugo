import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { turbo } from '@tsugo/plugins/turbo'
import { PROGRESS_BAR } from '@tsugo/plugins/turbo/progress_bar'

import { FILES, makeApp, removeApps, serve } from '@test/app'

afterAll(removeApps)

const ask = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init)

test('each page has the script of Turbo, and the policy permits its style', async () => {
  const root = await makeApp()
  const { answer } = await serve(root)

  await checkTypes(root)

  const response = await answer(ask('/orders'))
  const html = await response.text()
  const [head] = html.split('</head>') as [string]
  const tag = /<script[^>]*data-turbo-track="reload"[^>]*>/.exec(head)![0]

  expect(tag).toMatch(/type="module"/)
  expect(tag).toMatch(/data-version="\w+"/)
  expect(html).toContain('<turbo-frame id="names">')
  expect(response.headers.get('content-security-policy')).toContain(`style-src 'self' 'sha256-${new Bun.CryptoHasher('sha256').update(PROGRESS_BAR).digest('base64')}'`)

  const script = await answer(ask(/src="([^"]+)"/.exec(tag)![1]!))

  expect(await script.text()).toContain('turbo:before-morph-element')
  expect(turbo().name).toBe('turbo')
})

test('a wrong value in a tag of Turbo stops the build', async () => {
  const root = await makeApp({ 'app/views/orders.tsx': 'export default () => <turbo-frame id="a" loading="never" />' })

  await serve(root)

  await expect(checkTypes(root)).rejects.toThrow('"never"')
})

test('a message waits for the page that the person sees', async () => {
  const { answer } = await serve(await makeApp())

  const added = await answer(ask('/orders', { method: 'POST', body: new URLSearchParams({ name: 'cup' }) }))
  const cookie = added.headers.get('set-cookie')!.split(';')[0]!
  const pageFor = async (visit: string) => (await answer(ask('/', { headers: { cookie, 'x-tsugo-visit': visit, 'sec-fetch-dest': 'empty' } }))).text()

  expect(await pageFor('prefetch')).not.toContain('Saved')
  expect(await pageFor('frame')).not.toContain('Saved')
  expect(await pageFor('page')).toContain('Saved')
})

test('without JavaScript, the same forms go back to their page', async () => {
  const { answer } = await serve(await makeApp())
  const form = { accept: 'text/html', host: 'localhost', referer: 'http://localhost/notes?a=1' }
  const send = (path: string, values: Record<string, string>, headers: Record<string, string> = form) => answer(ask(path, { method: 'POST', headers, body: new URLSearchParams(values) }))

  const added = await send('/notes', { text: 'hello' })

  expect([added.status, added.headers.get('location')]).toEqual([303, '/notes?a=1'])

  const page = await (await answer(ask('/notes'))).text()
  const id = page.split('<p>hello').length - 1 && /note_(\d+)"><p>hello/.exec(page)![1]!
  const changed = await send(`/notes/${id}`, { _method: 'patch', text: 'good day' })

  expect([changed.status, changed.headers.get('location')]).toEqual([303, '/notes'])
  expect(await (await answer(ask('/notes'))).text()).toContain('<p>good day</p>')

  const wrong = await send('/notes', { text: 'a' })
  const cookie = wrong.headers.get('set-cookie')!.split(';')[0]!

  expect([wrong.status, wrong.headers.get('location')]).toEqual([303, '/notes?a=1'])
  expect(await (await answer(ask('/notes', { headers: { cookie } }))).text()).toContain('aria-invalid="true"')

  // Turbo says that it accepts the tags.
  const stream = await send('/notes', { text: 'third' }, { ...form, 'accept': 'text/vnd.turbo-stream.html, text/html', 'x-tsugo-visit': 'page' })
  const html = await stream.text()

  expect(stream.headers.get('content-type')).toBe('text/vnd.turbo-stream.html; charset=utf-8')
  expect(html).toStartWith('<turbo-stream action="append" target="notes"><template>')
  expect(html).toContain('data-src="/_tsugo/')
  expect(html).not.toContain('<script')
})

test('a Go action gets the same form, and sends the same tags', async () => {
  const root = await makeApp({
    'config/routes.ts': FILES['config/routes.ts']!.replace("post('/pay'", "patch('/notes/:id/mark', 'mark'); post('/pay'"),
    'app/actions/mark.go': `package actions

import (
	"fmt"
	"html"
	"io"
	"net/http"
	"strings"

	"go.tsugo.dev/sdk"
)

type MarkInput struct {
	Text string \`json:"text"\`
}

type MarkContext struct {
	Params struct {
		ID string \`json:"id"\`
	} \`json:"params"\`
}

func Mark(c *tsugo.Ctx[MarkContext], in MarkInput) (*http.Response, error) {
	tag := fmt.Sprintf(\`<turbo-stream action="update" target="mark"><template>%s %s</template></turbo-stream>\`, c.Values.Params.ID, html.EscapeString(in.Text))

	return &http.Response{Header: http.Header{"Content-Type": {"text/vnd.turbo-stream.html"}}, Body: io.NopCloser(strings.NewReader(tag))}, nil
}
`,
  })

  mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(join(import.meta.dir, '../../../packages/core'), join(root, 'node_modules/@tsugo/core'))

  const dev = await createDev(root, () => {})

  const send = (accept: string) => {
    const headers = { accept, host: 'localhost', referer: 'http://localhost/notes' }

    return dev.fetch(ask('/notes/7/mark', { method: 'POST', headers, body: new URLSearchParams({ _method: 'patch', text: '<b>' }) }))
  }

  const stream = await send('text/vnd.turbo-stream.html, text/html')

  expect(await stream.text()).toBe('<turbo-stream action="update" target="mark"><template>7 &lt;b&gt;</template></turbo-stream>')

  const plain = await send('text/html')

  expect([plain.status, plain.headers.get('location')]).toEqual([303, '/notes'])

  await dev.close()
})

test('a static site can use it too', async () => {
  const root = await makeApp({
    'tsugo.config.ts': FILES['tsugo.config.ts']!.replace("output: 'server',", ''),
    'app/views/index.tsx': 'export default () => <a href="/two">two</a>',
  })

  await Promise.all(['config/routes.ts', 'app/views/orders.tsx', 'app/views/outside.tsx', 'app/views/notes/index.tsx', 'app/views/notes/[id]/edit.tsx', 'app/actions/pay.ts', 'app/actions/orders/create.ts', 'app/actions/notes/create.tsx', 'app/actions/notes/update.ts'].map(name => Bun.file(`${root}/${name}`).delete()))

  await build(root)

  expect(await Bun.file(`${root}/out/index.html`).text()).toContain('data-turbo-track="reload"')
})
