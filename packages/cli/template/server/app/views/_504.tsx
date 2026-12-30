import Outage from '@/components/outage'

/** The server is too slow, so the proxy shows this page. The build writes it to out/errors/504.html. */
export default function GatewayTimeout() {
  return <Outage status="504" title="This takes too long">The site did not answer in time. Try again in a minute.</Outage>
}
