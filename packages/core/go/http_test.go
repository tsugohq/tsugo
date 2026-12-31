package tsugo

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

type price struct {
	Name  string `json:"name" validate:"min=2"`
	Total int    `json:"total"`
}

func reply(t *testing.T, answer http.HandlerFunc) string {
	t.Helper()

	server := httptest.NewServer(answer)

	t.Cleanup(server.Close)

	return server.URL
}

func text(status int, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
}

func failureOf(t *testing.T, err error) *Failure {
	t.Helper()

	failure, ok := errors.AsType[*Failure](err)

	if !ok {
		t.Fatalf("this is not a Failure: %v", err)
	}

	return failure
}

func TestHTTPReadsTheAnswerByItsType(t *testing.T) {
	var h HTTP

	site := reply(t, text(200, ` {"name":"tea","total":5} `))

	one, err := h.Get[price](site)

	if err != nil || one != (price{"tea", 5}) {
		t.Fatal(one, err)
	}

	pointer, err := h.Get[*price](site)

	if err != nil || *pointer != one {
		t.Fatal(pointer, err)
	}

	words, err := h.Get[string](site)

	if err != nil || !strings.Contains(words, "tea") {
		t.Fatal(words, err)
	}

	content, err := h.Get[[]byte](site)

	if err != nil || string(content) != words {
		t.Fatal(content, err)
	}

	values, err := h.Get[map[string]any](site)

	if err != nil || values["name"] != "tea" {
		t.Fatal(values, err)
	}

	anything, err := h.Get[any](site)

	if err != nil || !reflect.DeepEqual(anything, any(values)) {
		t.Fatal(anything, err)
	}

	if _, err := h.Get[None](site); err != nil {
		t.Fatal(err)
	}

	response, err := h.Get[*http.Response](site)

	if err != nil {
		t.Fatal(err)
	}

	defer response.Body.Close()

	if content, err := io.ReadAll(response.Body); err != nil || string(content) != words {
		t.Fatal(content, err)
	}
}

func TestHTTPChecksTheAnswer(t *testing.T) {
	var h HTTP

	for body, want := range map[string]Errors{
		`{"name":"a","total":"x"}`: {"name": {"must be 2 characters or more"}, "total": {"must be a whole number"}},
		`{"name":"tea"}`:           {"total": {"is required"}},
		`<h1>Hello</h1>`:           {"input": {"must be JSON"}},
		``:                         {"input": {"must be JSON"}},
	} {
		_, err := h.Get[price](reply(t, text(200, body)))
		failure := failureOf(t, err)

		if failure.Reason != "schema" || failure.Status != 200 || string(failure.Body) != body || !reflect.DeepEqual(failure.Errors, want) {
			t.Errorf("%s: %v", body, failure)
		}
	}

	list, err := h.Get[[]price](reply(t, text(200, `[{"name":"tea","total":1},{"name":"a","total":2}]`)))

	if failure := failureOf(t, err); list != nil || !reflect.DeepEqual(failure.Errors, Errors{"1.name": {"must be 2 characters or more"}}) {
		t.Error(list, failure.Errors)
	}
}

