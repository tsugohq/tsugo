package tsugo

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"runtime/debug"
	"sync"
)

// upgradeHeader is in the request when the browser asks for a WebSocket.
const upgradeHeader = "Upgrade"

// maxWaiting is for the messages that wait for a slow function, in bytes.
const maxWaiting = 16 << 20

// Message is what goes through a WebSocket: bytes when Bytes is not nil, and text for all the others.
type Message struct {
	Text  string
	Bytes []byte
}

// Handlers has what runs after the connection opened. The two functions are optional, and never run at the same time.
type Handlers struct {
	// Message gets each message, one after the other. An error closes the connection, and goes to the log.
	Message func(message Message) error

	// Close runs one time, when the connection ended, from one side or the other. The Ctx of the action already ended too.
	Close func()
}

// Socket is the answer of an action that keeps the connection open. NewSocket makes it.
type Socket struct {
	open func(conn *Connection) Handlers
}

// NewSocket gives the answer of an action that is a WebSocket. The function runs one time for each connection, after the
// hooks and the action, so its variables belong to one browser:
//
//	func Echo(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*tsugo.Socket, error) {
//		return tsugo.NewSocket(func(conn *tsugo.Connection) tsugo.Handlers {
//			return tsugo.Handlers{Message: conn.Send}
//		}), nil
//	}
//
// The Ctx of the action lives as long as the connection.
func NewSocket(open func(conn *Connection) Handlers) *Socket {
	return &Socket{open: open}
}

// Connection is one WebSocket. All the goroutines can use it.
type Connection struct {
	writing sync.Mutex
	stream  net.Conn
	isOver  bool
}

// Send sends one message. The error is net.ErrClosed when the connection ended, so a goroutine can stop.
func (c *Connection) Send(message Message) error {
	if message.Bytes != nil {
		return c.write(frameBytes, message.Bytes)
	}

	return c.write(frameText, []byte(message.Text))
}

// Close ends the connection. The code 0 is the usual end, and an app can use the numbers from 4000 to 4999.
func (c *Connection) Close(code int, reason string) {
	_ = c.write(frameClose, append(binary.BigEndian.AppendUint16(nil, uint16(code)), reason...))

	c.finish()
}

func (c *Connection) finish() {
	c.writing.Lock()

	defer c.writing.Unlock()

	c.isOver = true
}

func (c *Connection) hasEnded() bool {
	c.writing.Lock()

	defer c.writing.Unlock()

	return c.isOver
}

// The other half is src/bridge/socket.ts. A frame has one byte for its kind, four for the length, and then the data.
const (
	frameOpen = iota
	frameText
	frameBytes
	frameClose
	frameError
)

func (c *Connection) write(kind byte, data []byte) error {
	c.writing.Lock()

	defer c.writing.Unlock()

	if c.isOver {
		return net.ErrClosed
	}

	if err := writeFrame(c.stream, kind, data); err != nil {
		c.isOver = true

		return net.ErrClosed
	}

	return nil
}

func writeFrame(output io.Writer, kind byte, data []byte) error {
	head := binary.BigEndian.AppendUint32([]byte{kind}, uint32(len(data)))
	frame := net.Buffers{head, data}

	_, err := frame.WriteTo(output)

	return err
}

func readFrame(input io.Reader) (kind byte, data []byte, err error) {
	var head [5]byte

	if _, err := io.ReadFull(input, head[:]); err != nil {
		return 0, nil, err
	}

	data = make([]byte, binary.BigEndian.Uint32(head[1:]))

	_, err = io.ReadFull(input, data)

	return head[0], data, err
}

// inbox keeps the messages until the function can take them. So this program always reads, and sees when the browser leaves.
type inbox struct {
	lock    sync.Mutex
	changed chan struct{}

	messages []Message
	size     int
	isClosed bool
}

func newInbox() *inbox { return &inbox{changed: make(chan struct{}, 1)} }

func (i *inbox) wake() {
	select {
	case i.changed <- struct{}{}:
	default:
	}
}

