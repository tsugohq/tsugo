package tsugo

import (
	"context"
	"errors"
	"fmt"
	"os"
	"time"
)

// Initializer is a function of config/initializers. The generated program has the list of them.
type Initializer struct {
	// Name is the file, for the message of an error.
	Name  string
	Start func(context.Context) error
}

// errTold says that the server already has the message, and shows it.
var errTold = errors.New("an initializer did not start")

// startAll runs them one after the other. A library in C cannot stop halfway, so a program without its parent does not
// wait for it without a limit.
func startAll(ctx context.Context, initializers []Initializer) error {
	done := make(chan error, 1)

	go func() { done <- startEach(ctx, initializers) }()

	select {
	case err := <-done:
		return err

	case <-ctx.Done():
	}

	select {
	case <-done:
	case <-time.After(closeTime):
	}

	return nil
}

func startEach(ctx context.Context, initializers []Initializer) error {
	for _, one := range initializers {
		if ctx.Err() != nil {
			return nil
		}

		if err := one.Start(ctx); err != nil {
			return fmt.Errorf("%s did not start: %w", one.Name, err)
		}
	}

	return nil
}

// tell gives the message to the server, which is the one that shows the errors.
func tell(socket string, problem error) error {
	if err := os.WriteFile(socket+".error", []byte(problem.Error()), 0o600); err != nil {
		return problem
	}

	return errTold
}
