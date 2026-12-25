package messages

import (
	"go.tsugo.dev/sdk"
	"go.tsugo.dev/sdk/turbo"

	"example.com/my-app/app/models/message"
)

type CreateInput struct {
	Text string `json:"text" validate:"required,max=200"`
}

func Create(c *tsugo.Ctx[tsugo.None], in CreateInput) (tsugo.None, error) {
	message.Create(in.Text)

	// All the open pages load their data again, and only the different parts change.
	if err := turbo.Broadcast(c, "messages", `<turbo-stream action="refresh"></turbo-stream>`); err != nil {
		return tsugo.None{}, err
	}

	return tsugo.None{}, tsugo.Redirect("/messages")
}
