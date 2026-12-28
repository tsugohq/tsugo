package tsugo

import (
	"encoding/base64"
	"encoding/json/v2"
	"fmt"
	"net/http"
)

const replyHeader = "X-Tsugo-Reply"

// Response changes the answer for the value that the function returns:
//
//	c.Response.Status = http.StatusCreated
//	c.Response.Header.Set("X-Total", "42")
type Response struct {
	// Status is 200 when it is zero, or 204 for None.
	Status int

	Header http.Header
}

// The values can have letters that a header does not accept, so TypeScript gets them in base64.
func (r *Response) header() (string, error) {
	if r.Status == 0 && len(r.Header) == 0 {
		return "", nil
	}

	if r.Status != 0 && (r.Status < 200 || r.Status > 599) {
		return "", fmt.Errorf("c.Response.Status is %d. It must be a number from 200 to 599", r.Status)
	}

	text, err := json.Marshal(struct {
		Status int         `json:"status,omitzero"`
		Header http.Header `json:"header,omitempty"`
	}{r.Status, r.Header})

	if err != nil {
		return "", err
	}

	return base64.StdEncoding.EncodeToString(text), nil
}
