package app

import (
	"context"
	"testing"
)

func TestSend(t *testing.T) {
	var plugin string
	var message any

	ctx := With(context.Background(), func(_ context.Context, name string, value any) error {
		plugin, message = name, value

		return nil
	})

	if err := Send(ctx, "turbo", 7); err != nil || plugin != "turbo" || message != 7 {
		t.Fatalf("got %q, %v, %v", plugin, message, err)
	}

	if err := Send(context.Background(), "turbo", 7); err == nil {
		t.Fatal("a context without an action must give an error")
	}
}
