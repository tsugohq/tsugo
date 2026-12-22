import type { ComponentType, ReactNode } from 'react'

import type { ContentPage } from '@tsugo/core/content/types'
import type { Assets } from '@tsugo/core/runtime/assets'

/** What `load` receives. */
export type Load = {
  request: Request
  params: Record<string, string>
  settings: Record<string, string>

  /** All the pages of content/, in the order of a menu. */
  content: ContentPage[]

  /** The content file of this page, if it has one. */
  page: ContentPage | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a plugin layout also receives its options
type Loader = (ctx: any) => unknown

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
  paths?: () => Paths | Promise<Paths>
}

export type ViewRoute = {
  path: string
  view: ViewModule
  layouts: LayoutModule[]
  page?: ContentPage
}

export type AppParts = {
  views: ViewRoute[]
  notFound: Omit<ViewRoute, 'path'>
  content: ContentPage[]
  settings: Record<string, string>
  assets: Assets
}
