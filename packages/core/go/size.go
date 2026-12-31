package tsugo

import (
	"bytes"
	"io"
	"net/http"
	"reflect"
	"slices"
	"strings"
)

// largestKnown is in bytes. The server keeps a copy of an answer with a size, one for each person, so a larger one goes in parts.
const largestKnown = 1 << 20

// closers are the types of io.NopCloser. They have no name outside of their package, and net/http finds them in the same way.
var closers = []reflect.Type{reflect.TypeOf(io.NopCloser(nil)), reflect.TypeOf(io.NopCloser(bytes.NewReader(nil)))}

// sizeOf knows only a body that is complete in the memory. It does not use the header or the ContentLength of the answer:
// they can be of another server, whose body the function changed.
func sizeOf(body io.Reader) (size int, isKnown bool) {
	if body == nil || body == http.NoBody {
		return 0, true
	}

	if value := reflect.ValueOf(body); slices.Contains(closers, value.Type()) {
		body, _ = value.Field(0).Interface().(io.Reader)
	}

	switch reader := body.(type) {
	case *bytes.Reader:
		size = reader.Len()

	case *bytes.Buffer:
		size = reader.Len()

	case *strings.Reader:
		size = reader.Len()

	default:
		return 0, false
	}

	return size, size <= largestKnown
}
