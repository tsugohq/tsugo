import { realpathSync } from 'node:fs'
import { basename, relative, resolve } from 'node:path'

import type { BuildOutput } from 'bun'

import { TsugoError } from '@tsugo/core/errors'
import { hasUseClient, SERVER } from '@tsugo/core/manifest/suffix'

type Metafile = NonNullable<BuildOutput['metafile']>

type Parts = {
  root: string

  /** The file that imports all the pages. */
  entry: string

  /** The end of an import that goes to the real code of an island. */
  original: string
  metafile: Metafile

  /** The files of the islands and of the live pages. */
  islands: string[]

  /** A static page is made before anyone opens it, so it cannot know the query. */
  isStatic: boolean
}

/** On the server, these do nothing: a value never changes, and an effect never runs. */
const HOOKS = ['useState', 'useReducer', 'useEffect', 'useLayoutEffect', 'useInsertionEffect', 'useTransition', 'useOptimistic', 'useActionState']

/** The hooks of the address that need a person. The others also give a value on the server. */
const MOVES = ['useNavigate', 'useNavigation']

/** A page or a layout has a fixed name, so only a part of it can move to another file. */
const FIXED = /^app\/views\//

/** React ignores this code on the server without a message, and the person sees a page that does not react. */
export async function refuseBrowserCode({ root, entry, original, metafile, islands, isStatic }: Parts) {
  // Bun writes the paths from the folder where the process started, and without symbolic links.
  const folder = realpathSync(root)
  const live = new Set(islands.map(realOf))
  const isOfServer = (path: string) => /\.[jt]sx$/.test(path) && !live.has(path) && path.startsWith(`${folder}/`) && !path.includes('/node_modules/')
  const files = [...serverFiles(realpathSync(entry), original, metafile)].filter(isOfServer)

  const found = await Promise.all(
    files.map(async path => {
      const source = await Bun.file(path).text()
      const names = browserCode(source, isStatic)
      const file = relative(folder, path)

      return names.length ? `  ${file}: ${names.join(', ')}\n    ${adviceFor(file, hasUseClient(source))}` : ''
    }),
  )

  const lines = found.filter(Boolean).sort()

  if (lines.length) throw new TsugoError(`This code needs the browser, but its file runs only on the server:\n\n${lines.join('\n\n')}`)
}

/** The address of an island, or of a module that a plugin makes, is not a file. */
function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function adviceFor(file: string, isMarked: boolean) {
  if (FIXED.test(file)) {
    const move = 'Move this part to its own file, for example app/components/name.tsx, with \'use client\' at the top, and use it in the page.'

    // A layout is always on the server.
    return basename(file).startsWith('_') ? move : `${move}\n    Or make all the page live, if it has no "load": change its name to ${file.replace(/(\.server)?\.tsx$/, '.web.tsx')}.`
  }

  if (isMarked) return "It has 'use client', but a live file must export only a default component. Put the other exports in a different file."

  if (file.endsWith('.tsx') && !SERVER.test(file)) return "Write 'use client' at the top of the file."

  return `Change the name of the file to ${file.replace(/(\.server)?\.[jt]sx$/, '.client.tsx')}, and change the imports.`
}

/** Follows the imports from the first file. An island stops it, because its code also runs in the browser. */
function serverFiles(entry: string, original: string, { inputs }: Metafile): Set<string> {
  const importsOf = new Map(Object.entries(inputs).map(([path, { imports }]) => [realOf(path), imports.map(item => realOf(item.path))]))

  if (!importsOf.has(entry)) throw new Error(`The bundler gave no imports for ${entry}`)

  const found = new Set([entry])

  for (const file of found) {
    for (const path of importsOf.get(file) ?? []) {
      if (importsOf.has(path) && !path.endsWith(original)) found.add(path)
    }
  }

  return found
}

/** The names of the React hooks and of the events in a file, for example useState and "onClick of <button>". */
export function browserCode(source: string, isStatic = false): string[] {
  // The result has no comments, no types and no import that the file does not use.
  const code = new Bun.Transpiler({ loader: 'tsx', trimUnusedImports: true }).transformSync(source)
  const names = new Set<string>()

  for (const [, list] of code.matchAll(/^import (?:\w+, )?\{([^}]*)\} from "react";$/gm)) {
    for (const name of list!.split(',').map(part => part.trim().split(' ')[0]!)) names.add(name)
  }

  const [, react] = /^import (?:\* as )?(\w+)\b.* from "react";$/m.exec(code) ?? []
  const text = code.replaceAll(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
  const hooks = HOOKS.filter(name => names.has(name) || (react && text.includes(`${react}.${name}(`)))

  const [, moves = ''] = /^import \{([^}]*)\} from "@tsugo\/core\/location";$/m.exec(code) ?? []

  hooks.push(...[...MOVES, ...(isStatic ? ['useSearchParams'] : [])].filter(name => new RegExp(`\\b${name}\\b`).test(moves)))

  return [...hooks, ...eventsOf(code)]
}

const FUNCTION = '(?:async\\b|function\\b|\\(|\\w+ =>)'

/** A shared <Button onClick={onClick}> only passes the value on, and an island can also use it. So that is not an error. */
function isFunction(value: string, code: string): boolean {
  if (new RegExp(`^${FUNCTION}`).test(value)) return true

  return /^\w+$/.test(value) && new RegExp(`\\bfunction ${value}\\(|\\b(?:const|let) ${value} = ${FUNCTION}`).test(code)
}

/** Bun writes each prop of an element on its own line, two spaces to the right of the element. */
function eventsOf(code: string): Set<string> {
  const events = new Set<string>()
  const open: Array<{ tag: string; indent: number }> = []

  for (const line of code.split('\n')) {
    const indent = line.search(/\S/)

    if (indent < 0) continue

    while (open.length && indent <= open.at(-1)!.indent) open.pop()

    const parent = open.at(-1)
    const [, event, value] = /^\s*(on[A-Z]\w*): (.*?),?$/.exec(line) ?? []

    if (event && parent?.indent === indent - 2 && isFunction(value!, code)) events.add(`${event} of <${parent.tag}>`)

    const [, tag] = /\bjsx\w*\("([a-z][\w-]*)", \{$/.exec(line) ?? []

    if (tag) open.push({ tag, indent })
  }

  return events
}
