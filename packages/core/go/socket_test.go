package tsugo

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// peer is the TypeScript half of a connection.
type peer struct {
	*testing.T
	net.Conn

	input  *bufio.Reader
	status string
}

// connect asks for the WebSocket of a function, and reads the headers of the answer.
func connect(t *testing.T, run func(*Ctx[None], None) (*Socket, error)) *peer {
	t.Helper()

	server := httptest.NewServer(handler([]Route{Action("GET", "/ws", run)}, nil))

	t.Cleanup(server.Close)

	stream, err := net.Dial("tcp", server.Listener.Addr().String())

	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = stream.Close() })

	_ = stream.SetDeadline(time.Now().Add(10 * time.Second))
	_, _ = io.WriteString(stream, "POST / HTTP/1.1\r\nHost: go\r\nX-Tsugo-Action: GET /ws\r\nConnection: Upgrade\r\nUpgrade: tsugo\r\nContent-Length: 2\r\n\r\n{}")

	input := bufio.NewReader(stream)
	head := ""

	for !strings.HasSuffix(head, "\r\n\r\n") {
		line, err := input.ReadString('\n')

		if err != nil {
			t.Fatal(head, err)
		}

		head += line
	}

	return &peer{T: t, Conn: stream, input: input, status: head}
}

func (p *peer) put(kind byte, data string) {
	p.Helper()

	if err := writeFrame(p.Conn, kind, []byte(data)); err != nil {
		p.Fatal(err)
	}
}

func (p *peer) want(kind byte, text string) {
	p.Helper()

	got, data, err := readFrame(p.input)

	if err != nil || got != kind || !strings.HasPrefix(string(data), text) {
		p.Fatalf("got %d %.60q %v, want %d %q", got, data, err, kind, text)
	}
}

// end says that the browser left, and waits until Go closes the connection.
func (p *peer) end() {
	p.Helper()
	p.put(frameClose, "")

	if _, _, err := readFrame(p.input); err != io.EOF {
		p.Fatalf("the connection did not end: %v", err)
	}
}

func TestSocketSendsAndReceives(t *testing.T) {
	calls := make(chan string, 9)

	p := connect(t, func(c *Ctx[None], _ None) (*Socket, error) {
		c.Response.Header.Set("X-Room", "one")
		c.Cookies.Set("a", "1")
		c.Flash.Notice("Hello")

		return NewSocket(func(conn *Connection) Handlers {
			count := 0

			_ = conn.Send(Message{Text: "welcome"})

			return Handlers{
				Message: func(message Message) error {
					count++

					slices.Reverse(message.Bytes)

					return conn.Send(message)
				},

				Close: func() { calls <- fmt.Sprint(count, c.Err(), conn.Send(Message{})) },
			}
		}), nil
	})

	if !strings.HasPrefix(p.status, "HTTP/1.1 101 ") || !strings.Contains(p.status, replyHeader) || !strings.Contains(p.status, cookiesHeader) || !strings.Contains(p.status, flashHeader) {
		t.Fatal(p.status)
	}

	p.put(frameOpen, "")
	p.want(frameText, "welcome")
	p.put(frameText, "olá")
	p.want(frameText, "olá")
	p.put(frameBytes, "abc")
	p.want(frameBytes, "cba")
	p.put(frameBytes, "")
	p.want(frameBytes, "")
	p.end()

	if want := fmt.Sprint(3, context.Canceled, net.ErrClosed); len(calls) != 1 || <-calls != want {
		t.Fatal(want)
	}
}

func TestSocketDoesNotOpenWhenAHookRefusesIt(t *testing.T) {
	ended := make(chan struct{})

	p := connect(t, func(c *Ctx[None], _ None) (*Socket, error) {
		context.AfterFunc(c, func() { close(ended) })

		return NewSocket(func(*Connection) Handlers {
			t.Error("it opened")

			return Handlers{}
		}), nil
	})

	_ = p.Close()

	select {
	case <-ended:
	case <-time.After(5 * time.Second):
		t.Fatal("the context did not end")
	}
}

