import type { BunPlugin } from 'bun'

import type { ContentPage } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'
import type { Assets } from '@tsugo/core/runtime/assets'
import type { Cookies } from '@tsugo/core/runtime/cookies'
import type { Sealer } from '@tsugo/core/runtime/seal'
import type { TaskContext } from '@tsugo/core/runtime/types'

/** The part of a plugin that runs with the server. Each name is an export of its file. */
export type PluginServer = {
  /** Makes the answer from the value that a function of the folder returned. */
  answer: (value: unknown, ctx: { request: Request }, file: string) => Response | Promise<Response>

  /**
   * Gets each WebSocket that a page of the app opens at the address of the folder, for example /_channels. It uses the port of
   * the app. The hooks do not run for it, because its cookie stays the same for as long as it is open. So give nothing to
   * a connection before it shows a value that `answer` made, for example one that `sealer` encrypted.
   */
  socket?: SocketEvents

  /** Gets a message that a Go action sent to the plugin. */
  receive?: (message: unknown) => void

  /** The app waits for it. An error here stops the start. */
  start?: (app: PluginStart) => void | Promise<void>

  /** Ends the connections that stay open, also each WebSocket. A server cannot stop before that. */
  stop?: () => void
}

/** One WebSocket. It is the same object in all the events. After its end, the two functions do nothing. */
export type Socket = { send: (text: string) => void; close: () => void }

/** An error in one of them goes to the log, and closes only this connection. */
export type SocketEvents = {
  open: (socket: Socket) => void | Promise<void>
  message: (socket: Socket, text: string) => void | Promise<void>
  close: (socket: Socket) => void | Promise<void>
}

export type PluginStart = {
  assets: Assets

  /**
   * Runs the file of the app that "config" names, and gives its default export. If that is a function, it gets the settings and
   * the deps, and this gives its result. Undefined if the app does not have the file.
   */
  config?: () => Promise<unknown>

  /** Encrypts values that only the copies of this app can read, with SESSION_SECRET. A static site has none. */
  sealer?: (purpose: string) => Promise<Sealer>
}

/** A function of the app that no address calls, for example app/workers/email/welcome.ts, with the name "email/welcome". */
export type Task = { name: string; file: string; module: Record<string, unknown> }

/** The code of a plugin that calls the functions of its folder. */
export type PluginTasks = {
  /** Reads the config and the functions. An error here stops the start. The work itself goes on in `done`. */
  start: (app: TasksStart) => RunningTasks | Promise<RunningTasks>
}

export type TasksStart = {
  tasks: Task[]

  /** The settings and the deps of the app, and `http` for its actions. */
  context: TaskContext

  /** As in PluginStart. */
  config?: () => Promise<unknown>

  /** Sends an error of a function to config/errors.ts of the app. The log is the work of the plugin. */
  onError?: (error: unknown) => void

  /** The person wants only a part of the work: "heavy" in ./server workers heavy. */
  only?: string
}

export type RunningTasks = {
  /** One line for the terminal. */
  about: string

  /** The end of the work. An error stops the program. */
  done: Promise<void>

  /** The work that runs can finish. The deps stop after this. */
  stop: () => Promise<void>
}

/** The part of a plugin that runs around each request, before the routes. Each name is an export of its file. */
export type PluginLayer = {
  /**
   * Runs for each request that a browser or a program makes, also when no page has the address. next() continues with the
   * routes, the hooks and the page. Without it, the plugin gives its own answer, for example a redirect. A request that the
   * app makes to itself stays inside the first one.
   */
  around: (ctx: LayerContext, next: (view?: LayerView) => Promise<Response>) => Promise<Response>

  /** Runs after the files of the app loaded, and before the first request. */
  loaded?: () => void
}

