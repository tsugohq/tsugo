package actions

import "go.tsugo.dev/sdk"

type HelloInput struct {
	Name string `json:"name" validate:"required,max=80"`
}

type HelloOutput struct {
	Text string `json:"text"`
}

func Hello(c *tsugo.Ctx[tsugo.None], in HelloInput) (HelloOutput, error) {
	return HelloOutput{Text: "Hello, " + in.Name}, nil
}