func TestHTTPGivesTheReasonOfAFailure(t *testing.T) {
	var h HTTP

	site := reply(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Id", "9")
		w.WriteHeader(402)
		_, _ = io.WriteString(w, `{"errors":{"card":["has no money"]}}`)
	})

	_, err := h.Post[price](site + "/pay?token=SECRET")
	failure := failureOf(t, err)

	if failure.Status != 402 || failure.Reason != "status" || failure.Headers.Get("X-Id") != "9" || failure.Errors["card"][0] != "has no money" {
		t.Fatal(failure)
	}

	if want := "POST " + site + "/pay: status 402"; err.Error() != want {
		t.Fatal(err)
	}

	// Another format of errors is not a problem.
	_, err = h.Get[price](reply(t, text(500, `{"errors":[1]}`)))

	if failure := failureOf(t, err); failure.Errors == nil || len(failure.Errors) != 0 {
		t.Fatal(failure)
	}

	_, err = h.Get[price]("http://127.0.0.1:1/?token=SECRET")

	if failure := failureOf(t, err); failure.Reason != "network" || failure.Status != 0 || strings.Contains(err.Error(), "SECRET") {
		t.Fatal(err)
	}

	never := reply(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
		_ = http.NewResponseController(w).Flush()
		<-r.Context().Done()
	})

	_, err = h.Get[price](never, Request{Timeout: 20 * time.Millisecond})

	if failure := failureOf(t, err); failure.Reason != "timeout" || !strings.Contains(err.Error(), "no answer in time") {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())

	time.AfterFunc(20*time.Millisecond, cancel)

	_, err = h.Get[price](never, Request{Context: ctx, Timeout: -1})

	if failure := failureOf(t, err); failure.Reason != "aborted" || !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestHTTPSendsEachKindOfBody(t *testing.T) {
	var h HTTP

	site := reply(t, func(w http.ResponseWriter, r *http.Request) {
		body := io.Reader(r.Body)

		switch r.Header.Get("Content-Encoding") {
		case "gzip":
			body, _ = gzip.NewReader(r.Body)

		case "deflate":
			body, _ = zlib.NewReader(r.Body)
		}

		content, _ := io.ReadAll(body)

		_, _ = fmt.Fprintf(w, "%s|%s|%s|%s", r.Method, r.Header.Get("Content-Type"), content, r.URL.RawQuery)
	})

	for want, request := range map[string]Request{
		`PUT|||`: {},
		`PUT|application/json|{"name":"tea","total":1}|`: {Body: price{"tea", 1}},
		`PUT|application/x-www-form-urlencoded|a=1|`:     {Body: url.Values{"a": {"1"}}},
		`PUT||hi|`:                          {Body: []byte("hi")},
		`PUT||stream|`:                      {Body: strings.NewReader("stream")},
		`PUT|text/xml|<a/>|`:                {Body: "<a/>", Headers: map[string]string{"content-type": "text/xml"}},
		`PUT|text/plain;charset=UTF-8|zip|`: {Body: "zip", Compress: "gzip"},
		`PUT||zipped stream|`:               {Body: strings.NewReader("zipped stream"), Compress: "deflate"},
		`PUT|||a=1&b=2&b=3&c=x+y&d=true`:    {Query: map[string]any{"a": 1, "b": []int{2, 3}, "c": "x y", "d": true, "e": nil}},
		`PUT|||q=1`:                         {Query: url.Values{"q": {"1"}}},
	} {
		if got, err := h.Put[string](site, request); err != nil || got != want {
			t.Errorf("got  %s\nwant %s %v", got, want, err)
		}
	}

	if got, _ := h.Patch[string](site+"/?a=1", Request{Query: price{"tea", 2}}); got != "PATCH|||a=1&name=tea&total=2" {
		t.Error(got)
	}

	if got, _ := h.Delete[string](site); got != "DELETE|||" {
		t.Error(got)
	}

	if got, _ := h.Destroy[string](site, Request{Body: "a"}); got != "DELETE|text/plain;charset=UTF-8|a|" {
		t.Error(got)
	}

	if headers, err := h.Head(site); err != nil || headers.Get("Date") == "" {
		t.Error(headers, err)
	}

	if _, err := h.Head("http://127.0.0.1:1"); err == nil {
		t.Error("no error")
	}
}

