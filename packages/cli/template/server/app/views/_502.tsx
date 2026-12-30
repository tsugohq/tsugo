import Outage from '@/components/outage'

/** The server does not run, so the proxy shows this page. The build writes it to out/errors/502.html. */
export default function BadGateway() {
  return <Outage status="502" title="We come back soon">The site does not answer now. Try again in a minute.</Outage>
}
