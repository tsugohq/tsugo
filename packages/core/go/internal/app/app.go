// Package app lets the other packages of tsugo send a message to the TypeScript side of the app.
package app

import (
	"context"
	"errors"
)

// Sender brings a message to the plugin with this name.
type Sender func(ctx context.Context, plugin string, message any) error

type key struct{}

// With gives the sender to all that receives the context of the action.
func With(ctx context.Context, send Sender) context.Context {
	return context.WithValue(ctx, key{}, send)
}

// Send needs the context of an action.
func Send(ctx context.Context, plugin string, message any) error {
	send, ok := ctx.Value(key{}).(Sender)

	if !ok {
		return errors.New("this context is not of an action: give the one that the function received")
	}

	return send(ctx, plugin, message)
}
