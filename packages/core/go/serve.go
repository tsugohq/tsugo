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
)

const closeTime = 10 * time.Second

// Run is the main function of the generated program. The TypeScript server starts it and stops it.
func Run(routes ...Route) {
	if err := run(os.Args[1:], os.Getenv("TSUGO_SOCKET"), os.Stdin, routes); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, socket string, parent io.Reader, routes []Route) error {
	if len(args) == 2 && args[0] == "describe" {
		return writeDescription(args[1], routes)
	}

	if socket == "" {
		return fmt.Errorf("this program is a part of a tsugo app: start the app, and not this file")
	}

	return serve(socket, parent, routes)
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
func serve(socket string, parent io.Reader, routes []Route) error {
	listener, err := net.Listen("unix", socket+".new")

	if err != nil {
		return err
	}

	// The file appears with its final name only when the program can answer.
	if err := os.Rename(socket+".new", socket); err != nil {
		return err
	}

	defer os.Remove(socket)

	server := &http.Server{Handler: handler(routes)}
	closed := make(chan error, 1)

	go func() {
		_, _ = io.Copy(io.Discard, parent)

		ctx, cancel := context.WithTimeout(context.Background(), closeTime)

		defer cancel()

		closed <- server.Shutdown(ctx)
	}()

	if err := server.Serve(listener); err != http.ErrServerClosed {
		return err
	}

	return <-closed
}

func handler(routes []Route) http.Handler {
	byName := make(map[string]Route, len(routes))

	for _, route := range routes {
		byName[route.name] = route
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var result answer
		var call call

		route, ok := byName[r.Header.Get("X-Tsugo-Action")]

		if !ok {
			result = failure(fmt.Errorf("the Go program does not have this action: build it again"))
		} else if err := json.UnmarshalRead(r.Body, &call); err != nil {
			result = failure(err)
		} else {
			result = route.run(r.Context(), call)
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
