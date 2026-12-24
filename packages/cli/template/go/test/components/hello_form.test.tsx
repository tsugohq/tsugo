// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import HelloForm from '@/components/hello_form.client'

afterEach(() => {
  cleanup()

  vi.unstubAllGlobals()
})

test('sends the name, and shows the answer', async () => {
  const server = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ text: 'Hello, Ana' }))

  vi.stubGlobal('fetch', server)

  render(<HelloForm />)

  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ana' } })
  fireEvent.click(screen.getByRole('button'))

  expect(await screen.findByText('Hello, Ana')).toBeTruthy()
  expect(server.mock.calls[0]?.[1]?.body).toBe('{"name":"Ana"}')
})
