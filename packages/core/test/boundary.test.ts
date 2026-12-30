import { afterAll, expect, test } from 'bun:test'
import { symlinkSync } from 'node:fs'

import { browserCode } from '@tsugo/core/build/boundary'
import { build } from '@tsugo/core/build/build'

import { type Files, makeApp, page, read, removeApps } from '@test/app'

afterAll(removeApps)

const found: Array<[title: string, source: string, names: string[]]> = [
  ['a hook', 'import { useState } from "react"\nexport default () => { const [a] = useState(1); return a }', ['useState']],
  ['a hook with another name', 'import { useEffect as run } from "react"\nexport default () => { run(() => {}); return null }', ['useEffect']],
  ['React.useState', 'import React from "react"\nexport default () => React.useState(1)[0]', ['useState']],
  ['a namespace', 'import * as R from "react"\nexport default () => { R.useEffect(() => {}); return R.useReducer(x => x, 1)[0] }', ['useReducer', 'useEffect']],
  ['a function in an event', 'export default () => <button type="button" onClick={() => alert(1)}>a</button>', ['onClick of <button>']],
  ['a local function in an event', 'export default () => { const save = async () => {}; return <main><form onSubmit={save}><p>a</p></form></main> }', ['onSubmit of <form>']],
]

test.each(found)('finds %s', (_, source, names) => {
  expect(browserCode(source)).toEqual(names)
})

const correct: Array<[title: string, source: string]> = [
  ['an import that the file does not use', 'import React, { useState } from "react"\nexport default () => <p>a</p>'],
  ['a hook that works on the server', 'import { useId, useMemo } from "react"\nexport default () => <p id={useId()}>{useMemo(() => 1, [])}</p>'],
  ['text and comments', '// React.useState()\nimport React from "react"\nexport default () => <code title={React.version}>{"React.useState(1)"}</code>'],
  ['an event that a shared button only passes on', 'export default ({ onClick }) => <button onClick={onClick}>a</button>'],
  ['an event for another component', 'export default () => <Row onOpen={() => 1} />'],
  ['an object that is not an element', 'export default () => <p title={String({ onClick: () => 1 })}>a</p>'],
  ['a function with the same name from another package', 'import { useState } from "other"\nexport default () => useState(1)'],
]

test.each(correct)('accepts %s', (_, source) => {
  expect(browserCode(source)).toEqual([])
})

test('only a static page cannot read the query', () => {
  const source = 'import { useParams, useSearchParams } from "@tsugo/core/location"\nexport default () => useParams().id + useSearchParams()[0].get("a")'

  expect(browserCode(source)).toEqual([])
  expect(browserCode(source, true)).toEqual(['useSearchParams'])
})

test('a file of the server cannot navigate, but it can compare the address', () => {
  expect(browserCode('import { useMatch, useNavigate, useNavigation } from "@tsugo/core/location"\nexport default () => { useNavigate(); return useNavigation().state + useMatch("/a") }')).toEqual(['useNavigate', 'useNavigation'])
})

const state = 'import { useState } from "react"\nexport default function Part() { const [a] = useState("part"); return <i>{a}</i> }'

const refused: Array<[title: string, files: Files, message: string]> = [
  ['a page', { 'app/views/index.tsx': state }, 'app/views/index.tsx: useState\n    Move this part to its own file, for example app/components/name.tsx, with \'use client\' at the top, and use it in the page.\n    Or make all the page live, if it has no "load": change its name to app/views/index.web.tsx.'],
  ['a layout', { 'app/views/index.tsx': page('a'), 'app/views/_layout.tsx': state }, 'app/views/_layout.tsx: useState\n    Move this part'],
  ['a component', { 'app/views/index.tsx': 'import Part from "../components/part"\nexport default () => <Part />', 'app/components/part.tsx': state }, 'app/components/part.tsx: useState\n    Write \'use client\' at the top of the file'],
]

test.each(refused)('the build stops for %s with code for the browser', async (_, files, message) => {
  const root = await makeApp(files)

  await expect(build(root)).rejects.toThrow(message)
})

test('finds the code through a symbolic link to the app', async () => {
  const root = await makeApp({ 'app/views/index.tsx': state })
  const link = `${root}-link`

  symlinkSync(root, link)

  await expect(build(link)).rejects.toThrow('app/views/index.tsx: useState')
})

test('an island can use a component that has state', async () => {
  const root = await makeApp({
    'app/views/index.tsx': 'import Box from "../components/box.client"\nexport default () => <Box />',
    'app/views/other.tsx': page('other'),
    'app/components/box.client.tsx': 'import { useState } from "react"\nimport Part from "./part"\nexport default () => { const [a, set] = useState(1); return <><Part /><button type="button" onClick={() => set(2)}>{a}</button></> }',
    'app/components/part.tsx': state,
  })

  await build(root)

  expect(await read(root, 'out/index.html')).toContain('<i>part</i>')
})
