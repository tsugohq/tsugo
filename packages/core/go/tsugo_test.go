package tsugo

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

type page struct {
	Size int `json:"size,omitzero" validate:"max=50"`
}

type item struct {
	Name  string `json:"name" validate:"min=2"`
	Count int    `json:"count"`
}

type everything struct {
	page

	Month  string            `json:"month" validate:"len=7"`
	Email  string            `json:"email,omitzero" validate:"omitempty,email"`
	Kind   string            `json:"kind,omitzero" validate:"omitempty,oneof=a b"`
	Site   string            `json:"site,omitzero" validate:"omitempty,url"`
	Exact  bool              `json:"exact"`
	Rate   float64           `json:"rate,omitzero"`
	Note   *string           `json:"note"`
	Must   string            `json:"must,omitzero" validate:"required_if=Kind b"`
	Tags   []string          `json:"tags,omitempty" validate:"max=2"`
	Items  []item            `json:"items,omitzero" validate:"dive"`
	Labels map[string]string `json:"labels,omitzero"`
	At     time.Time         `json:"at,omitzero"`
	Raw    jsontext.Value    `json:"raw,omitzero"`
	Hidden string            `json:"-"`
	inside string
}

func read(text string, isText bool) (everything, Errors) {
	var target everything

	errs := decode(jsontext.Value(text), &target, isText, nil)

	return target, errs
}

func TestDecodeGivesTheValues(t *testing.T) {
	got, errs := read(`{"month":"2026-01","exact":false,"size":10,"rate":1.5,"note":"hi","tags":["a"],"items":[{"name":"ab","count":2}],"labels":{"x":"y"},"at":"2026-01-02T03:04:05Z","raw":{"a":1},"other":1,"inside":"no"}`, false)

	if errs != nil {
		t.Fatal(errs)
	}

	if got.Size != 10 || got.Rate != 1.5 || *got.Note != "hi" || got.Items[0].Count != 2 || got.Labels["x"] != "y" || got.At.Year() != 2026 || string(got.Raw) != `{"a":1}` || got.inside != "" {
		t.Fatalf("%+v", got)
	}
}

func TestDecodeGivesAllTheErrors(t *testing.T) {
	cases := []struct {
		name   string
		input  string
		isText bool
		want   Errors
	}{
		{"nothing", `{}`, false, Errors{"month": {"is required"}, "exact": {"is required"}}},
		{"null", `{"month":null,"exact":true,"note":null}`, false, Errors{"month": {"is required"}}},
		{"not an object", `[1]`, false, Errors{"input": {"must be an object"}}},
		{"no input", ``, false, Errors{"input": {"must be an object"}}},
		{"types", `{"month":1,"exact":"x","size":1.5,"rate":"x","tags":"a","labels":1,"at":"x"}`, false, Errors{
			"month": {"must be text"}, "exact": {"must be true or false"}, "size": {"must be a whole number"},
			"rate": {"must be a number"}, "tags": {"must be a list"}, "labels": {"must be a valid value"}, "at": {"must be a valid time"},
		}},
		{"rules", `{"month":"x","exact":true,"size":51,"email":"x","kind":"c","site":"x","tags":["a","b","c"]}`, false, Errors{
			"month": {"must have 7 characters"}, "size": {"must be 50 or fewer"}, "email": {"must be an email"},
			"kind": {"must be one of: a, b"}, "site": {"is not valid (url)"}, "tags": {"must be 2 items or fewer"},
		}},
		{"nested", `{"month":"2026-01","exact":true,"items":[{"name":"ab","count":1},{"name":"x"},{"name":3,"count":null},4]}`, false, Errors{
			"items.1.name": {"must be 2 characters or more"}, "items.1.count": {"is required"},
			"items.2.name": {"must be text"}, "items.2.count": {"is required"}, "items.3": {"must be an object"},
		}},
		{"rule between fields", `{"month":"2026-01","exact":true,"kind":"b"}`, false, Errors{"must": {"is not valid (required_if Kind b)"}}},
		{"form", `{"month":"2026-01","size":"abc","rate":""}`, true, Errors{"size": {"must be a whole number"}, "rate": {"must be a number"}}},
		{"null in a list", `{"month":"2026-01","exact":true,"tags":[null]}`, false, Errors{"tags.0": {"is required"}}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, got := read(c.input, c.isText); !reflect.DeepEqual(got, c.want) {
				t.Errorf("got  %v\nwant %v", map[string][]string(got), map[string][]string(c.want))
			}
		})
	}
}

