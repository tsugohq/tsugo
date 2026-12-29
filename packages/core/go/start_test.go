package tsugo

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"
)

func TestInitializersRunInOrderBeforeTheFirstRequest(t *testing.T) {
	folder, err := os.MkdirTemp("", "ts")

	if err != nil {
		t.Fatal(err)
	}

	defer os.RemoveAll(folder)

	socket := filepath.Join(folder, "s")
	parent, end := io.Pipe()
	order := make(chan string, 3)
	done := make(chan error, 1)

	list := []Initializer{
		{Name: "a.go", Start: func(ctx context.Context) error {
			if _, err := os.Stat(socket); err == nil {
				order <- "too late"
			}

			order <- "a"

			go func() {
				<-ctx.Done()

				order <- "end"
			}()

			return nil
		}},
		{Name: "b.go", Start: func(context.Context) error {
			order <- "b"

			return nil
		}},
	}

	go func() { done <- run(nil, socket, parent, list, routes()) }()

	for _, want := range []string{"a", "b"} {
		if got := <-order; got != want {
			t.Fatalf("%q, and not %q", got, want)
		}
	}

	_ = end.Close()

	if got := <-order; got != "end" {
		t.Error("the context must end with the server:", got)
	}

	if err := <-done; err != nil {
		t.Error(err)
	}
}

func TestAnInitializerWithAnErrorStopsTheProgram(t *testing.T) {
	folder, err := os.MkdirTemp("", "ts")

	if err != nil {
		t.Fatal(err)
	}

	defer os.RemoveAll(folder)

	socket := filepath.Join(folder, "s")
	parent, end := io.Pipe()

	defer end.Close()

	list := []Initializer{
		{Name: "a.go", Start: func(context.Context) error { return errors.New("no file") }},
		{Name: "b.go", Start: func(context.Context) error { panic("it must not run") }},
	}

	if err := run(nil, socket, parent, list, nil); err != errTold {
		t.Error(err)
	}

	if text, _ := os.ReadFile(socket + ".error"); string(text) != "a.go did not start: no file" {
		t.Errorf("%q", text)
	}

	if err := tell(filepath.Join(folder, "no", "s"), io.EOF); err != io.EOF {
		t.Error("without the file, the terminal must have the message:", err)
	}
}

func TestAProgramWithoutItsParentDoesNotWaitWithoutALimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, end := context.WithCancel(t.Context())
		start := time.Now()

		// A library in C does not look at the context.
		slow := Initializer{Name: "slow.go", Start: func(context.Context) error {
			time.Sleep(time.Minute)

			return nil
		}}

		time.AfterFunc(time.Second, end)

		if err := startAll(ctx, []Initializer{slow, {Name: "b.go", Start: func(context.Context) error { panic("it must not run") }}}); err != nil {
			t.Error(err)
		}

		if waited := time.Since(start); waited != time.Second+closeTime {
			t.Error(waited)
		}

		time.Sleep(time.Minute)
	})
}
