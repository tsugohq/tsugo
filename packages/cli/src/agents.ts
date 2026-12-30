import type { Options } from '@tsugo/cli/files'

/** The text for an AI that works on the app: https://agents.md. It has only what a wrong guess would break. */
export function agentsOf(name: string, { server, tailwind, docs, manager }: Options): string {
  const run = (script: string) => `\`${manager.run(script)}\``

  const commands = [
    ['dev', 'Work on it, at http://localhost:3000'],
    ['test', 'Run the tests in `test/`'],
    ['build', server ? 'Check the types, and make `out/`' : 'Make `out/`'],
  ] as const

  const places = [
    ['app/views', 'Pages. `about.tsx` is `/about`, `orders/[id].tsx` is `/orders/:id`, `_layout.tsx` goes around the pages of its folder, and `_404.tsx` is the page for an address that does not exist'],
    ['app/components', "Parts of pages. They make only HTML. With `'use client'` at the top, a component also works in the browser"],
    server && ['app/actions', `The functions that the browser and other programs call, in TypeScript or in Go. They read the request and return a value`],
    server && ['config/routes.ts', 'The address and the method of the actions'],
    server && ['app/hooks', 'What runs before and after pages and actions, for example to refuse a person'],
    server && ['app/deps', 'What starts one time with the server, for example a database'],
    server && ['app/channels', 'Who can hear the messages that change an open page'],
    ['app/models', 'The rules and the data of the app. They know nothing about HTTP'],
    docs && ['content', 'Markdown pages. `content/docs/install.md` is `/docs/install`'],
    ['app/site.css', tailwind ? 'The styles. Tailwind is on' : 'The styles'],
    ['public', 'Files that go out as they are'],
    ['test', 'Tests, in the same folders as `app/`'],
  ].filter(line => line !== false)

  const pages = [
    ['Pages, `load` and the 404', 'guides/pages'],
    ['Code that runs in the browser', 'guides/islands'],
    server && ['An action: its input, its answer and its errors', 'server/actions'],
    server && ['An action in Go', 'server/languages/go'],
    server && ['The addresses of the actions', 'server/routes'],
    server && ['Code before or after a request, for example to refuse a person', 'server/hooks'],
    server && ['A database', 'server/databases'],
    server && ['A page that changes in all the open windows', 'turbo/live'],
    docs && ['Documentation pages', 'documentation'],
    ['Tests', 'guides/testing'],
    ['Deploy', 'server/deploy'],
    ['All the values of `tsugo.config.ts`', 'reference/config'],
    ['What changed in each version', 'reference/changes'],
  ].filter(line => line !== false)

  const rules = [
    'Import with `@/`, which is `app/`: `@/models/order`. Do not use `../`.',
    'Do not change `.tsugo/` and `out/`. tsugo writes them.',
    server && 'A value from the environment is in `settings` of `tsugo.config.ts`, with `env()`. The code receives it as `settings`.',
    server && 'In TypeScript, an action that receives data exports `schema`. Then `input` is already correct.',
    server && 'In Go, the input is a struct with `validate` tags. After a change in Go, `tsugo dev` writes the types for TypeScript.',
  ].filter(line => line !== false)

  return `# ${name}

This is a [tsugo](https://tsugo.dev) app, ${server ? 'with a server' : 'and it makes a static site'}. tsugo is not Next.js, and it changes fast. Do not guess a name: read the page of each part that you use, before you write the code.

## Commands

| Command | Use |
|---|---|
${commands.map(([script, use]) => `| ${run(script)} | ${use} |`).join('\n')}

After a change, run ${run('test')} and ${run('build')}.

## Where things are

| Place | What it has |
|---|---|
${places.map(([place, use]) => `| \`${place}\` | ${use} |`).join('\n')}

A folder that is not there yet is not an error: make it when you need it.

## Where to read about tsugo

These addresses are plain Markdown. The version of this app is in \`package.json\`, at \`@tsugo/core\`.

| Subject | Page |
|---|---|
${pages.map(([subject, path]) => `| ${subject} | https://tsugo.dev/docs/${path}.md |`).join('\n')}
| Any other subject: the list of all the pages | https://tsugo.dev/llms.txt |
| All the pages in one file, which is long | https://tsugo.dev/llms-full.txt |

## Rules

${rules.map(rule => `- ${rule}`).join('\n')}
`
}
