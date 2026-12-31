// Package tsugo connects Go actions to a tsugo app.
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
	"mime/multipart"
	"net/http"
	"reflect"
	"runtime/debug"
)

// None is for an action without values from its hooks, without input or without output.
type None struct{}

// Ctx is the request. It stops when the browser goes away, so give it to the database.
type Ctx[C any] struct {
	context.Context

	// HTTP sends a request to an action of the app, or to another server.
	HTTP HTTP

	// Flash keeps a message for the next page: c.Flash.Notice("Order saved").
	Flash Flash

	// Cookies reads and writes the cookies of the browser: c.Cookies.Set("theme", "dark").
	Cookies Cookies

	// Response has the status and the headers of the answer: c.Response.Status = http.StatusCreated.
	Response Response

	// IP is the address of the person, without the proxies.
	IP string

	// RequestID is the name of this request in the log of the app.
	RequestID string

	// Values has what the hooks give, and also "route", "params", "settings", "url" and "fullUrl".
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
	IP        string `json:"ip"`
	RequestID string `json:"requestId"`

	Context jsontext.Value `json:"context"`
	Input   jsontext.Value `json:"input"`

	// Text is true for a form or a query, where all the values are text.
	Text bool `json:"text"`

	// Cookies has the plain values, without the session.
	Cookies map[string]string `json:"cookies"`

	// Request is there only for an action whose input is *http.Request.
	Request *incoming `json:"request"`

	// files are what the input has a place for.
	files []*multipart.FileHeader

	http HTTP
	open func(kind, name string) (jsontext.Value, error)
}

type answer struct {
	status   int
	location string
	flash    string
	cookies  string
	reply    string
	body     any

	// response is the answer that the function made itself.
	response *http.Response

	// socket keeps the connection open.
	socket *Socket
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

			c := &Ctx[C]{Context: ctx, IP: call.IP, RequestID: call.RequestID, HTTP: call.http, Cookies: newCookies(call.Cookies, call.open), Response: Response{Header: http.Header{}}}

			defer func() {
				result.flash = c.Flash.header()

				cookies, err := c.Cookies.jar.header()

				// An answer without its cookies would look correct.
				if err != nil {
					result = failure(err)
				}

				result.cookies = cookies

				reply, err := c.Response.header()

				if err != nil {
					result = failure(err)
				}

				result.reply = reply
			}()

			if errs := decode(call.Context, &c.Values, false, nil); errs != nil {
				return failure(fmt.Errorf("the hooks do not give what the function asks for: %v", map[string][]string(errs)))
			}

			var in I

			if target, ok := any(&in).(**http.Request); ok {
				request, err := call.Request.request(ctx)

				if err != nil {
					return failure(err)
				}

				*target = request
			} else if errs := decode(call.Input, &in, call.Text, call.files); errs != nil {
				return invalid(errs)
			}

			out, err := run(c, in)

			if err != nil {
				return fromError(err)
			}

			if reflect.TypeFor[O]() == reflect.TypeFor[None]() {
				return answer{status: http.StatusNoContent}
			}

			if response, ok := any(out).(*http.Response); ok {
				return fromResponse(response)
			}

			if socket, ok := any(out).(*Socket); ok {
				return fromSocket(socket)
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
				Input:   describeBody(reflect.TypeFor[I]()),
				Output:  describe(reflect.TypeFor[O](), nil, false),
			}
		},
	}
}

func fromResponse(response *http.Response) answer {
	if response == nil {
		return failure(errors.New("the function gave no *http.Response, and no error"))
	}

	if response.StatusCode != 0 && (response.StatusCode < 200 || response.StatusCode > 599) {
		return failure(fmt.Errorf("%d is not a status for an answer", response.StatusCode))
	}

	return answer{response: response}
}

func fromSocket(socket *Socket) answer {
	if socket == nil || socket.open == nil {
		return failure(errors.New("the function gave no *tsugo.Socket, and no error"))
	}

	// The status is for a request that is not a WebSocket.
	return answer{status: http.StatusUpgradeRequired, socket: socket}
}

func fromError(err error) answer {
	// Another action of the app found the mistake in the data of the user.
	if failed, ok := errors.AsType[*Failure](err); ok && failed.isOwn && failed.Status == http.StatusUnprocessableEntity {
		return invalid(failed.Errors)
	}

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
