package tsugo

import (
	"context"
	"errors"
	"io"
	"net/http"
	"reflect"
)

// requestType is the input of an action that reads the request itself, as *http.Response is the complete answer.
var requestType = reflect.TypeFor[*http.Request]()

// incoming is the request of the browser. Its body comes as the only file of the call.
type incoming struct {
	Method  string            `json:"method"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`

	body io.ReadCloser
	size int64
}

// open gives the body its file. The function closes it, also when the action did not read it.
func (i *incoming) open(call *call) (closeBody func(), err error) {
	if len(call.files) != 1 {
		return nil, errors.New("the call of the app has no body")
	}

	file, err := call.files[0].Open()

	if err != nil {
		return nil, err
	}

	i.body, i.size = file, call.files[0].Size

	return func() { _ = file.Close() }, nil
}

func (i *incoming) request(ctx context.Context) (*http.Request, error) {
	if i == nil {
		return nil, errors.New("the app did not send the request: build it again")
	}

	request, err := http.NewRequestWithContext(ctx, i.Method, i.URL, i.body)

	if err != nil {
		return nil, err
	}

	for name, value := range i.Headers {
		request.Header.Set(name, value)
	}

	request.ContentLength = i.size

	// With zero and another body, a client of net/http thinks that nobody knows the size.
	if i.size == 0 {
		request.Body = http.NoBody
	}

	return request, nil
}
