/** A proxy or a deploy asks here if the server works. It sends people to this server only after the status 200. */
export default function up() {
  return { ok: true }
}
