import '@/starter.css'

import HelloForm from '@/components/hello_form.client'

export default function HomePage() {
  return (
    <main className="starter">
      <title>my-app</title>

      <div>
        <h1>my-app</h1>

        <p className="lead">
          Your app works. This page is <code>app/views/index.tsx</code>, and the dog answers from{' '}
          <code>app/actions/hello.go</code>. Delete them, and make your own.
        </p>

        <p className="links">
          <a href="/messages">See a live page</a>
          <a href="https://tsugo.dev/docs">Read the docs</a>
        </p>
      </div>

      <HelloForm />
    </main>
  )
}
