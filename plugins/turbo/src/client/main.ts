import { followAddress } from '@tsugo/plugins/turbo/client/address'
import { followChannels } from '@tsugo/plugins/turbo/client/channel'
import { followForms } from '@tsugo/plugins/turbo/client/forms'
import { followFrames } from '@tsugo/plugins/turbo/client/frames'
import { followHotReload } from '@tsugo/plugins/turbo/client/hot'
import { followIslands } from '@tsugo/plugins/turbo/client/islands'
import { followNavigation } from '@tsugo/plugins/turbo/client/navigation'
import { followPages } from '@tsugo/plugins/turbo/client/pages'
import { announcePages } from '@tsugo/plugins/turbo/client/reader'
import { followRefreshes } from '@tsugo/plugins/turbo/client/refresh'
import { followRequests } from '@tsugo/plugins/turbo/client/requests'

followPages()
followIslands()
followAddress()
followNavigation()
followRequests()
followForms()
followFrames()
followRefreshes()
followChannels()
announcePages()
followHotReload()
