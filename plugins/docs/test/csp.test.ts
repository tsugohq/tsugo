import { expect, test } from 'bun:test'

import { docs } from '@tsugo/docs'
import { SAVED_MODE } from '@tsugo/docs/saved_mode'

test('the plugin names its script, so that "csp" permits it', () => {
  expect(docs().scripts).toEqual([SAVED_MODE])
})