func TestDecodeReadsAForm(t *testing.T) {
	got, errs := read(`{"month":"2026-01","exact":"on","size":" 12 ","rate":"1.5","tags":"one"}`, true)

	if errs != nil || !got.Exact || got.Size != 12 || got.Rate != 1.5 || !slices.Equal(got.Tags, []string{"one"}) {
		t.Fatalf("%+v %v", got, errs)
	}

	if got, errs := read(`{"month":"2026-01","tags":["a","b"]}`, true); errs != nil || got.Exact || len(got.Tags) != 2 {
		t.Fatalf("%+v %v", got, errs)
	}
}

func TestRequiredRule(t *testing.T) {
	var target struct {
		Name string `json:"name" validate:"required"`
	}

	if errs := decode(jsontext.Value(`{"name":""}`), &target, false, nil); !reflect.DeepEqual(errs, Errors{"name": {"is required"}}) {
		t.Fatal(errs)
	}
}

type userContext struct {
	User struct {
		ID string `json:"id"`
	} `json:"user"`
}

type month struct {
	Month string `json:"month" validate:"len=7"`
}

type total struct {
	User string   `json:"user"`
	List []string `json:"list"`
}

func report(c *Ctx[userContext], in month) (total, error) {
	switch in.Month {
	case "invalid":
		return total{}, fmt.Errorf("wrapped: %w", Errors{"month": {"is closed"}})

	case "missing":
		return total{}, ErrNotFound

	case "goaway!":
		return total{}, Redirect("/other")

	case "failure":
		return total{}, errors.New("no database")

	case "panic!!":
		panic("oh no")
	}

	return total{User: c.Values.User.ID}, c.Err()
}

func routes() []Route {
	return []Route{
		Action("POST", "/report", report),
		Action("GET", "/nothing", func(*Ctx[None], None) (None, error) { return None{}, nil }),
		Action("POST", "/all", func(*Ctx[None], everything) (None, error) { return None{}, nil }),
		Action("GET", "/bad-output", func(*Ctx[None], None) (func(), error) { return func() {}, nil }),
	}
}

func ask(t *testing.T, name, body string) (int, string, http.Header) {
	t.Helper()

	request := httptest.NewRequest("POST", "/", strings.NewReader(body))
	recorder := httptest.NewRecorder()

	request.Header.Set("X-Tsugo-Action", name)

	handler(routes(), nil).ServeHTTP(recorder, request)

	return recorder.Code, recorder.Body.String(), recorder.Header()
}

