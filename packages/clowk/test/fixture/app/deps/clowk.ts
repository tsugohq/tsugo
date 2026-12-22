import { connectClowk } from '@tsugo/clowk'
import { dep } from 'tsugo'

export default dep({
  start: ({ settings }) => connectClowk({ publishableKey: settings.clowkKey, api: settings.clowkApi, afterSignIn: '/notes' }),
})
