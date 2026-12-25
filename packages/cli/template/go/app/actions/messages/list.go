package messages

import (
	"go.tsugo.dev/sdk"

	"example.com/my-app/app/models/message"
)

func List(_ *tsugo.Ctx[tsugo.None], _ tsugo.None) ([]message.Message, error) {
	return message.List(), nil
}