func TestAnswers(t *testing.T) {
	cases := []struct {
		name, action, body string
		status             int
		want               string
	}{
		{"value, and an empty list", "POST /report", `{"context":{"user":{"id":"ana"}},"input":{"month":"2026-01"}}`, 200, `{"user":"ana","list":[]}`},
		{"input", "POST /report", `{"context":{"user":{"id":"ana"}},"input":{}}`, 422, `{"errors":{"month":["is required"]}}`},
		{"errors in a fixed order", "POST /all", `{"context":{},"input":{}}`, 422, `{"errors":{"exact":["is required"],"month":["is required"]}}`},
		{"errors of the function", "POST /report", `{"context":{"user":{"id":"ana"}},"input":{"month":"invalid"}}`, 422, `{"errors":{"month":["is closed"]}}`},
		{"not found", "POST /report", `{"context":{"user":{"id":"ana"}},"input":{"month":"missing"}}`, 404, ``},
		{"failure", "POST /report", `{"context":{"user":{"id":"ana"}},"input":{"month":"failure"}}`, 500, `no database`},
		{"panic", "POST /report", `{"context":{"user":{"id":"ana"}},"input":{"month":"panic!!"}}`, 500, `panic: oh no`},
		{"the hooks give nothing", "POST /report", `{"context":{},"input":{"month":"2026-01"}}`, 500, `the hooks do not give what the function asks for: map[user:[is required]]`},
		{"no output", "GET /nothing", `{}`, 204, ``},
		{"output that is not JSON", "GET /bad-output", `{}`, 500, `error`},
		{"another action", "GET /other", `{}`, 500, `build it again`},
		{"a wrong call", "GET /nothing", `{`, 500, `error`},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			status, body, _ := ask(t, c.action, c.body)

			if status != c.status || !strings.Contains(body, c.want) {
				t.Errorf("got %d %s, want %d %s", status, body, c.status, c.want)
			}
		})
	}

	status, _, header := ask(t, "POST /report", `{"context":{"user":{"id":"ana"}},"input":{"month":"goaway!"}}`)

	if status != 303 || header.Get("Location") != "/other" {
		t.Errorf("got %d %v", status, header)
	}
}

func TestErrorsHaveAText(t *testing.T) {
	if text := (Errors{"a": {"b"}}).Error(); text != "the data is not valid: map[a:[b]]" {
		t.Error(text)
	}

	if text := Redirect("/x").Error(); text != "redirect to /x" {
		t.Error(text)
	}
}

type tree struct {
	Name     string `json:"name"`
	Children []tree `json:"children"`
}

type output struct {
	page

	Name  string           `json:"name"`
	Plain int              // no tag
	ID    int64            `json:"id,string"`
	Took  time.Duration    `json:"took,format:sec"`
	On    bool             `json:"on"`
	Rate  float32          `json:"rate"`
	At    time.Time        `json:"at"`
	Data  []byte           `json:"data"`
	User  *item            `json:"user"`
	Tree  tree             `json:"tree"`
	Any   any              `json:"any"`
	Pair  [2]int           `json:"pair"`
	Count map[string][]int `json:"count"`
}

func TestDescribe(t *testing.T) {
	kinds := map[string]string{}

	for _, f := range describe(reflect.TypeFor[output](), nil, false).Fields {
		text, _ := json.Marshal(f.Type)
		kinds[f.Name] = string(text)
	}

	want := map[string]string{
		"size": `{"kind":"number"}`, "name": `{"kind":"string"}`, "Plain": `{"kind":"number"}`, "id": `{"kind":"string"}`,
		"took": `{"kind":"unknown"}`, "on": `{"kind":"boolean"}`, "rate": `{"kind":"number"}`, "at": `{"kind":"string"}`, "data": `{"kind":"string"}`,
		"user": `{"kind":"object","nullable":true,"fields":[{"name":"name","type":{"kind":"string"}},{"name":"count","type":{"kind":"number"}}]}`,
		"tree": `{"kind":"object","fields":[{"name":"name","type":{"kind":"string"}},{"name":"children","type":{"kind":"array","items":{"kind":"unknown"}}}]}`,
		"any":  `{"kind":"unknown"}`, "pair": `{"kind":"array","items":{"kind":"number"}}`,
		"count": `{"kind":"record","items":{"kind":"array","items":{"kind":"number"}}}`,
	}

	if !maps.Equal(kinds, want) {
		t.Errorf("got  %v\nwant %v", kinds, want)
	}
}

type color string

type limited struct {
	Theme  color    `json:"theme" validate:"oneof=light dark"`
	Named  string   `json:"named" validate:"required,oneof='light blue' red"`
	Empty  string   `json:"empty,omitzero" validate:"omitempty,oneof=a b"`
	Size   int      `json:"size" validate:"oneof=1 2"`
	Note   *string  `json:"note" validate:"omitnil,oneof=a b"`
	Tags   []string `json:"tags" validate:"max=2,dive,oneof=a b"`
	Either string   `json:"either" validate:"oneof=a b|email"`
	Free   string   `json:"free" validate:"max=2"`
	Inner  struct {
		Kind string `json:"kind" validate:"oneof=a"`
	} `json:"inner"`
}

