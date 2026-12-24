package tsugo

import (
	"encoding/json/v2"
	"net/url"
)

const flashHeader = "X-Tsugo-Flash"

// Flash keeps messages for the next page, which shows them one time.
type Flash struct{ messages messages }

type messages struct {
	Notice  string `json:"notice,omitzero"`
	Warning string `json:"warning,omitzero"`
	Error   string `json:"error,omitzero"`
}

// Notice is for good news: c.Flash.Notice("Order saved").
func (f *Flash) Notice(text string) { f.messages.Notice = text }

// Warning is for something that the person must know.
func (f *Flash) Warning(text string) { f.messages.Warning = text }

// Error is for something that did not work.
func (f *Flash) Error(text string) { f.messages.Error = text }

// A header accepts only ASCII, so the text is in the format of an address.
func (f *Flash) header() string {
	if f.messages == (messages{}) {
		return ""
	}

	text, err := json.Marshal(f.messages)

	if err != nil {
		return ""
	}

	return url.PathEscape(string(text))
}