func TestHTTPRefusesAMistake(t *testing.T) {
	h := HTTP{app: &http.Client{}}

	for want, run := range map[string]func() error{
		"it is not an address": func() error { _, err := h.Get[None]("//other.com"); return err },
		"not an address":       func() error { _, err := h.Get[None](`/\other.com`); return err },
		"another server with":  func() error { _, err := h.Get[None]("file:///etc/passwd"); return err },
		`Params has no "id"`:   func() error { _, err := h.Get[None]("/orders/:id?a=:b"); return err },
		`".." cannot be a part`: func() error {
			_, err := h.Get[None]("/orders/:id", Request{Params: map[string]string{"id": ".."}})
			return err
		},
		`"team" is empty`: func() error {
			_, err := h.Get[None]("/:team/remove", Request{Params: map[string]string{"team": ""}})
			return err
		},
		`"rest" is empty`: func() error {
			_, err := h.Get[None]("/files/*rest", Request{Params: map[string]string{"rest": "/"}})
			return err
		},
		"give one tsugo.Request": func() error { _, err := h.Get[None]("/a", Request{}, Request{}); return err },
		"goes only one time": func() error {
			_, err := h.Post[None]("/a", Request{Body: strings.NewReader("a"), Retry: 1})
			return err
		},
		`and not "br"`:           func() error { _, err := h.Post[None]("/a", Request{Body: "a", Compress: "br"}); return err },
		"Query must be a struct": func() error { _, err := h.Get[None]("/a", Request{Query: 1}); return err },
		"GET /a: json":           func() error { _, err := h.Get[None]("/a", Request{Query: make(chan int)}); return err },
		"POST /a: json":          func() error { _, err := h.Post[None]("/a?token=SECRET", Request{Body: make(chan int)}); return err },
		"POST /a: unexpected EOF": func() error {
			_, err := h.Post[None]("/a", Request{Body: brokenReader{}, Compress: "gzip"})
			return err
		},
		"only a running app has its": func() error { _, err := HTTP{}.Get[None]("/a"); return err },
	} {
		if err := run(); err == nil || !strings.Contains(err.Error(), want) || strings.Contains(err.Error(), "SECRET") {
			t.Errorf("%s: %v", want, err)
		}
	}
}

type brokenReader struct{}

func (brokenReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestHTTPTriesAgain(t *testing.T) {
	var h HTTP

	count := 0

	site := reply(t, func(w http.ResponseWriter, r *http.Request) {
		count++

		body, _ := io.ReadAll(r.Body)

		if count < 3 {
			w.Header().Set("Retry-After", "0.01")
			w.WriteHeader(503)
		}

		_, _ = w.Write(body)
	})

	if got, err := h.Post[string](site, Request{Body: "again", Retry: 2}); got != "again" || err != nil || count != 3 {
		t.Fatal(got, err, count)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)

	defer cancel()

	_, err := h.Get[None]("http://127.0.0.1:1", Request{Retry: 5, Context: ctx})

	if failureOf(t, err).Reason != "aborted" {
		t.Fatal(err)
	}

	for value, want := range map[string]time.Duration{"": 1200 * time.Millisecond, "2": 2 * time.Second, "900": longestWait, "1e300": longestWait, "x": 1200 * time.Millisecond} {
		if got := pause(2, http.Header{"Retry-After": {value}}); got != want {
			t.Errorf("%q: %v", value, got)
		}
	}

	if got := pause(0, http.Header{"Retry-After": {time.Now().Add(time.Hour).UTC().Format(http.TimeFormat)}}); got != longestWait {
		t.Error(got)
	}

	if got := pause(99, http.Header{}); got != longestWait {
		t.Error(got)
	}
}

func TestSSE(t *testing.T) {
	for body, want := range map[string][]Event{
		"data: a\ndata: b\n\n":                            {{"message", "a\nb", ""}},
		": hi\nevent: end\nid: 7\ndata: a\n\ndata: b\n\n": {{"end", "a", "7"}, {"message", "b", "7"}},
		"data: a\r\n\r\ndata: b\r\rdata: c\n\n":           {{"message", "a", ""}, {"message", "b", ""}, {"message", "c", ""}},
		"data:a: b\n\ndata\n\n":                           {{"message", "a: b", ""}, {"message", "", ""}},
		"data: olá 都合\n\n":                                {{"message", "olá 都合", ""}},
		"event: ping\n\ndata: a\n\ndata: lost\n":          {{"message", "a", ""}},
		"\uFEFFdata: a\n\n":                               {{"message", "a", ""}},
	} {
		var got []Event

		for event, err := range readSSE(io.NopCloser(strings.NewReader(body))) {
			if err != nil {
				t.Fatal(err)
			}

			got = append(got, event)
		}

		if !reflect.DeepEqual(got, want) {
			t.Errorf("%q: %q", body, got)
		}
	}
}

func TestSSEArrivesInPartsAndItsLoopClosesTheConnection(t *testing.T) {
	var h HTTP

	left := make(chan bool)

	site := reply(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != "text/event-stream" {
			w.WriteHeader(406)

			return
		}

		_, _ = io.WriteString(w, "data: 1\n\n")
		_ = http.NewResponseController(w).Flush()

		time.Sleep(60 * time.Millisecond)

		_, _ = io.WriteString(w, "data: 2\n\n")
		_ = http.NewResponseController(w).Flush()

		if r.URL.Path == "/cut" {
			panic(http.ErrAbortHandler)
		}

		<-r.Context().Done()

		close(left)
	})

	// The time limit is only for the start.
	events, err := h.Get[SSE](site, Request{Timeout: 40 * time.Millisecond})

	if err != nil {
		t.Fatal(err)
	}

	for event := range events {
		if event.Data == "2" {
			break
		}
	}

	<-left

	events, err = h.Get[SSE](site + "/cut")

	if err != nil {
		t.Fatal(err)
	}

	var last error

	for _, err := range events {
		last = err
	}

	if last == nil {
		t.Fatal("a connection that stops in the middle gives no error")
	}
}

