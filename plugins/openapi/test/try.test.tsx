import { afterAll, afterEach, beforeAll, expect, mock, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'

import type { Sandbox } from '@tsugo/plugins/openapi/sandbox'

const original = globalThis.fetch

const SANDBOX: Sandbox = {
  server: 'https://api.sandbox.example.com',
  method: 'POST',
  path: '/orders/{id}',
  keys: [{ name: 'token', kind: 'bearer', field: 'Authorization' }],
  inputs: [
    { place: 'path', name: 'id', type: 'string', isRequired: true, hint: 'o 7' },
    { place: 'query', name: 'state', type: 'string', values: ['new', 'paid'] },
    { place: 'query', name: 'fast', type: 'boolean', isRequired: true, value: 'true' },
  ],
  contents: [{ type: 'application/json', text: '{}' }, { type: 'multipart/form-data', inputs: [{ place: 'body', name: 'photo', type: 'string (binary)', isFile: true }] }, { type: 'application/pdf', isFile: true }],
  answer: 'json',
}

let tools: typeof import('@testing-library/react/pure')
let TryButton: typeof import('@tsugo/plugins/openapi/try.client').default

beforeAll(async () => {
  GlobalRegistrator.register({ url: 'http://localhost/docs/api' })

  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

  tools = await import('@testing-library/react/pure')
  TryButton = (await import('@tsugo/plugins/openapi/try.client')).default
})

afterEach(() => {
  tools.cleanup()
  sessionStorage.clear()
  globalThis.fetch = original
})

afterAll(async () => {
  await Bun.sleep(50)
  await GlobalRegistrator.unregister()
})

function open(sandbox = SANDBOX) {
  const view = tools.render(<TryButton sandbox={sandbox} languages={['ruby']} />)

  tools.fireEvent.click(view.getByText('Try it'))

  return view
}

const answerWith = (response: () => Response | Promise<Response>) => {
  const fetch = mock<(url: string, init: RequestInit) => Promise<Response>>(async () => response())

  globalThis.fetch = fetch as unknown as typeof globalThis.fetch

  return fetch
}

const submit = async (view: ReturnType<typeof open>) => tools.act(async () => void tools.fireEvent.submit(view.container.querySelector('form')!))

test('the form sends the request, and shows the answer', async () => {
  const fetch = answerWith(() => Response.json({ error: 'no' }, { status: 422 }))
  const view = open()

  tools.fireEvent.change(view.getByLabelText(/^token/), { target: { value: 'abc' } })
  tools.fireEvent.change(view.getByLabelText(/^id/), { target: { value: '9' } })
  tools.fireEvent.change(view.getByLabelText(/^state/), { target: { value: 'paid' } })

  await submit(view)

  expect(fetch.mock.calls[0]![0]).toBe('https://api.sandbox.example.com/orders/9?state=paid&fast=true')
  expect((await view.findByText('422')).dataset.status).toBe('4')
  expect(view.container.querySelector('pre')!.textContent).toBe('{\n  "error": "no"\n}')
  expect(view.getByText('1 header')).toBeTruthy()

  // The code is the same request, without the token.
  tools.fireEvent.change(view.getByLabelText('Language'), { target: { value: 'Ruby' } })

  const code = [...view.container.querySelectorAll('pre')].at(-1)!.textContent

  expect(code).toContain('orders/9?state=paid')
  expect(code).not.toContain('abc')
})

test('the token stays for the next operation, until the tab closes', () => {
  tools.fireEvent.change(open().getByLabelText(/^token/), { target: { value: 'abc' } })
  tools.cleanup()

  expect((open().getByLabelText(/^token/) as HTMLInputElement).value).toBe('abc')
  tools.cleanup()

  // Another server never gets it.
  expect((open({ ...SANDBOX, server: 'https://other.example.com' }).getByLabelText(/^token/) as HTMLInputElement).value).toBe('')
})

test('a body that is not valid stays in the page, with its reason', async () => {
  const fetch = answerWith(() => new Response())
  const view = open()

  tools.fireEvent.change(view.getByLabelText('Body'), { target: { value: '{' } })

  await submit(view)

  expect(view.getByRole('alert', { hidden: true }).textContent).toContain('not valid JSON')
  expect(fetch).not.toHaveBeenCalled()
})

test('the body can change its type, and have files', async () => {
  const fetch = answerWith(() => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }))
  const view = open()
  const files = [new File(['x'], 'a.png')]

  tools.fireEvent.change(view.getByLabelText('Content type'), { target: { value: 'multipart/form-data' } })
  tools.fireEvent.change(view.getByLabelText(/^photo/), { target: { files } })

  await submit(view)

  expect(((fetch.mock.calls[0]![1].body as FormData).get('photo') as File).name).toBe('a.png')
  expect((await view.findByText('Save orders.pdf')).getAttribute('download')).toBe('orders.pdf')

  tools.fireEvent.change(view.getByLabelText('Content type'), { target: { value: 'application/pdf' } })
  tools.fireEvent.change(view.getByLabelText('Body'), { target: { files } })

  await submit(view)

  expect((fetch.mock.calls[1]![1].body as File).name).toBe('a.png')
})

test('a server that gives no answer has its reason', async () => {
  answerWith(() => Promise.reject(new TypeError('Failed to fetch')))

  const view = open({ ...SANDBOX, keys: [], inputs: [], contents: [] })

  expect(view.getByText('This operation needs no values.')).toBeTruthy()

  await submit(view)

  expect(view.getByRole('alert', { hidden: true }).textContent).toContain('its CORS does not accept http://localhost')

  tools.fireEvent.click(view.getByLabelText('Close'))

  expect(view.container.querySelector('dialog')!.open).toBe(false)
})
