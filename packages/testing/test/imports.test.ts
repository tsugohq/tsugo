import { expect, test } from 'bun:test'

import { atEnd, cleanAll } from '@tsugo/testing/vitest/clean'
import { changeImports } from '@tsugo/testing/vitest/imports'

test('a file without this package does not change', () => {
  expect(changeImports(`import { test } from 'vitest'`)).toBeUndefined()
})

test('the names of Vitest come from "vitest", and tsugo() stays here', () => {
  expect(changeImports(`import { expect, tsugo, type Visitor, vi as mocks } from "@tsugo/testing/vitest"\ntest()`)).toBe(
    `import { tsugo, type Visitor } from '@tsugo/testing/vitest'; import { expect, vi as mocks } from 'vitest'\ntest()`,
  )
})

test('an error shows the same line as in the file', () => {
  const code = `import {\n  expect,\n  test,\n} from '@tsugo/testing/vitest'\nimport { render } from '@tsugo/testing/react'\nlast()`
  const text = changeImports(code)!

  expect(text.split('\n').indexOf('last()')).toBe(5)
})

test('the browser comes before React and the component', () => {
  expect(changeImports(`import C from '@/c'\nimport { render } from '@tsugo/testing/react'`)).toStartWith(`import '@tsugo/testing/vitest/browser'; import C from '@/c'`)
})

test('what must run after each test runs one time, also when it was added two times', () => {
  let count = 0

  const clean = () => {
    count++
  }

  atEnd(clean)
  atEnd(clean)
  cleanAll()

  expect(count).toBe(1)
})