func TestHTTPAsksTheAppForItsActions(t *testing.T) {
	socket := filepath.Join(t.TempDir(), "app")
	listener, err := net.Listen("unix", socket)

	if err != nil {
		t.Fatal(err)
	}

	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/away" {
			http.Redirect(w, r, "/other", http.StatusSeeOther)

			return
		}

		_ = json.MarshalWrite(w, []string{r.Method, r.URL.EscapedPath(), r.URL.RawQuery, r.Header.Get(callHeader), r.UserAgent(), r.Host})
	})}

	go func() { _ = server.Serve(listener) }()

	defer server.Close()

	h := HTTP{app: newAppClient(socket), call: "the-key"}
	got, err := h.Get[[]string]("/files/:id/*path?a=1", Request{Params: map[string]string{"id": "a/b c", "path": "x/y?z"}, Query: map[string]string{"b": "2"}})

	if want := []string{"GET", "/files/a%2Fb%20c/x/y%3Fz", "a=1&b=2", "the-key", "", "app"}; err != nil || !reflect.DeepEqual(got, want) {
		t.Fatal(got, err)
	}

	got, err = h.Get[[]string]("/a", Request{Headers: map[string]string{"host": "other.com"}})

	if err != nil || got[5] != "other.com" {
		t.Fatal(got, err)
	}

	if _, err := h.Get[None]("/away"); failureOf(t, err).Status != 303 {
		t.Fatal(err)
	}
}

func TestOnlyTheErrorsOfTheAppGoToTheUser(t *testing.T) {
	errs := Errors{"month": {"is closed"}}

	if got := fromError(fmt.Errorf("report: %w", &Failure{Status: 422, isOwn: true, Errors: errs})); got.status != 422 {
		t.Error(got)
	}

	for _, failure := range []*Failure{{Status: 422, Errors: errs}, {Status: 401, isOwn: true}, {Reason: "schema", Status: 200, isOwn: true}} {
		if got := fromError(failure); got.status != 500 {
			t.Error(got)
		}
	}
}

func TestTheSizeOfABody(t *testing.T) {
	large := make([]byte, largestKnown+1)
	started := bytes.NewReader([]byte("abcd"))
	_, _ = started.ReadByte()

	cases := []struct {
		body    io.Reader
		size    int
		isKnown bool
	}{
		{nil, 0, true},
		{http.NoBody, 0, true},
		{io.NopCloser(started), 3, true},
		{io.NopCloser(strings.NewReader("é")), 2, true},
		{io.NopCloser(bytes.NewBufferString("ab")), 2, true},
		{io.NopCloser(bytes.NewReader(large[1:])), largestKnown, true},
		{io.NopCloser(bytes.NewReader(large)), largestKnown + 1, false},
		{io.NopCloser(brokenReader{}), 0, false},
		{io.NopCloser(io.LimitReader(started, 1)), 0, false},
		{io.NopCloser(nil), 0, false},
	}

	for i, c := range cases {
		if size, isKnown := sizeOf(c.body); size != c.size || isKnown != c.isKnown {
			t.Errorf("%d: got %d %v", i, size, isKnown)
		}
	}
}

