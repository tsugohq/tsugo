import { SiteHeader } from '@/components/site_header'

const REPOSITORY = 'https://github.com/tsugohq/tsugo'
const FOLDER = 'packages/core/go'

/** The Go tool reads "go-import" here, to find the code of the import tsugo.clowk.dev/go. */
export default function GoModule() {
  return (
    <>
      <SiteHeader />

      <main className="page">
        <title>The Go module of Tsugo</title>
        <meta name="description" content="Where the Go tool finds the module tsugo.clowk.dev/go" />
        <meta name="go-import" content={`tsugo.clowk.dev/go git ${REPOSITORY} ${FOLDER}`} />

        <h1>The Go module of Tsugo</h1>

        <p>
          An action of a Tsugo app can be a Go file. It imports <code>tsugo.clowk.dev/go</code>.
        </p>

        <p>
          The npm package has the same module, so an app does not download it from here.
        </p>

        <ul>
          <li><a href="/docs/server/go">Write an action in Go</a></li>
          <li><a href={`${REPOSITORY}/tree/main/${FOLDER}`}>Read the code</a></li>
        </ul>
      </main>
    </>
  )
}