func TestSocketCloses(t *testing.T) {
	after := make(chan error, 1)

	p := connect(t, func(*Ctx[None], None) (*Socket, error) {
		return NewSocket(func(conn *Connection) Handlers {
			return Handlers{Message: func(Message) error {
				conn.Close(4001, "the end")

				err := conn.Send(Message{Text: "late"})

				after <- err

				// The end is not an error for the log.
				return err
			}}
		}), nil
	})

	p.put(frameOpen, "")
	p.put(frameText, "a")
	p.want(frameClose, string(binary.BigEndian.AppendUint16(nil, 4001))+"the end")
	p.end()

	if err := <-after; err != net.ErrClosed {
		t.Fatal(err)
	}
}

func TestSocketErrors(t *testing.T) {
	cases := map[string]struct {
		open func(*Connection) Handlers
		want string
	}{
		"open": {func(*Connection) Handlers { panic("broken open") }, "panic: broken open"},
		"message": {func(*Connection) Handlers {
			return Handlers{Message: func(Message) error { return errors.New("broken") }}
		}, "broken"},
		"panic": {func(*Connection) Handlers { return Handlers{Message: func(Message) error { panic("no") }} }, "panic: no"},
	}

	for name, one := range cases {
		t.Run(name, func(t *testing.T) {
			p := connect(t, func(*Ctx[None], None) (*Socket, error) { return NewSocket(one.open), nil })

			p.put(frameOpen, "")
			p.put(frameText, "1")
			p.put(frameText, "2")
			p.want(frameError, one.want)
			p.end()
		})
	}

	t.Run("close", func(t *testing.T) {
		p := connect(t, func(*Ctx[None], None) (*Socket, error) {
			return NewSocket(func(*Connection) Handlers { return Handlers{Close: func() { panic("in close") }} }), nil
		})

		p.put(frameOpen, "")
		p.put(frameClose, "")
		p.want(frameError, "panic: in close")
	})
}

func TestSocketEndsASlowFunctionWhenTheBrowserLeaves(t *testing.T) {
	got := make(chan string, 9)
	started := make(chan struct{})

	p := connect(t, func(c *Ctx[None], _ None) (*Socket, error) {
		return NewSocket(func(*Connection) Handlers {
			return Handlers{Message: func(message Message) error {
				got <- message.Text

				if message.Text == "first" {
					close(started)
					<-c.Done()
				}

				return c.Err()
			}}
		}), nil
	})

	p.put(frameOpen, "")
	p.put(frameText, "first")

	<-started

	// It arrived before the end, so the function still gets it.
	p.put(frameText, "last")
	p.end()

	if len(got) != 2 || <-got != "first" || <-got != "last" {
		t.Fatal("a message is missing")
	}
}

func TestSocketLimitsWhatWaits(t *testing.T) {
	p := connect(t, func(c *Ctx[None], _ None) (*Socket, error) {
		return NewSocket(func(*Connection) Handlers {
			return Handlers{Message: func(Message) error {
				<-c.Done()

				return nil
			}}
		}), nil
	})

	p.put(frameOpen, "")

	for range 19 {
		p.put(frameBytes, strings.Repeat("x", 1<<20))
	}

	p.want(frameError, "the messages arrive faster")
	p.end()
}

func TestSocketNeedsAnUpgradeAndAValue(t *testing.T) {
	ask := func(run func(*Ctx[None], None) (*Socket, error)) *httptest.ResponseRecorder {
		request := httptest.NewRequest("POST", "/", strings.NewReader("{}"))
		answer := httptest.NewRecorder()

		request.Header.Set("X-Tsugo-Action", "GET /ws")
		handler([]Route{Action("GET", "/ws", run)}, nil).ServeHTTP(answer, request)

		return answer
	}

	open := func(*Connection) Handlers { return Handlers{} }

	if got := ask(func(*Ctx[None], None) (*Socket, error) { return NewSocket(open), nil }); got.Code != http.StatusUpgradeRequired {
		t.Fatal(got)
	}

	if got := ask(func(*Ctx[None], None) (*Socket, error) { return nil, nil }); got.Code != 500 || !strings.Contains(got.Body.String(), "no *tsugo.Socket") {
		t.Fatal(got)
	}

	if got := Action("GET", "/ws", func(*Ctx[None], None) (*Socket, error) { return nil, nil }).describe().Output.Kind; got != "never" {
		t.Fatal(got)
	}
}
