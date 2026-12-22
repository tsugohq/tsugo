import { type Load, notFound, type Page } from '@tsugo/core'

import { posts } from '@/lib/posts'

export function paths() {
  return posts.map(({ slug }) => ({ slug }))
}

export function load({ params }: Load) {
  const post = posts.find(({ slug }) => slug === params.slug)

  if (!post) return notFound()

  return { post }
}

export default function Post({ post }: Page<typeof load>) {
  return (
    <main className="page">
      <title>{post.title}</title>

      <h1>{post.title}</h1>

      <p>{post.text}</p>
    </main>
  )
}
