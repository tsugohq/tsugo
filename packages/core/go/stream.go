package tsugo

import (
	"bufio"
	"context"
	"io"
	"iter"
	"net/http"
	"strconv"
	"strings"
)

// Event is one event of an SSE answer.
type Event struct {
	// Name is "message" when the server gives no name.
	Name string

	Data string

	// ID is the last id that the server gave.
	ID string
}

// SSE has the events of an answer, while they arrive. The end of the loop also closes the connection.
//
//	events, err := c.HTTP.Post[tsugo.SSE]("https://api.example.com/chat", tsugo.Request{Body: in})
//
//	for event, err := range events {
//
// The second value is an error when the connection stops in the middle.
type SSE iter.Seq2[Event, error]

func readSSE(body io.ReadCloser) SSE {
	return func(yield func(Event, error) bool) {
		defer body.Close()

		var name, id string
		var data []string

		lines := lineReader{input: bufio.NewReader(body)}

		for isFirst := true; ; isFirst = false {
			line, err := lines.next()

			// The standard ignores an event without an empty line at its end.
			if err == io.EOF {
				return
			}

			if err != nil {
				yield(Event{}, err)

				return
			}

			if isFirst {
				line = strings.TrimPrefix(line, "\uFEFF")
			}

			if line == "" {
				event := Event{Name: name, Data: strings.Join(data, "\n"), ID: id}

				if name == "" {
					event.Name = "message"
				}

				if len(data) > 0 && !yield(event, nil) {
					return
				}

				name, data = "", nil

				continue
			}

			field, value, _ := strings.Cut(line, ":")
			value = strings.TrimPrefix(value, " ")

			switch {
			case field == "data":
				data = append(data, value)

			case field == "event":
				name = value

			case field == "id" && !strings.Contains(value, "\x00"):
				id = value
			}
		}
	}
}

// lineReader accepts the three ends of a line: "\n", "\r\n" and "\r". It never waits for the byte after a "\r".
type lineReader struct {
	input    *bufio.Reader
	afterCut bool
}

func (l *lineReader) next() (string, error) {
	var line strings.Builder

	for {
		char, err := l.input.ReadByte()

		if err != nil {
			return "", err
		}

		isSecond := l.afterCut && char == '\n'

		l.afterCut = char == '\r'

		switch {
		case isSecond:
			continue

		case char == '\n' || char == '\r':
			return line.String(), nil
		}

		line.WriteByte(char)
	}
}

// These headers are for one connection, and this answer goes through another one.
var connectionHeaders = []string{"Connection", "Content-Length", "Keep-Alive", "Proxy-Connection", "Transfer-Encoding", "Upgrade"}

// writeResponse sends each part of the body when it is ready.
func writeResponse(ctx context.Context, w http.ResponseWriter, result answer) {
	headers := w.Header()
	response := result.response

	// Without this, net/http writes its own values.
	headers["Date"] = nil
	headers["Content-Type"] = nil

	for name, values := range response.Header {
		headers[http.CanonicalHeaderKey(name)] = values
	}

	for _, name := range connectionHeaders {
		headers.Del(name)
	}

	for name := range headers {
		if strings.HasPrefix(name, "X-Tsugo-") {
			headers.Del(name)
		}
	}

	// This is the answer of another server, which must not write a cookie of the app. Only a request to the app has this header.
	if response.Request != nil && response.Request.Header.Get(callHeader) == "" {
		headers.Del("Set-Cookie")
	}

	headers.Set(responseHeader, "1")

	if result.flash != "" {
		headers.Set(flashHeader, result.flash)
	}

	if result.cookies != "" {
		headers.Set(cookiesHeader, result.cookies)
	}

	if result.reply != "" {
		headers.Set(replyHeader, result.reply)
	}

	status := response.StatusCode

	if status == 0 {
		status = http.StatusOK
	}

	if size, isKnown := sizeOf(response.Body); isKnown && status != http.StatusNoContent && status != http.StatusNotModified {
		headers.Set("Content-Length", strconv.Itoa(size))
	}

	w.WriteHeader(status)

	flusher := http.NewResponseController(w)

	_ = flusher.Flush()

	if response.Body == nil {
		return
	}

	defer response.Body.Close()

	// When the person leaves, this also stops the function that writes in an io.Pipe.
	defer context.AfterFunc(ctx, func() { _ = response.Body.Close() })()

	buffer := make([]byte, 32*1024)

	for {
		size, err := response.Body.Read(buffer)

		if size > 0 {
			if _, err := w.Write(buffer[:size]); err != nil {
				return
			}

			_ = flusher.Flush()
		}

		if err == io.EOF {
			return
		}

		if err != nil {
			// The browser must see that the answer is not complete.
			panic(http.ErrAbortHandler)
		}
	}
}
