package room

import (
	"sync"

	"go.tsugo.dev/sdk"
)

type WsContext struct {
	User struct {
		Email string `json:"email"`
	} `json:"user"`
}

// The people in the room. Go runs the connections at the same time, so the list needs a lock.
var (
	lock   sync.Mutex
	people = map[*tsugo.Connection]bool{}
)

// Ws opens a WebSocket at /room/ws. app/hooks/room.ts runs before it, so each person here is signed in.
func Ws(c *tsugo.Ctx[WsContext], _ tsugo.None) (*tsugo.Socket, error) {
	email := c.Values.User.Email

	return tsugo.NewSocket(func(conn *tsugo.Connection) tsugo.Handlers {
		lock.Lock()

		people[conn] = true

		lock.Unlock()

		return tsugo.Handlers{
			Message: func(message tsugo.Message) error {
				sendAll(email + ": " + message.Text)

				return nil
			},

			Close: func() {
				lock.Lock()

				defer lock.Unlock()

				delete(people, conn)
			},
		}
	}), nil
}

func sendAll(text string) {
	lock.Lock()

	defer lock.Unlock()

	// An error only says that this person left, and Close removes them.
	for person := range people {
		_ = person.Send(tsugo.Message{Text: text})
	}
}
