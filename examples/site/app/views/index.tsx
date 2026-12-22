import Counter from '@/components/counter.client'
import { SiteHeader } from '@/components/site_header'

export default function Home() {
  return (
    <>
      <SiteHeader />

      <main className="page">
        <title>Tsugo</title>
        <meta name="description" content="A small site made with Tsugo" />

        <h1>A file is a route</h1>

        <p>Only this button sends JavaScript to the browser.</p>

        <Counter start={3} />
      </main>
    </>
  )
}
