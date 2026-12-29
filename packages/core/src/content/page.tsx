import type { ContentModule } from '@tsugo/core/content/compile'
import type { ContentPage } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'
import type { ViewModule } from '@tsugo/core/runtime/types'

export function describe(path: string, file: string, { data, sections, isEmpty }: ContentModule, isGuarded: boolean): ContentPage {
  const title = data.title ?? sections.find(({ depth }) => depth === 1)?.title

  if (typeof title !== 'string' || !title) throw new TsugoError(`${file} needs a title: write "title: ..." at the top, or a "# ..." heading`)

  if (data.order !== undefined && typeof data.order !== 'number') throw new TsugoError(`${file}: "order" must be a number`)

  return { path, file, title, description: String(data.description ?? ''), order: data.order ?? null, data, sections, isEmpty, isGuarded }
}

/** The page of a folder without an index file. The layout of a plugin fills it, so it has no text. */
export const folderModule: ContentModule = { default: () => null, data: {}, sections: [], isEmpty: true }

export function describeFolder(path: string, isGuarded: boolean): ContentPage {
  const name = path.split('/').at(-1)!.replaceAll(/[-_]/g, ' ')

  return { ...describe(path, path, { ...folderModule, data: { title: name.charAt(0).toUpperCase() + name.slice(1) } }, isGuarded), file: null, data: {} }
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