export type LayerContext = {
  /** As the browser sent it, with the prefix in the address. */
  request: Request

  /** The `options` of the plugin. */
  options: object

  /** The public address of the site, without a "/" at the end. */
  url: string

  /** Finds the page of an address of this site: "/pt/shop". */
  find: (address: string) => LayerPlace

  /** A static site has no cookies and no session. */
  cookies?: Cookies
  session?: () => Promise<{ get: (name: string) => unknown }>
}

export type LayerPlace = {
  /** One of the prefixes of the plugins, or an empty text. */
  prefix: string

  /** The address that the routes get. It is without the prefix, but not with `isOwn`. */
  path: string

  /** The app has its own file for the complete address, such as content/pt/about.md. */
  isOwn: boolean

  /** Undefined if no page has the address. An action is not a page. */
  page?: 'view' | 'content'
}

/** What a plugin adds to the page. */
export type LayerView = {
  /** The language for the tag <html>. tsugo asks for it after the page rendered. */
  lang?: () => string

  /** Tags for the end of <head>. `isPublic` is false for an error, and for a page that search engines must not show. */
  head?: (page: { isPublic: boolean }) => string
}

export type Site = {
  name: string
  url: string

  /** The pages of content/ that everybody can read. "source" is the text of the file, without the values at the top. */
  content: Array<ContentPage & { source: string }>
}

/** A content page that a plugin makes. It is the same as a file of content/, without the file. */
export type MadePage = {
  /** Its address: /docs/api/users. */
  path: string

  /** Its MDX, with the values at the top. It can use the components of the plugin. */
  text: string

  /**
   * The same page only as Markdown, for a text that is mostly components. The search, the headings of the page, the .md files and
   * llms.txt use it. Without it, they use `text`.
   */
  markdown?: string
}

/** JSON Schema. The build makes it from the types and the schemas of the app. */
export type JsonSchema = { [key: string]: unknown }

/** An action of the app, for a program that calls it. */
export type ActionShape = {
  method: string

  /** As in config/routes.ts: /orders/:id. In a subdomain, it is without the name of the subdomain. */
  path: string
  subdomain?: string

  /** The format of each parameter of the path, as the source of a RegExp. */
  params: Record<string, string | undefined>

  /** What it receives: the query of a GET, and the body of the others. */
  input?: JsonSchema

  /** The value that the function returns. Without it, the function makes its own Response, or JSX. */
  output?: JsonSchema

  /** The function returns nothing, so the status is 204. */
  isEmpty: boolean
}

/** What a plugin can ask about the app. */
export type AppShape = {
  name: string

  /** The public address. Undefined if it comes from the environment, because a build does not know it. */
  url?: string

  /** The actions with one of these addresses: "/api/orders", or "/api/*" for all below /api. It runs TypeScript, so ask only when you need it. */
  actions: (addresses: string[]) => Promise<ActionShape[]>
}

/** An action that a plugin brings. `name` is an export of the file of its `routes`. */
export type PluginAction = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

  /** As in config/routes.ts: /auth/callback. */
  path: string
  name: string

  /** 'any': another site can call it, for example with a redirect. A GET also needs it, if a link of another site opens the address. */
  origin?: 'any'
}

