// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import HomePage from '@/views/index'

afterEach(cleanup)

test('shows the name of the app', () => {
  render(<HomePage />)

  expect(screen.getByRole('heading').textContent).toBe('my-app')
})
