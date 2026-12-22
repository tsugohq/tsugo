import type { Page } from '@tsugo/core'

import { posts } from '@/lib/posts'

export function load() {
  return { posts }
}

export default function Blog({ posts }: Page<typeof load>) {
  return (
    <main className="page">
      <title>Blog</title>

      <h1>Blog</h1>

      <ul>
        {posts.map(post => (
          <li key={post.slug}>
            <a href={`/blog/${post.slug}`}>{post.title}</a>
          </li>
        ))}
      </ul>
    </main>
  )
}
