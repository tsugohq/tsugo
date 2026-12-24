// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import HomePage from '@/views/index'

afterEach(cleanup)

test('says hello to a person with a name', () => {
  render(<HomePage name="Ana" errors={{}} />)

  expect(screen.getByRole('heading').textContent).toBe('Hello, Ana')
})

test('shows the error of the name', () => {
  render(<HomePage name={undefined} errors={{ name: ['Write your name'] }} />)

  expect(screen.getByRole('alert').textContent).toBe('Write your name')
})