/** A plugin adds only these things. It cannot change the core. */
export type Plugin = {
  name: string

  /**
   * A layout for the content pages of an address. `file` is an absolute path. With `ownsTitle`, the layout writes the title of the
   * page. With `folderPages`, a folder without an index page also has a page. It has no text, so the layout must fill it.
   */
  layouts?: Array<{ path: string; file: string; options?: object; ownsTitle?: boolean; folderPages?: boolean }>

  /** Files with components that all the .mdx pages can use. Absolute paths. */
  components?: string[]

  /**
   * Content pages that the plugin makes, for example from an openapi.yml. A page of the app with the same address replaces the
   * page of the plugin. `files` are the files that it reads, from the folder of the app: "tsugo dev" makes the pages again when
   * one of them changes.
   */
  pages?: { files?: string[]; make: (root: string, app: AppShape) => MadePage[] | Promise<MadePage[]> }

  /** More files for the site, for example a search index. The key is the address, without the first "/". */
  files?: (site: Site) => Record<string, string>

  /** JavaScript for the service worker, for example what it does with a push message. The app must be a PWA. */
  worker?: string

  /** The text of each <script> without a file that the plugin puts in a page. With "csp", a browser runs only these. */
  scripts?: string[]

  /** The text of each <style> that a script of the plugin adds to a page, for the same reason. */
  styles?: string[]

  /** The addresses that a script of the plugin sends requests to: 'https://api.example.com'. With "csp", a browser permits only these. */
  connect?: string[]

  /** A script for the browser that runs on each page. `file` is an absolute path, and `attributes` are for its tag. */
  client?: { file: string; attributes?: Record<string, string> }

  /** The content type of the JSX that an action returns. A form in a browser that does not accept it goes back to its page. */
  jsxType?: string

  /**
   * A folder of the app that only this plugin uses, and the code that answers for it. With `folder: 'channels'`, the function
   * in app/channels/orders.ts has the address /_channels/orders, and the hooks of /orders protect it. `file` is an absolute
   * path, and its module is a PluginServer. `config` is a file that the app can have, for example "config/turbo.ts". It runs
   * only when the server starts, so a build needs no database.
   */
  server?: { folder: string; file: string; config?: string }

  /**
   * A folder of the app with functions that have no address, and the code that calls them. With `folder: 'workers'`, they run in
   * tsugo dev, with ./server workers and with ./server all. `file` is an absolute path, and its module is a PluginTasks.
   * `config` is as in `server`. `exports` has the names that a file can export next to its function.
   */
  tasks?: { folder: string; file: string; config?: string; exports?: string[] }

  /**
   * Code that runs around each request, before the routes. `file` is an absolute path, and its module is a PluginLayer.
   * `options` are values for it, as in JSON. With `prefixes: ['/pt']`, /pt/shop shows the page of /shop, also in a static site and
   * in the sitemap. An address with one of `redirects` also gets that page, but the plugin sends the browser to another one.
   */
  layer?: { file: string; options?: object; prefixes?: string[]; redirects?: string[] }

  /**
   * Actions that the plugin brings, with their addresses. `file` is an absolute path. The hooks of app/hooks run for them as for
   * the others. A page, an action or a redirect of the app with the same method and address replaces one.
   */
  routes?: { file: string; actions: PluginAction[] }

  /** The environment variables that the plugin reads. The server does not start if one has no value. */
  env?: string[]

  /** Types that the build puts in the namespace Tsugo of the app: "interface Texts { … }". `root` is the folder of the app. */
  types?: (root: string) => string | Promise<string>

  /** Plugins for the bundler of Bun, for example Tailwind. */
  bundler?: BunPlugin[]
}

/** The folders of the app that belong to the plugins. Two plugins in one folder would both run all its files. */
export function foldersOf(plugins: Plugin[]) {
  const owners = new Map<string, string>()

  for (const { name, server, tasks } of plugins) {
    for (const folder of [server?.folder, tasks?.folder]) {
      if (folder === undefined) continue

      const other = owners.get(folder)

      if (other !== undefined) throw new TsugoError(`The plugins "${other}" and "${name}" both use app/${folder}. Keep one of them in tsugo.config.ts.`)

      owners.set(folder, name)
    }
  }

  return {
    functions: plugins.flatMap(({ server }) => server?.folder ?? []),
    tasks: plugins.flatMap(({ tasks }) => tasks?.folder ?? []),
    actions: plugins.flatMap(({ name, routes }) => (routes?.actions ?? []).map(action => ({ ...action, plugin: name, file: routes!.file }))),
    pages: plugins.flatMap(({ layouts = [] }) => layouts.filter(({ folderPages }) => folderPages).map(({ path }) => path)),
  }
}