// add gives false when too much waits.
func (i *inbox) add(message Message) bool {
	i.lock.Lock()

	defer i.lock.Unlock()

	i.size += len(message.Text) + len(message.Bytes)

	if i.size > maxWaiting {
		return false
	}

	i.messages = append(i.messages, message)
	i.wake()

	return true
}

func (i *inbox) close() {
	i.lock.Lock()

	defer i.lock.Unlock()

	i.isClosed = true
	i.wake()
}

// next waits for a message. It gives false after the last one.
func (i *inbox) next() (Message, bool) {
	for {
		i.lock.Lock()

		if len(i.messages) > 0 {
			message := i.messages[0]

			i.messages[0] = Message{}
			i.messages = i.messages[1:]
			i.size -= len(message.Text) + len(message.Bytes)
			i.lock.Unlock()

			return message, true
		}

		isClosed := i.isClosed

		i.lock.Unlock()

		if isClosed {
			return Message{}, false
		}

		<-i.changed
	}
}

// writeSocket takes the connection of this request, and gives it to the function until the browser leaves.
func writeSocket(cancel context.CancelFunc, w http.ResponseWriter, result answer) {
	stream, buffer, err := http.NewResponseController(w).Hijack()

	if err != nil {
		panic(err)
	}

	defer stream.Close()

	headers := http.Header{"Connection": {"Upgrade"}, upgradeHeader: {"tsugo"}}

	for name, value := range map[string]string{flashHeader: result.flash, cookiesHeader: result.cookies, replyHeader: result.reply} {
		if value != "" {
			headers.Set(name, value)
		}
	}

	_, _ = io.WriteString(stream, "HTTP/1.1 101 Switching Protocols\r\n")
	_ = headers.Write(stream)
	_, _ = io.WriteString(stream, "\r\n")

	// The hooks after the action can still refuse the connection, and then this frame never comes.
	if kind, _, err := readFrame(buffer); err != nil || kind != frameOpen {
		return
	}

	result.socket.serve(cancel, &Connection{stream: stream}, buffer.Reader)
}

func (s *Socket) serve(cancel context.CancelFunc, conn *Connection, input io.Reader) {
	waiting := newInbox()

	go func() {
		defer waiting.close()
		defer cancel()
		defer conn.finish()

		conn.read(input, waiting)
	}()

	// After an error, the browser gets the end, and the messages that already came do nothing.
	run := func(work func() error) (ok bool) {
		err := caught(work)

		if err == nil || conn.hasEnded() && isEnd(err) {
			return true
		}

		conn.fail(err)

		return false
	}

	var handlers Handlers

	ok := run(func() error {
		handlers = s.open(conn)

		return nil
	})

	for {
		message, isMore := waiting.next()

		if !isMore {
			break
		}

		if ok && handlers.Message != nil {
			ok = run(func() error { return handlers.Message(message) })
		}
	}

	if handlers.Close == nil {
		return
	}

	run(func() error {
		handlers.Close()

		return nil
	})
}

// read gives each frame to the inbox, until the browser leaves or the app stops.
func (c *Connection) read(input io.Reader, waiting *inbox) {
	isFull := false

	for {
		kind, data, err := readFrame(input)

		if err != nil || kind == frameClose {
			return
		}

		message := Message{Bytes: data}

		if kind == frameText {
			message = Message{Text: string(data)}
		}

		if !isFull && !waiting.add(message) {
			isFull = true

			c.fail(fmt.Errorf("the messages arrive faster than the function takes them, and %d MB wait", maxWaiting>>20))
		}
	}
}

// fail sends the error to the TypeScript process, which writes it in the log and closes the connection.
// Its frame goes also after the end, because the "Close" of the app can fail too.
func (c *Connection) fail(err error) {
	c.writing.Lock()

	defer c.writing.Unlock()

	_ = writeFrame(c.stream, frameError, []byte(err.Error()))

	c.isOver = true
}

// isEnd is for the errors that only say that the browser left.
func isEnd(err error) bool {
	return errors.Is(err, net.ErrClosed) || errors.Is(err, context.Canceled)
}

func caught(work func() error) (err error) {
	defer func() {
		if cause := recover(); cause != nil {
			err = fmt.Errorf("panic: %v\n%s", cause, debug.Stack())
		}
	}()

	return work()
}
