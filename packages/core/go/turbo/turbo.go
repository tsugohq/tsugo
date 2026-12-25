// Package turbo changes the pages that people have open, from a Go action.
// The other part is the npm package @tsugo/turbo.
package turbo

import (
	"context"
	"errors"

	"go.tsugo.dev/sdk/internal/app"
)

type message struct {
	Name string `json:"name"`
	HTML string `json:"html"`
}

// Broadcast sends a <turbo-stream> to all who listen to the channel. Call it after the transaction:
//
//	err := turbo.Broadcast(c, "team:42", `<turbo-stream action="refresh"></turbo-stream>`)
//
// The tag goes to the browser as it is, so use html/template for each value of a person.
// In a goroutine that continues after the answer, give context.WithoutCancel(c).
func Broadcast(ctx context.Context, name, tag string) error {
	if name == "" {
		return errors.New("turbo: the channel has no name")
	}

	return app.Send(ctx, "turbo", message{Name: name, HTML: tag})
}
