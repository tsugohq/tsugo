import type { ContentModule } from '@tsugo/core/content/compile'
import type { ContentPage } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'
import type { ViewModule } from '@tsugo/core/runtime/types'

export function describe(path: string, file: string, { data, sections }: ContentModule): ContentPage {
  const title = data.title ?? sections.find(({ depth }) => depth === 1)?.title

  if (typeof title !== 'string' || !title) throw new TsugoError(`${file} needs a title: write "title: ..." at the top, or a "# ..." heading`)

  if (data.order !== undefined && typeof data.order !== 'number') throw new TsugoError(`${file}: "order" must be a number`)

  return { path, title, description: String(data.description ?? ''), order: data.order ?? null, data, sections }
}

/** Makes a page from a content file. The title is also the first heading, if the text and the layout have none. */
export function contentView({ default: Text }: ContentModule, page: ContentPage, components: object, hasTitle: boolean): ViewModule {
  const needsHeading = hasTitle && !page.sections.some(({ depth }) => depth === 1)

  return {
    seo: typeof page.data.image === 'string' ? { image: page.data.image } : undefined,

    default: function Content() {
      return (
        <>
          <title>{page.title}</title>

          {page.description && <meta name="description" content={page.description} />}

          {needsHeading && <h1>{page.title}</h1>}

          <Text components={components} />
        </>
      )
    },
  }
}
