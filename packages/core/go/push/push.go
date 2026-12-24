// Package push sends push notifications from a Go action to the devices of the app.
// The browser part is the npm package @tsugo/push-notifications.
package push

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Device is where a browser receives its messages. The browser makes it, and the app saves it.
type Device struct {
	Endpoint string `json:"endpoint" validate:"required"`
	Keys     Keys   `json:"keys"`
}

// Keys are the ones of the browser. Only it can read the message.
type Keys struct {
	P256dh string `json:"p256dh" validate:"required"`
	Auth   string `json:"auth" validate:"required"`
}

// PushDevice makes a Device a Target.
func (d Device) PushDevice() Device { return d }

// Target is a Device, or a struct of the app with a Device in it:
//
//	type Row struct {
//		push.Device
//		ID int
//	}
type Target interface{ PushDevice() Device }

// Message is what the person sees.
type Message struct {
	Title string `json:"title"`
	Body  string `json:"body,omitempty"`

	// URL is the page that a touch opens: /orders/7.
	URL string `json:"url,omitempty"`

	// Badge is the number on the icon of the app: new(3). 0 removes it, and nil does not change it.
	Badge *int `json:"badge,omitempty"`

	// Tag: a new message replaces the one with the same tag.
	Tag string `json:"tag,omitempty"`

	// TTL: a device that is off for more time does not get the message. The default is one day.
	TTL time.Duration `json:"-"`

	// Urgency is "very-low", "low", "normal" or "high". The default is "high", which arrives at once.
	Urgency string `json:"-"`
}

// Result says what happened with each device.
type Result[T Target] struct {
	Sent []T

	// Gone has the devices that removed the app or turned the messages off. Delete them.
	Gone []T

	// Failed has the ones that can work later, for example after an error in the network.
	Failed []Failure[T]
}

// Failure is a device that did not get the message.
type Failure[T Target] struct {
	Device T
	Err    error
}

const (
	timeout = 10 * time.Second

	// lanes is how many requests go at the same time.
	lanes = 50
)

var errGone = errors.New("the device is gone")

var client = &http.Client{
	Timeout:       timeout,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// Send sends a message to many devices. A device that fails does not stop the others.
// It reads PUSH_PRIVATE_KEY and PUSH_CONTACT. The error is only for a wrong key or message.
func Send[T Target](ctx context.Context, devices []T, message Message) (Result[T], error) {
	var result Result[T]

	signer, err := newSigner(os.Getenv("PUSH_PRIVATE_KEY"), os.Getenv("PUSH_CONTACT"))

	if err != nil {
		return result, err
	}

	text, err := json.Marshal(message)

	if err != nil {
		return result, err
	}

	if len(text) > largest {
		return result, fmt.Errorf("push: the message is too large: %d bytes, and the limit is %d", len(text), largest)
	}

	if message.TTL == 0 {
		message.TTL = 24 * time.Hour
	}

	if message.Urgency == "" {
		message.Urgency = "high"
	}

	var (
		wait  sync.WaitGroup
		mutex sync.Mutex
		free  = make(chan struct{}, lanes)
	)

	for _, device := range devices {
		free <- struct{}{}

		wait.Go(func() {
			defer func() { <-free }()

			err := sendOne(ctx, signer, device.PushDevice(), text, message)

			mutex.Lock()
			defer mutex.Unlock()

			switch {
			case err == nil:
				result.Sent = append(result.Sent, device)
			case errors.Is(err, errGone):
				result.Gone = append(result.Gone, device)
			default:
				result.Failed = append(result.Failed, Failure[T]{Device: device, Err: err})
			}
		})
	}

	wait.Wait()

	return result, nil
}

func sendOne(ctx context.Context, signer *signer, device Device, text []byte, message Message) error {
	origin, err := originOf(device.Endpoint)

	if err != nil {
		return err
	}

	body, err := encrypt(text, device.Keys, nil, nil)

	if err != nil {
		return err
	}

	authorization, err := signer.authorize(origin)

	if err != nil {
		return err
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodPost, device.Endpoint, bytes.NewReader(body))

	if err != nil {
		return err
	}

	request.Header.Set("Authorization", authorization)
	request.Header.Set("Content-Encoding", "aes128gcm")
	request.Header.Set("Content-Type", "application/octet-stream")
	request.Header.Set("TTL", strconv.Itoa(int(message.TTL.Seconds())))
	request.Header.Set("Urgency", message.Urgency)

	response, err := client.Do(request)

	if err != nil {
		return err
	}

	defer response.Body.Close()

	switch {
	case response.StatusCode >= 200 && response.StatusCode < 300:
		return nil
	case response.StatusCode == http.StatusNotFound, response.StatusCode == http.StatusGone:
		return errGone
	}

	reason, _ := io.ReadAll(io.LimitReader(response.Body, 200))

	return fmt.Errorf("push: the service answered %d: %s", response.StatusCode, reason)
}

var (
	domain  = regexp.MustCompile(`\.[a-z][a-z\d-]*$`)
	private = regexp.MustCompile(`\.(local|localhost|internal)$`)
)

// originOf also checks the address: it comes from a browser, and must not bring this server to a private network.
func originOf(endpoint string) (string, error) {
	address, err := url.Parse(endpoint)

	if err != nil {
		return "", errors.New("push: the address of the device is not correct")
	}

	host := strings.ToLower(address.Host)

	if address.Scheme != "https" || !domain.MatchString(host) || private.MatchString(host) {
		return "", errors.New("push: the address of the device is not one of a push service")
	}

	return "https://" + host, nil
}
