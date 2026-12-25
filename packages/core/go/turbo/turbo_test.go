package turbo

import (
	"context"
	"testing"

	"go.tsugo.dev/sdk/internal/app"
)

func TestBroadcast(t *testing.T) {
	var sent any

	ctx := app.With(context.Background(), func(_ context.Context, _ string, message any) error {
		sent = message

		return nil
	})

	if err := Broadcast(ctx, "orders", "<turbo-stream>"); err != nil {
		t.Fatal(err)
	}

	if want := (message{Name: "orders", HTML: "<turbo-stream>"}); sent != want {
		t.Fatalf("got %v", sent)
	}

	if err := Broadcast(ctx, "", "<turbo-stream>"); err == nil {
		t.Fatal("a channel without a name must give an error")
	}
}