func TestDescribeTheValuesOfOneof(t *testing.T) {
	texts := func(s shape) map[string]string {
		result := map[string]string{}

		for _, f := range s.Fields {
			text, _ := json.Marshal(f.Type)
			result[f.Name] = string(text)
		}

		return result
	}

	want := map[string]string{
		"theme":  `{"kind":"string","values":["light","dark"]}`,
		"named":  `{"kind":"string","values":["light blue","red"]}`,
		"empty":  `{"kind":"string","values":["a","b",""]}`,
		"size":   `{"kind":"number","values":[1,2]}`,
		"note":   `{"kind":"string","nullable":true,"values":["a","b"]}`,
		"tags":   `{"kind":"array","items":{"kind":"string","values":["a","b"]}}`,
		"either": `{"kind":"string"}`,
		"free":   `{"kind":"string"}`,
		"inner":  `{"kind":"object","fields":[{"name":"kind","type":{"kind":"string","values":["a"]}}]}`,
	}

	if got := texts(describeInput(reflect.TypeFor[limited]())); !maps.Equal(got, want) {
		t.Errorf("got  %v\nwant %v", got, want)
	}

	if text := texts(describe(reflect.TypeFor[limited](), nil, false))["theme"]; text != `{"kind":"string"}` {
		t.Errorf("an output has the values: %s", text)
	}
}

func TestAFileInTheInput(t *testing.T) {
	type wrong struct {
		Photo multipart.FileHeader `json:"photo"`
	}

	defer func() {
		if cause := recover(); cause == nil || !strings.Contains(fmt.Sprint(cause), "*multipart.FileHeader") {
			t.Errorf("got %v", cause)
		}
	}()

	describeInput(reflect.TypeFor[wrong]())
}

func TestReadCall(t *testing.T) {
	read := func(contentType, body string) error {
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		r.Header.Set("Content-Type", contentType)

		var target call

		_, err := readCall(r, &target)

		return err
	}

	const form = "multipart/form-data; boundary=x"

	for _, body := range []string{"", "--x\r\nContent-Disposition: form-data; name=\"other\"\r\n\r\n{}\r\n--x--\r\n", "--x\r\nContent-Disposition: form-data; name=\"call\"\r\n\r\n{\r\n--x--\r\n"} {
		if read(form, body) == nil {
			t.Errorf("no error for %q", body)
		}
	}

	if err := read("", "{}"); err != nil {
		t.Error(err)
	}
}

func TestTheCompleteRequest(t *testing.T) {
	route := Action("POST", "/bytes", func(_ *Ctx[None], r *http.Request) (int64, error) { return r.ContentLength, nil })

	if input := route.describe().Input; input.Kind != "request" {
		t.Errorf("got %v", input)
	}

	send := func(call string, files ...string) (int, string) {
		var body strings.Builder

		form := multipart.NewWriter(&body)
		_ = form.WriteField(callPart, call)

		for _, file := range files {
			part, _ := form.CreateFormFile(filePart, "body")
			_, _ = io.WriteString(part, file)
		}

		_ = form.Close()

		request := httptest.NewRequest("POST", "/", strings.NewReader(body.String()))
		request.Header.Set("Content-Type", form.FormDataContentType())
		request.Header.Set("X-Tsugo-Action", "POST /bytes")

		recorder := httptest.NewRecorder()
		handler([]Route{route}, nil).ServeHTTP(recorder, request)

		return recorder.Code, recorder.Body.String()
	}

	const right = `{"request":{"method":"POST","url":"https://example.com/bytes"}}`

	if status, body := send(right, "\x00\xff"); status != 200 || body != "2" {
		t.Errorf("got %d %s", status, body)
	}

	wrong := map[string]func() (int, string){
		"has no body":              func() (int, string) { return send(right) },
		"did not send the request": func() (int, string) { return send(`{}`, "a") },
		"invalid method":           func() (int, string) { return send(`{"request":{"method":"A B","url":"/"}}`, "a") },
	}

	for want, run := range wrong {
		if status, body := run(); status != 500 || !strings.Contains(body, want) {
			t.Errorf("got %d %s, want %s", status, body, want)
		}
	}
}

func TestDescriptionFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "routes.json")

	if err := run([]string{"describe", file}, "", nil, nil, routes()[:2]); err != nil {
		t.Fatal(err)
	}

	text, _ := os.ReadFile(file)

	if !strings.Contains(string(text), `{"name":"POST /report","context":{"kind":"object","fields":[{"name":"user"`) {
		t.Error(string(text))
	}

	wrong := map[string]Route{
		"cannot be JSON":                  Action("GET", "/x", func(*Ctx[None], None) (chan int, error) { return nil, nil }),
		"must be a struct, or tsugo.None": Action("GET", "/x", func(*Ctx[None], string) (None, error) { return None{}, nil }),
		"the input is []uint8":            Action("GET", "/x", func(*Ctx[None], []byte) (None, error) { return None{}, nil }),
		"*http.Request must be a struct":  Action("GET", "/x", func(*Ctx[*http.Request], None) (None, error) { return None{}, nil }),
		`the json option "string" of "id"`: Action("GET", "/x", func(*Ctx[None], struct {
			In []struct {
				ID int `json:"id,string"`
			}
		}) (None, error) {
			return None{}, nil
		}),
		"Undefined validation function 'mim'": Action("GET", "/x", func(*Ctx[None], struct {
			ID int `validate:"mim=1"`
		}) (None, error) {
			return None{}, nil
		}),
	}

	for want, route := range wrong {
		if err := run([]string{"describe", file}, "", nil, nil, []Route{route}); err == nil || !strings.HasPrefix(err.Error(), "GET /x: ") || !strings.Contains(err.Error(), want) {
			t.Errorf("got %v, want %s", err, want)
		}
	}
}

func TestServeStopsWithItsParent(t *testing.T) {
	folder, err := os.MkdirTemp("", "ts")

	if err != nil {
		t.Fatal(err)
	}

	defer os.RemoveAll(folder)

	socket := filepath.Join(folder, "s")
	parent, end := io.Pipe()
	done := make(chan error, 1)

	go func() { done <- run(nil, socket, parent, nil, routes()) }()

	for range 500 {
		if _, err := os.Stat(socket); err == nil {
			break
		}

		time.Sleep(2 * time.Millisecond)
	}

	client := http.Client{Transport: &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) { return net.Dial("unix", socket) }}}
	request, _ := http.NewRequest("POST", "http://go/", strings.NewReader(`{}`))

	request.Header.Set("X-Tsugo-Action", "GET /nothing")

	response, err := client.Do(request)

	if err != nil || response.StatusCode != 204 {
		t.Fatal(response, err)
	}

	client.CloseIdleConnections()

	if err := serve(filepath.Join(folder, "no", "s"), parent, nil, nil); err == nil {
		t.Error("a folder that does not exist must be an error")
	}

	_ = end.Close()

	if err := <-done; err != nil {
		t.Error(err)
	}

	if _, err := os.Stat(socket); err == nil {
		t.Error("the socket is still there")
	}
}

func TestRunAlone(t *testing.T) {
	if err := run(nil, "", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "part of a tsugo app") {
		t.Error(err)
	}
}

func TestAnActionCannotSendItsContext(t *testing.T) {
	type values struct {
		Settings map[string]string `json:"settings"`
	}

	route := Action("GET", "/x", func(c *Ctx[values], _ None) (any, error) { return c, nil })
	result := route.run(context.Background(), call{Context: []byte(`{"settings":{"KEY":"secret"}}`), Input: []byte(`{}`)})

	if result.status != http.StatusInternalServerError || strings.Contains(fmt.Sprint(result.body), "secret") {
		t.Errorf("the answer is %d %v", result.status, result.body)
	}
}
