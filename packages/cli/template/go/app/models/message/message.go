// Package message keeps the messages. Only for the example: the memory is empty after a restart. In your app, use a database.
package message

import (
	"slices"
	"sync"
)

type Message struct {
	ID   int    `json:"id"`
	Text string `json:"text"`
}

var (
	mu       sync.Mutex
	messages = []Message{}
)

// List gives the last message first.
func List() []Message {
	mu.Lock()
	defer mu.Unlock()

	last := slices.Clone(messages)
	slices.Reverse(last)

	return last
}

func Create(text string) {
	mu.Lock()
	defer mu.Unlock()

	messages = append(messages, Message{ID: len(messages) + 1, Text: text})
}
