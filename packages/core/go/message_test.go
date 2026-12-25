package tsugo

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

type sendTo string

// RoundTrip goes to the test server, as the real client goes to the socket.
func (s sendTo) RoundTrip(r *http.Request) (*http.Response, error) {
	target, err := url.Parse(string(s))

	if err != nil {
		return nil, err
	}

	r.URL.Host = target.Host

	return http.DefaultTransport.RoundTrip(r)
}

func TestSender(t *testing.T) {
	var got string

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)

		got = r.Header.Get(callHeader) + " " + r.Header.Get(pluginHeader) + " " + string(body)

		if r.Header.Get(pluginHeader) == "other" {
			http.Error(w, "not here", http.StatusNotFound)

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}))

	defer server.Close()

	send := senderOf(&http.Client{Transport: sendTo(server.URL)}, "call-1")

	if err := send(context.Background(), "turbo", map[string]int{"a": 1}); err != nil || got != `call-1 turbo {"a":1}` {
		t.Fatalf("got %q, %v", got, err)
	}

	if err := send(context.Background(), "other", 1); err == nil || !strings.Contains(err.Error(), "other: not here") {
		t.Fatalf("got %v", err)
	}

	if err := send(context.Background(), "turbo", make(chan int)); err == nil {
		t.Fatal("a value that is not JSON must give an error")
	}

	ctx, cancel := context.WithCancel(context.Background())

	cancel()

	if err := send(ctx, "turbo", 1); err == nil {
		t.Fatal("a context that ended must give an error")
	}
}
