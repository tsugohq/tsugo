import type { ComponentType, ReactNode } from 'react'

import type { ContentPage } from '@tsugo/core/content/types'
import type { ActionEntry, Manifest, PluginEntry } from '@tsugo/core/manifest/scan'
import type { PluginServer } from '@tsugo/core/plugin'
import type { Assets } from '@tsugo/core/runtime/assets'
import type { PersonRequest } from '@tsugo/core/runtime/caller'
import type { Cookies } from '@tsugo/core/runtime/cookies'
import type { Dep } from '@tsugo/core/runtime/deps'
import type { Flash, Messages } from '@tsugo/core/runtime/flash'
import type { HookSet } from '@tsugo/core/runtime/hooks'
import type { Http } from '@tsugo/core/runtime/http'
import type { InitializerFile } from '@tsugo/core/runtime/initializers'
import type { TaskGroup } from '@tsugo/core/runtime/tasks'
import type { Errors, Input, Schema } from '@tsugo/core/runtime/input'
import type { Layer, Prefixes } from '@tsugo/core/runtime/layer'
import type { RateLimit } from '@tsugo/core/runtime/rate_limit'
import type { Reply } from '@tsugo/core/runtime/reply'
import type { SeoExport } from '@tsugo/core/runtime/seo'
import type { Session } from '@tsugo/core/runtime/session'

/** What all the functions of the server receive. The deps of the app are here too, by name. */
export type Context = {
  /** The Request of the web platform, and also "request.ip". */
  request: PersonRequest

  /** The address of the person, without the proxies. It is empty when a static site is built. */
  ip: string

  /** The name of this request in the log, and in the header x-request-id of the answer. */
  requestId: string

  /** The address as the app declares it, for example "/orders/:id". It is empty when no route answers. */
  route: string
  params: Record<string, string>

  /** The part of the address after "?": query.get('month'). It is empty when a static site is built. */
  query: URLSearchParams
  settings: Tsugo.Settings & Record<string, string>
  session: Session

  /** Reads and writes the cookies of this browser: cookies.set('theme', 'dark'). */
  cookies: Cookies

  /** Changes the answer: response.status = 201, response.headers.set('x-total', '42'). For all of it, return a Response. */
  response: Reply

  /** The public address of the app, for a link in an email for example. */
  url: string

  /** The public address of this request, with its path and its query. request.url can have the host of a proxy. */
  fullUrl: string

  /** Sends a request to an action of the app as the same user: await http.get('/orders'). Its hooks run too. */
  http: Http

  /** In a "before" hook, it changes the limit of the action for this request: rate_limit.set({ to: user.limit, by: user.id }). */
  rate_limit: RateLimit
} & Tsugo.Deps

/**
 * What a function in config/initializers receives: the settings, and the deps of the app by name.
 *
 * @example
 * export default function watch({ db }: Initializer) {
 *   const timer = setInterval(() => checkServices(db).catch(console.error), 60_000)
 *
 *   return () => clearInterval(timer)
 * }
 */
export type Initializer = Pick<Context, 'settings'> & Tsugo.Deps

/** What a plugin gives to a function that no address calls, for example in app/workers. With `http`, it calls the actions of the app, also without a port. */
export type TaskContext = Initializer & Pick<Context, 'http'>

type Area = keyof Tsugo.Areas

type FromArea<A extends Area> = [A] extends [never] ? unknown : Tsugo.Areas[A]

/** What a function in the folder of a plugin receives: the context, and what the hooks of the address return. */
export type InArea<A extends Area = never> = Context & FromArea<A>

/** What `load` receives. Load<'/account'> also has what the hooks of /account return. */
export type Load<A extends Area = never> = Context & {
  /** All the pages of content/, in the order of a menu. */
  content: ContentPage[]

  /** The content file of this page, if it has one. */
  page: ContentPage | null

  /** The errors of the form that the browser sent before this page. */
  errors: Errors

  /** The messages of the last action: flash.notice, flash.warning and flash.error. The page shows them one time. */
  flash: Messages
} & FromArea<A>

/**
 * What the function of an action receives. It is not the type of its answer.
 * The data of the browser is in `input`, after the check of `schema`.
 *
 * @example
 * export const schema = z.object({ month: z.string() })
 *
 * export default function send({ input }: Action<typeof schema>) {
 *   return { total: 30, month: input.month }
 * }
 *
 * @example
 * // With what the hooks of /account return, for example `user`:
 * export default function report({ input, user }: Action<typeof schema, '/account'>) {}
 */
export type Action<S extends Schema | undefined = undefined, A extends Area = never> = Context & {
  input: Input<S>

  /** Keeps a message for the next page: flash.notice('Order saved'). */
  flash: Flash
} & FromArea<A>

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the build checks the real type, in .tsugo/check.ts
export type Loader = (ctx: any) => unknown

type Data<L extends Loader> = Exclude<Awaited<ReturnType<L>>, Response | void | undefined | null>

/** The props of a page: the data that its `load` returns. */
export type Page<L extends Loader> = Data<L>

/** The props of a layout: `children`, and the data that its `load` returns. */
export type Layout<L extends Loader = () => object> = Data<L> & { children: ReactNode }

/** The list of parameters for a page with [param], in a static project. */
export type Paths = Array<Record<string, string>>

export type LayoutModule = {
  default: ComponentType<{ children: ReactNode }>
  load?: Loader
}

export type ViewModule = {
  default: ComponentType
  load?: Loader
  seo?: SeoExport
  paths?: (ctx: { content: ContentPage[] }) => Paths | Promise<Paths>
}

export type ViewRoute = {
  path: string
  view: ViewModule
  layouts: LayoutModule[]
  hooks: HookSet
  page?: ContentPage
}

export type ActionRoute = Pick<ActionEntry, 'name' | 'method' | 'path' | 'file' | 'isDefault' | 'isOpen' | 'isInternal' | 'formats' | 'maxBody' | 'rateLimit'> & {
  run: Loader
  schema?: Schema
  hooks: HookSet
}

export type PluginRoute = Pick<PluginEntry, 'path' | 'file' | 'folder'> & {
  run: Loader
  hooks: HookSet
  answer: PluginServer['answer']
}

export type Outage = { status: number; file: string; Page: ComponentType }

export type Routes = Pick<Manifest, 'redirects' | 'subdomains'> & {
  views: ViewRoute[]
  actions: ActionRoute[]
  ofPlugins: PluginRoute[]
  plugins: Array<{ folder: string; server: PluginServer; config?: () => Promise<unknown> }>
  tasks: TaskGroup[]
  initializers: InitializerFile[]

  /** The plugins that run around each request, the first one outside. */
  layers: Layer[]
  prefixes: Prefixes

  /** config/errors.ts. Dev and the tests do not run it, because they show the error. */
  errors?: InitializerFile

  /** The content type of the JSX that an action returns, from a plugin. */
  jsxType?: string

  notFound: Pick<ViewRoute, 'view' | 'layouts'>

  /** The page of the app for an error 500, if it has one. */
  failed?: Pick<ViewRoute, 'view' | 'layouts'>

  /** The page of the app for a request that it refuses with 406, if it has one. */
  refused?: Pick<ViewRoute, 'view' | 'layouts'>

  /** The pages that a proxy shows when the server does not answer. */
  outages: Outage[]

  /** The page that a PWA shows without a connection. */
  offline: Pick<ViewRoute, 'view' | 'layouts'>
  content: ContentPage[]
  deps: Record<string, Dep>
}

export type { Assets }
