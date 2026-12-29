package tsugo

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"

	"go.tsugo.dev/sdk/internal/app"
)

const closeTime = 10 * time.Second

// responseHeader says that the answer is a *http.Response of the function, and goes to the browser as it is.
const responseHeader = "X-Tsugo-Response"

// Run is the main function of the generated program. The TypeScript server starts it and stops it.
func Run(initializers []Initializer, routes ...Route) {
	err := run(os.Args[1:], os.Getenv("TSUGO_SOCKET"), os.Stdin, initializers, routes)

	if err == nil {
		return
	}

	if err != errTold {
		fmt.Fprintln(os.Stderr, err)
	}

	os.Exit(1)
}

func run(args []string, socket string, parent io.Reader, initializers []Initializer, routes []Route) error {
	if len(args) == 2 && args[0] == "describe" {
		return writeDescription(args[1], routes)
	}

	if socket == "" {
		return fmt.Errorf("this program is a part of a tsugo app: start the app, and not this file")
	}

	return serve(socket, parent, initializers, routes)
}

// writeDescription uses a file, because the packages of the app can also write to the terminal.
func writeDescription(path string, routes []Route) (err error) {
	name := ""

	defer func() {
		if cause := recover(); cause != nil {
			err = fmt.Errorf("%s: %v", name, cause)
		}
	}()

	list := make([]description, 0, len(routes))

	for _, route := range routes {
		name = route.name
		list = append(list, route.describe())
	}

	text, err := json.Marshal(list)

	if err != nil {
		return err
	}

	return os.WriteFile(path, text, 0o600)
}

// serve answers until the parent process ends. The socket is in a folder that only this user can open.
func serve(socket string, parent io.Reader, initializers []Initializer, routes []Route) error {
	// This file also tells the server that the program is alive, while the initializers work.
	listener, err := net.Listen("unix", socket+".new")

	if err != nil {
		return err
	}

	defer listener.Close()

	// It ends when the server stops, so an initializer can use it for all its work.
	alive, end := context.WithCancel(context.Background())

	defer end()

	go func() {
		_, _ = io.Copy(io.Discard, parent)

		end()
	}()

	if err := startAll(alive, initializers); err != nil {
		return tell(socket, err)
	}

	if alive.Err() != nil {
		return nil
	}

	// The file appears with its final name only when the program can answer.
	if err := os.Rename(socket+".new", socket); err != nil {
		return err
	}

	defer os.Remove(socket)

	server := &http.Server{Handler: handler(routes, newAppClient(os.Getenv("TSUGO_APP_SOCKET")))}
	closed := make(chan error, 1)

	go func() {
		<-alive.Done()

		ctx, cancel := context.WithTimeout(context.Background(), closeTime)

		defer cancel()

		closed <- server.Shutdown(ctx)
	}()

	if err := server.Serve(listener); err != http.ErrServerClosed {
		return err
	}

	return <-closed
}

func handler(routes []Route, client *http.Client) http.Handler {
	byName := make(map[string]Route, len(routes))

	for _, route := range routes {
		byName[route.name] = route
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var result answer
		var call call

		// The context of the request does not see when a WebSocket ends.
		ctx, cancel := context.WithCancel(r.Context())

		defer cancel()

		route, ok := byName[r.Header.Get("X-Tsugo-Action")]

		if !ok {
			result = failure(fmt.Errorf("the Go program does not have this action: build it again"))
		} else if removeFiles, err := readCall(r, &call); err != nil {
			result = failure(err)
		} else {
			defer removeFiles()

			call.http = HTTP{ctx: ctx, app: client, call: r.Header.Get(callHeader)}
			call.open = openerOf(ctx, client, r.Header.Get(callHeader))
			result = route.run(app.With(ctx, senderOf(client, r.Header.Get(callHeader))), call)
		}

		if result.response != nil {
			writeResponse(ctx, w, result)

			return
		}

		if result.socket != nil && r.Header.Get(upgradeHeader) != "" {
			writeSocket(cancel, w, result)

			return
		}

		if result.flash != "" {
			w.Header().Set(flashHeader, result.flash)
		}

		if result.cookies != "" {
			w.Header().Set(cookiesHeader, result.cookies)
		}

		if result.reply != "" {
			w.Header().Set(replyHeader, result.reply)
		}

		if result.location != "" {
			w.Header().Set("Location", result.location)
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(result.status)

		if result.body != nil {
			_ = json.MarshalWrite(w, result.body, json.Deterministic(true))
		}
	})
}
