package tsugo

import (
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Another server can be slow or silent, and the person waits.
const defaultTimeout = 30 * time.Second

const longestWait = 30 * time.Second

const callHeader = "X-Tsugo-Call"

var tryAgain = []int{408, 429, 500, 502, 503, 504}

var errTimeout = errors.New("no answer in time")

// HTTP sends a request to an action of the app, or to another server. The type says how to read the answer:
//
//	report, err := c.HTTP.Post[Report]("/report", tsugo.Request{Body: in})
//	prices, err := c.HTTP.Get[[]Price]("https://api.example.com/prices")
//
// A struct is JSON, and its fields and `validate` tags are checked. The other types are string, []byte,
// *http.Response for a stream (close its Body), SSE for events, and None when the answer is not important.
//
// An address with "/" is an action of the app. It runs as the same user, with its hooks.
// The cookie of the user never goes to another server.
type HTTP struct {
	ctx  context.Context
	app  *http.Client
	call string
}

// Request has the options. All of them are optional.
type Request struct {
	// Params has the parameters of the address: "/orders/:id" needs {"id": "7"}.
	Params map[string]string

	// Query is a struct, a map or url.Values. For Get, it is the input of the action.
	Query any

	// Body goes as JSON. A string, []byte and an io.Reader go as they are, and url.Values as a form.
	Body any

	Headers map[string]string

	// Timeout is the time until the answer is complete, or until it starts for a stream.
	// For another server the default is 30 seconds, and a negative value has no limit.
	Timeout time.Duration

	// Retry is how many more times to try after a lost connection, a timeout, or the status 408, 429, 500, 502, 503 or 504.
	Retry int

	// Compress is "gzip" or "deflate". The other server must accept it.
	Compress string

	// Context stops only this request. The default is the context of the action.
	Context context.Context

	// Client is for another server, for example with a proxy. The default is http.DefaultClient.
	Client *http.Client
}

// Failure is the error of a request: failure, ok := errors.AsType[*tsugo.Failure](err).
type Failure struct {
	// Status is 0 when no answer came.
	Status int

	// Reason is "status", "schema", "network", "timeout" or "aborted".
	Reason string

	Headers http.Header

	// Errors has the messages for each field, from the action or from the check of the answer.
	Errors Errors

	// Body is what the server answered.
	Body []byte

	target string
	isOwn  bool
	cause  error
}

func (f *Failure) Error() string {
	switch f.Reason {
	case "status":
		return fmt.Sprintf("%s: status %d", f.target, f.Status)

	case "schema":
		return fmt.Sprintf("%s: the answer is not correct: %v", f.target, map[string][]string(f.Errors))
	}

	return fmt.Sprintf("%s: %s: %v", f.target, f.Reason, f.cause)
}

func (f *Failure) Unwrap() error { return f.cause }

// Get sends a GET request.
func (h HTTP) Get[T any](address string, request ...Request) (T, error) {
	return send[T](h, http.MethodGet, address, request)
}

// Post sends a POST request.
func (h HTTP) Post[T any](address string, request ...Request) (T, error) {
	return send[T](h, http.MethodPost, address, request)
}

// Put sends a PUT request.
func (h HTTP) Put[T any](address string, request ...Request) (T, error) {
	return send[T](h, http.MethodPut, address, request)
}

// Patch sends a PATCH request.
func (h HTTP) Patch[T any](address string, request ...Request) (T, error) {
	return send[T](h, http.MethodPatch, address, request)
}

// Delete sends a DELETE request.
func (h HTTP) Delete[T any](address string, request ...Request) (T, error) {
	return send[T](h, http.MethodDelete, address, request)
}

// Destroy is the same as Delete.
func (h HTTP) Destroy[T any](address string, request ...Request) (T, error) {
	return h.Delete[T](address, request...)
}

// Head gives only the headers of an address on another server.
func (h HTTP) Head(address string, request ...Request) (http.Header, error) {
	response, err := send[*http.Response](h, http.MethodHead, address, request)

	if err != nil {
		return nil, err
	}

	return response.Header, response.Body.Close()
}

// outgoing is a request that is ready, and can go more than one time.
type outgoing struct {
	client  *http.Client
	method  string
	address string
	headers http.Header
	body    func() io.Reader
	timeout time.Duration
	target  string
	isOwn   bool
}

func send[T any](h HTTP, method, address string, requests []Request) (T, error) {
	var none T
	var options Request

	if len(requests) > 1 {
		return none, fmt.Errorf("%s %s: give one tsugo.Request, and not %d", method, address, len(requests))
	}

	if len(requests) == 1 {
		options = requests[0]
	}

	out, err := h.prepare(method, address, options, acceptOf(reflect.TypeFor[T]()))

	if err != nil {
		return none, fmt.Errorf("%s %s: %w", method, withoutQuery(address), err)
	}

	ctx := options.Context

	if ctx == nil {
		ctx = h.ctx
	}

	if ctx == nil {
		ctx = context.Background()
	}

	for tries := 0; ; tries++ {
		value, failure := once[T](ctx, out)

		if failure == nil {
			return value, nil
		}

		if tries >= options.Retry || !canTryAgain(failure) {
			return none, failure
		}

		select {
		case <-ctx.Done():
			return none, out.failure("aborted", ctx.Err())

		case <-time.After(pause(tries, failure.Headers)):
		}
	}
}

func (h HTTP) prepare(method, address string, options Request, accept string) (*outgoing, error) {
	out := &outgoing{method: method, headers: http.Header{}, timeout: options.Timeout, isOwn: isOwn(address)}

	if out.isOwn {
		if h.app == nil {
			return nil, errors.New("only a running app has its actions")
		}

		path, err := fillPath(address, options.Params)

		if err != nil {
			return nil, err
		}

		address = "http://app" + path
		out.client = h.app
		out.headers.Set(callHeader, h.call)

		// The action must not receive the name of this client.
		out.headers["User-Agent"] = []string{""}
	} else {
		out.client = options.Client

		if out.client == nil {
			out.client = http.DefaultClient
		}

		if out.timeout == 0 {
			out.timeout = defaultTimeout
		}
	}

	to, err := url.Parse(address)

	if err != nil || (to.Scheme != "http" && to.Scheme != "https") || to.Host == "" {
		return nil, errors.New(`it is not an address: an action of the app starts with "/", and another server with "https://"`)
	}

	query, err := queryOf(options.Query)

	if err != nil {
		return nil, err
	}

	if len(query) > 0 {
		to.RawQuery = strings.Trim(to.RawQuery+"&"+query.Encode(), "&")
	}

	out.address = to.String()
	out.target = method + " " + to.Path

	if !out.isOwn {
		out.target = method + " " + to.Scheme + "://" + to.Host + to.Path
	}

	out.headers.Set("Accept", accept)

	if err := out.setBody(options); err != nil {
		return nil, err
	}

	for name, value := range options.Headers {
		out.headers.Set(name, value)
	}

	return out, nil
}

func (o *outgoing) setBody(options Request) error {
	var content []byte

	switch body := options.Body.(type) {
	case nil:
		o.body = func() io.Reader { return nil }

		return nil

	case io.Reader:
		if options.Retry > 0 {
			return errors.New("an io.Reader goes only one time, so a request with it cannot have Retry")
		}

		if options.Compress == "" {
			o.body = func() io.Reader { return body }

			return nil
		}

		all, err := io.ReadAll(body)

		if err != nil {
			return err
		}

		content = all

	case string:
		content = []byte(body)
		o.headers.Set("Content-Type", "text/plain;charset=UTF-8")

	case []byte:
		content = body

	case url.Values:
		content = []byte(body.Encode())
		o.headers.Set("Content-Type", "application/x-www-form-urlencoded")

	default:
		text, err := json.Marshal(body, json.Deterministic(true))

		if err != nil {
			return err
		}

		content = text
		o.headers.Set("Content-Type", "application/json")
	}

	if options.Compress != "" {
		packed, err := compress(options.Compress, content)

		if err != nil {
			return err
		}

		content = packed
		o.headers.Set("Content-Encoding", options.Compress)
	}

	o.body = func() io.Reader { return bytes.NewReader(content) }

	return nil
}

func compress(kind string, content []byte) ([]byte, error) {
	var packed bytes.Buffer
	var writer io.WriteCloser

	switch kind {
	case "gzip":
		writer = gzip.NewWriter(&packed)

	case "deflate":
		writer = zlib.NewWriter(&packed)

	default:
		return nil, fmt.Errorf(`Compress is "gzip" or "deflate", and not %q`, kind)
	}

	// A buffer in memory does not fail.
	_, _ = writer.Write(content)
	_ = writer.Close()

	return packed.Bytes(), nil
}

func (o *outgoing) failure(reason string, cause error) *Failure {
	// The text of url.Error has the complete address, and a query can have a token.
	if inner, ok := errors.AsType[*url.Error](cause); ok {
		cause = inner.Err
	}

	return &Failure{Reason: reason, Headers: http.Header{}, target: o.target, isOwn: o.isOwn, cause: cause}
}

func once[T any](parent context.Context, out *outgoing) (value T, failed *Failure) {
	ctx, cancel := context.WithCancelCause(parent)
	isOpen := false

	defer func() {
		if !isOpen {
			cancel(nil)
		}
	}()

	if out.timeout > 0 {
		timer := time.AfterFunc(out.timeout, func() { cancel(errTimeout) })

		// A stream started in time, and can now be open for hours.
		defer timer.Stop()
	}

	noAnswer := func(err error) *Failure {
		switch {
		case parent.Err() != nil:
			return out.failure("aborted", parent.Err())

		case context.Cause(ctx) == errTimeout:
			return out.failure("timeout", errTimeout)
		}

		return out.failure("network", err)
	}

	request, err := http.NewRequestWithContext(ctx, out.method, out.address, out.body())

	if err != nil {
		return value, out.failure("network", err)
	}

	request.Header = out.headers.Clone()

	if host := request.Header.Get("Host"); host != "" {
		request.Host = host
	}

	response, err := out.client.Do(request)

	if err != nil {
		return value, noAnswer(err)
	}

	isGood := response.StatusCode >= 200 && response.StatusCode < 300

	if isGood {
		body := &openBody{ReadCloser: response.Body, stop: func() { cancel(nil) }}

		switch target := any(&value).(type) {
		case **http.Response:
			isOpen = true
			response.Body = body
			*target = response

			return value, nil

		case *SSE:
			isOpen = true
			*target = readSSE(body)

			return value, nil
		}
	}

	defer response.Body.Close()

	content, err := io.ReadAll(response.Body)

	if err != nil {
		return value, noAnswer(err)
	}

	var errs Errors

	reason := "schema"

	if isGood {
		errs = decodeAnswer(content, &value)
	} else {
		reason = "status"
		errs = errorsIn(content)
	}

	if isGood && errs == nil {
		return value, nil
	}

	var none T

	return none, &Failure{Status: response.StatusCode, Reason: reason, Headers: response.Header, Errors: errs, Body: content, target: out.target, isOwn: out.isOwn}
}

// openBody ends the request when the program closes the body.
type openBody struct {
	io.ReadCloser

	stop func()
}

func (b *openBody) Close() error {
	defer b.stop()

	return b.ReadCloser.Close()
}

func decodeAnswer(content []byte, target any) Errors {
	switch target := target.(type) {
	case *None:
		return nil

	case *string:
		*target = string(content)

		return nil

	case *[]byte:
		*target = content

		return nil
	}

	raw := jsontext.Value(bytes.TrimSpace(content))

	if !raw.IsValid() {
		return Errors{"input": {"must be JSON"}}
	}

	value := reflect.ValueOf(target).Elem()

	if value.Kind() == reflect.Interface {
		_ = json.Unmarshal(raw, target)

		return nil
	}

	d := &decoder{errs: Errors{}}

	d.value(raw, value, "")

	for value.Kind() == reflect.Pointer && !value.IsNil() {
		value = value.Elem()
	}

	switch {
	case value.Kind() == reflect.Struct:
		d.rules(value.Addr().Interface())

	case value.Kind() == reflect.Slice && value.Type().Elem().Kind() == reflect.Struct && len(d.errs) == 0:
		for i := range value.Len() {
			one := &decoder{errs: Errors{}}

			one.rules(value.Index(i).Addr().Interface())

			for path, messages := range one.errs {
				d.errs[join(strconv.Itoa(i), path)] = messages
			}
		}
	}

	if len(d.errs) == 0 {
		return nil
	}

	return d.errs
}

// errorsIn finds the messages of an action. Another server can have its own format.
func errorsIn(content []byte) Errors {
	var body struct {
		Errors Errors `json:"errors"`
	}

	if json.Unmarshal(content, &body) != nil || body.Errors == nil {
		return Errors{}
	}

	return body.Errors
}

func acceptOf(t reflect.Type) string {
	switch t {
	case reflect.TypeFor[SSE]():
		return "text/event-stream"

	case reflect.TypeFor[string](), reflect.TypeFor[[]byte](), reflect.TypeFor[*http.Response]():
		return "*/*"
	}

	return "application/json"
}

func canTryAgain(f *Failure) bool {
	return f.Reason == "network" || f.Reason == "timeout" || f.Reason == "status" && slices.Contains(tryAgain, f.Status)
}

// pause is the time that the server asks for. If it asks for none: 0.3 s, 0.6 s, 1.2 s, and so on.
func pause(tries int, headers http.Header) time.Duration {
	after := headers.Get("Retry-After")
	wait := 300 * time.Millisecond << min(tries, 10)

	if seconds, err := strconv.ParseFloat(after, 64); err == nil && seconds > 0 {
		wait = time.Duration(min(seconds, longestWait.Seconds()) * float64(time.Second))
	} else if at, err := http.ParseTime(after); err == nil && time.Until(at) > 0 {
		wait = time.Until(at)
	}

	return min(wait, longestWait)
}

// A browser reads "//other.com" and "/\other.com" as another server.
func isOwn(address string) bool {
	return strings.HasPrefix(address, "/") && !strings.HasPrefix(address, "//") && !strings.HasPrefix(address, `/\`)
}

func withoutQuery(address string) string {
	path, _, _ := strings.Cut(address, "?")

	return path
}

var param = regexp.MustCompile(`[:*][A-Za-z]\w*`)

// fillPath puts the values in the address. A value never adds a "/", but the rest of an address keeps its own.
func fillPath(address string, params map[string]string) (string, error) {
	var err error

	path, query, hasQuery := strings.Cut(address, "?")

	path = param.ReplaceAllStringFunc(path, func(part string) string {
		value, ok := params[part[1:]]

		if !ok {
			err = fmt.Errorf("Params has no %q", part[1:])

			return part
		}

		// Without it, /:team/remove would be the address /remove.
		if strings.Trim(value, "/") == "" {
			err = fmt.Errorf("%q is empty, and the address %s needs it", part[1:], address)
		}

		parts := []string{value}

		if part[0] == '*' {
			parts = strings.Split(value, "/")
		}

		for i, part := range parts {
			// These two would change the address to another action.
			if part == "." || part == ".." {
				err = fmt.Errorf("%q cannot be a part of an address", part)
			}

			parts[i] = strings.ReplaceAll(url.QueryEscape(part), "+", "%20")
		}

		return strings.Join(parts, "/")
	})

	if hasQuery {
		path += "?" + query
	}

	return path, err
}

func queryOf(value any) (url.Values, error) {
	if value == nil {
		return nil, nil
	}

	if values, ok := value.(url.Values); ok {
		return values, nil
	}

	text, err := json.Marshal(value)

	if err != nil {
		return nil, err
	}

	var fields map[string]jsontext.Value

	if json.Unmarshal(text, &fields) != nil {
		return nil, errors.New("Query must be a struct, a map or url.Values")
	}

	query := url.Values{}

	for _, name := range slices.Sorted(maps.Keys(fields)) {
		items := []jsontext.Value{fields[name]}

		if fields[name].Kind() == '[' {
			_ = json.Unmarshal(fields[name], &items)
		}

		for _, item := range items {
			var plain string

			switch {
			case item.Kind() == 'n':
				continue

			case json.Unmarshal(item, &plain) == nil:
				query.Add(name, plain)

			default:
				query.Add(name, string(item))
			}
		}
	}

	return query, nil
}

// newAppClient sends each request to the TypeScript process, and not to the network.
func newAppClient(socket string) *http.Client {
	if socket == "" {
		return nil
	}

	return &http.Client{
		// A redirect is for the browser.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },

		Transport: &http.Transport{
			DisableCompression:  true,
			MaxIdleConnsPerHost: 100,
			IdleConnTimeout:     time.Minute,

			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var dialer net.Dialer

				return dialer.DialContext(ctx, "unix", socket)
			},
		},
	}
}