func TestAnActionGivesACompleteAnswer(t *testing.T) {
	closed := make(chan error, 1)

	answers := map[string]func() (*http.Response, error){
		"file": func() (*http.Response, error) {
			return &http.Response{StatusCode: 201, Header: http.Header{"x-id": {"9"}, "Content-Length": {"99"}}, Body: io.NopCloser(strings.NewReader("a,b"))}, nil
		},
		"changed": func() (*http.Response, error) {
			body := io.MultiReader(strings.NewReader("a,"), strings.NewReader("b"))

			return &http.Response{Header: http.Header{"Content-Length": {"99"}}, ContentLength: 99, Body: io.NopCloser(body)}, nil
		},
		"empty":  func() (*http.Response, error) { return &http.Response{}, nil },
		"none":   func() (*http.Response, error) { return nil, nil },
		"status": func() (*http.Response, error) { return &http.Response{StatusCode: 101}, nil },
		"error":  func() (*http.Response, error) { return nil, ErrNotFound },
		"broken": func() (*http.Response, error) { return &http.Response{Body: io.NopCloser(brokenReader{})}, nil },
		"events": func() (*http.Response, error) {
			reader, writer := io.Pipe()

			go func() {
				for {
					if _, err := io.WriteString(writer, "data: 1\n\n"); err != nil {
						closed <- err

						return
					}
				}
			}()

			return &http.Response{Body: reader}, nil
		},
	}

	other := reply(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Set-Cookie", "session=evil")
		w.Header().Set("X-Tsugo-Go", "https://evil.example")
		w.Header().Set("X-Other", "1")
	})

	answers["other"] = func() (*http.Response, error) { return http.Get(other) }

	list := make([]Route, 0, len(answers))

	for name, answer := range answers {
		list = append(list, Action("GET", "/"+name, func(*Ctx[None], None) (*http.Response, error) { return answer() }))
	}

	if kind := list[0].describe().Output.Kind; kind != "never" {
		t.Error(kind)
	}

	server := httptest.NewServer(handler(list, nil))

	defer server.Close()

	ask := func(name string) *http.Response {
		request, _ := http.NewRequest("POST", server.URL, strings.NewReader(`{"context":{},"input":{}}`))

		request.Header.Set("X-Tsugo-Action", "GET /"+name)

		response, err := http.DefaultClient.Do(request)

		if err != nil {
			t.Fatal(name, err)
		}

		t.Cleanup(func() { _ = response.Body.Close() })

		return response
	}

	if header := ask("other").Header; header.Get("Set-Cookie") != "" || header.Get("X-Tsugo-Go") != "" || header.Get("X-Other") != "1" {
		t.Error("another server wrote", header)
	}

	file := ask("file")
	content, _ := io.ReadAll(file.Body)

	if file.StatusCode != 201 || file.Header.Get("X-Id") != "9" || file.Header.Get(responseHeader) != "1" || string(content) != "a,b" {
		t.Error(file, string(content))
	}

	// The size is of the body, and not the one of the header. A body that is not in the memory has none.
	for name, size := range map[string]int64{"file": 3, "empty": 0, "changed": -1} {
		if got := ask(name).ContentLength; got != size {
			t.Error(name, got)
		}
	}

	if _, ok := file.Header["Content-Type"]; ok {
		t.Error("net/http guessed the type")
	}

	for name, status := range map[string]int{"empty": 200, "none": 500, "status": 500, "error": 404} {
		if got := ask(name).StatusCode; got != status {
			t.Error(name, got)
		}
	}

	if _, err := io.ReadAll(ask("broken").Body); err == nil {
		t.Error("the end of a broken answer looks correct")
	}

	events := ask("events")

	if line, err := bufio.NewReader(events.Body).ReadString('\n'); line != "data: 1\n" || err != nil {
		t.Error(line, err)
	}

	// The person leaves, and the function that writes stops.
	_ = events.Body.Close()

	if err := <-closed; !errors.Is(err, io.ErrClosedPipe) {
		t.Error(err)
	}
}
