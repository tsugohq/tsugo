import HelloForm from '@/components/hello_form.client'

export default function HomePage() {
  return (
    <main className="center">
      <title>my-app</title>

      <img src="/icon.svg" alt="" width="72" height="72" />

      <h1>my-app</h1>

      <p>
        This page is <code>app/views/index.tsx</code>. The form goes to <code>app/actions/hello.go</code>.
      </p>

      <HelloForm />

      <a href="https://tsugo.dev/docs">Read the docs</a>
    </main>
  )
}
