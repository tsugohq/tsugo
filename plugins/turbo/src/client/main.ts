import { followAddress } from '@tsugo/turbo/client/address'
import { followChannels } from '@tsugo/turbo/client/channel'
import { followForms } from '@tsugo/turbo/client/forms'
import { followFrames } from '@tsugo/turbo/client/frames'
import { followHotReload } from '@tsugo/turbo/client/hot'
import { followIslands } from '@tsugo/turbo/client/islands'
import { followPages } from '@tsugo/turbo/client/pages'
import { announcePages } from '@tsugo/turbo/client/reader'
import { followRefreshes } from '@tsugo/turbo/client/refresh'
import { followRequests } from '@tsugo/turbo/client/requests'

followPages()
followIslands()
followAddress()
followRequests()
followForms()
followFrames()
followRefreshes()
followChannels()
announcePages()
followHotReload()
