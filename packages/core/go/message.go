package tsugo

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"

	"go.tsugo.dev/sdk/internal/app"
)

const pluginHeader = "X-Tsugo-Plugin"

// senderOf sends the messages of one action. It also works after the action answered.
func senderOf(client *http.Client, call string) app.Sender {
	return func(ctx context.Context, plugin string, message any) error {
		body, err := json.Marshal(message)

		if err != nil {
			return err
		}

		request, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://app/", bytes.NewReader(body))

		if err != nil {
			return err
		}

		request.Header.Set(callHeader, call)
		request.Header.Set(pluginHeader, plugin)

		response, err := client.Do(request)

		if err != nil {
			return err
		}

		defer response.Body.Close()

		if response.StatusCode == http.StatusNoContent {
			return nil
		}

		text, _ := io.ReadAll(response.Body)

		return fmt.Errorf("%s: %s", plugin, text)
	}
}
