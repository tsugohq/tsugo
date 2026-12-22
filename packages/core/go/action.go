// Package tsugo connects Go actions to a Tsugo app.
//
// An action is a function in a file of app/actions. The function has the name of the file:
//
//	func Report(c *tsugo.Ctx[ReportContext], in ReportInput) (ReportOutput, error)
package tsugo

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"runtime/debug"
)

// None is for an action without values from its hooks, without input or without output.
type None struct{}

// Ctx is the request. It stops when the browser goes away, so give it to the database.
type Ctx[C any] struct {
	context.Context

	// Values has what the hooks give, and also "params", "settings" and "url".
	// Only the fields that C declares leave the TypeScript process.
	Values C
}

// Errors has the messages for each field. It is the same answer as invalid() in TypeScript.
type Errors map[string][]string

func (e Errors) Error() string {
	return fmt.Sprintf("the data is not valid: %v", map[string][]string(e))
}

// ErrNotFound is the 404 answer.
var ErrNotFound = errors.New("not found")

type redirect struct{ to string }

func (r redirect) Error() string { return "redirect to " + r.to }

// Redirect sends the browser to another address: return out, tsugo.Redirect("/thanks").
func Redirect(to string) error { return redirect{to} }

// Route is one action. Only the generated main.go uses it.
type Route struct {
	name     string
	run      func(ctx context.Context, call call) answer
	describe func() description
}

type call struct {
	Context jsontext.Value `json:"context"`
	Input   jsontext.Value `json:"input"`

	// Text is true for a form or a query, where all the values are text.
	Text bool `json:"text"`
}

type answer struct {
	status   int
	location string
	body     any
}

// Action makes a route from a function. The compiler checks that the function has the correct shape.
func Action[C, I, O any](method, path string, run func(*Ctx[C], I) (O, error)) Route {
	name := method + " " + path

	return Route{
		name: name,

		run: func(ctx context.Context, call call) (result answer) {
			defer func() {
				if cause := recover(); cause != nil {
					result = failure(fmt.Errorf("panic: %v\n%s", cause, debug.Stack()))
				}
			}()

			c := &Ctx[C]{Context: ctx}

			if errs := decode(call.Context, &c.Values, false); errs != nil {
				return failure(fmt.Errorf("the hooks do not give what the function asks for: %v", map[string][]string(errs)))
			}

			var in I

			if errs := decode(call.Input, &in, call.Text); errs != nil {
				return invalid(errs)
			}

			out, err := run(c, in)

			if err != nil {
				return fromError(err)
			}

			if reflect.TypeFor[O]() == reflect.TypeFor[None]() {
				return answer{status: http.StatusNoContent}
			}

			body, err := json.Marshal(out, json.Deterministic(true))

			if err != nil {
				return failure(err)
			}

			return answer{status: http.StatusOK, body: jsontext.Value(body)}
		},

		describe: func() description {
			return description{
				Name:    name,
				Context: describeInput(reflect.TypeFor[C]()),
				Input:   describeInput(reflect.TypeFor[I]()),
				Output:  describe(reflect.TypeFor[O](), nil),
			}
		},
	}
}

func fromError(err error) answer {
	if errs, ok := errors.AsType[Errors](err); ok {
		return invalid(errs)
	}

	if to, ok := errors.AsType[redirect](err); ok {
		return answer{status: http.StatusSeeOther, location: to.to}
	}

	if errors.Is(err, ErrNotFound) {
		return answer{status: http.StatusNotFound}
	}

	return failure(err)
}

func invalid(errs Errors) answer {
	return answer{status: http.StatusUnprocessableEntity, body: map[string]Errors{"errors": errs}}
}

// The TypeScript side writes the message in the log. The user never sees it.
func failure(err error) answer {
	return answer{status: http.StatusInternalServerError, body: map[string]string{"error": err.Error()}}
}
