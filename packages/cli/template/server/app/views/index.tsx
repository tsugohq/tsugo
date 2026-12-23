import type { Load, Page } from '@tsugo/core'

export function load({ session, errors }: Load) {
  return { name: session.get('name'), errors }
}

export default function HomePage({ name, errors }: Page<typeof load>) {
  return (
    <main className="hello">
      <title>my-app</title>

      <img src="/icon.svg" alt="" width="72" height="72" />

      <h1>{name ? `Hello, ${name}` : 'my-app'}</h1>

      <p>
        This page is <code>app/views/index.tsx</code>. The form goes to <code>app/actions/hello.ts</code>.
      </p>

      <form method="post" action="/hello">
        <input name="name" aria-label="Your name" placeholder="Your name" autoComplete="given-name" required />

        <button>Say hello</button>
      </form>

      {errors.name && <p role="alert">{errors.name[0]}</p>}

      <a href="https://tsugo.dev/docs">Read the docs</a>
    </main>
  )
}
