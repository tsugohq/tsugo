package tsugo

import (
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"
)

const (
	cookiesHeader = "X-Tsugo-Cookies"
	cookieHeader  = "X-Tsugo-Cookie"
)

// Cookies has the cookies of the browser. The session is not here, because only TypeScript has it.
//
//	c.Cookies.Set("theme", "dark")
//	c.Cookies.Encrypted.Set("cart", cart, tsugo.CookieOptions{MaxAge: time.Hour})
//	c.Cookies.Permanent.Signed.Set("device", id)
//
//	cart, ok := c.Cookies.Encrypted.Get[Cart]("cart")
type Cookies struct {
	// Signed values can be read in the browser, but not changed.
	Signed SealedCookies

	// Encrypted values cannot be read or changed in the browser.
	Encrypted SealedCookies

	// Permanent is for 400 days, the longest time that a browser accepts.
	Permanent PermanentCookies

	jar *jar
}

// SealedCookies keeps values of any type, with a proof that nobody changed them.
type SealedCookies struct {
	kind string
	jar  *jar
}

// PermanentCookies writes cookies that stay when the browser closes.
type PermanentCookies struct {
	Signed    PermanentSealed
	Encrypted PermanentSealed

	jar *jar
}

// PermanentSealed is Signed or Encrypted, for 400 days.
type PermanentSealed struct {
	kind string
	jar  *jar
}

// CookieOptions says who gets a cookie, and for how long. The zero value is a safe cookie for this browser session.
type CookieOptions struct {
	MaxAge  time.Duration
	Expires time.Time

	// Path is "/" when it is empty.
	Path string

	// Domain "all" is for the site and its subdomains. When it is empty, only this host gets the cookie.
	Domain string

	// HTTPOnly is true when it is nil. With new(false), the JavaScript of the page can read the cookie.
	HTTPOnly *bool

	// Secure is true when it is nil and the app has https.
	Secure *bool

	// SameSite is Lax when it is zero.
	SameSite http.SameSite
}

// jar has the values of one request, and its changes. TypeScript makes the cookies from them.
type jar struct {
	values  map[string]string
	written map[string]jsontext.Value
	changes []cookieChange
	err     error

	// open asks TypeScript for the content of a sealed cookie, because the key is there.
	open func(kind, name string) (jsontext.Value, error)
}

type cookieChange struct {
	Name        string         `json:"name"`
	Value       jsontext.Value `json:"value,omitzero"`
	Kind        string         `json:"kind,omitzero"`
	IsPermanent bool           `json:"isPermanent,omitzero"`
	Options     *cookieValues  `json:"options,omitzero"`
}

type cookieValues struct {
	MaxAge   *float64 `json:"maxAge,omitzero"`
	Expires  string   `json:"expires,omitzero"`
	Path     string   `json:"path,omitzero"`
	Domain   string   `json:"domain,omitzero"`
	HTTPOnly *bool    `json:"httpOnly,omitzero"`
	Secure   *bool    `json:"secure,omitzero"`
	SameSite string   `json:"sameSite,omitzero"`
}

func newCookies(values map[string]string, open func(kind, name string) (jsontext.Value, error)) Cookies {
	shared := &jar{values: values, open: open}

	return Cookies{
		jar:       shared,
		Signed:    SealedCookies{kind: "signed", jar: shared},
		Encrypted: SealedCookies{kind: "encrypted", jar: shared},
		Permanent: PermanentCookies{
			jar:       shared,
			Signed:    PermanentSealed{kind: "signed", jar: shared},
			Encrypted: PermanentSealed{kind: "encrypted", jar: shared},
		},
	}
}

// Get gives the text of a cookie, and false if there is none.
func (c *Cookies) Get(name string) (string, bool) {
	value, ok := own(&c.jar).values[name]

	return value, ok
}

// Set writes a cookie. The browser gets it with the answer.
func (c *Cookies) Set(name, value string, options ...CookieOptions) {
	own(&c.jar).setText(name, value, false, options)
}

// Delete removes a cookie. Use the same Path and Domain that Set had.
func (c *Cookies) Delete(name string, options ...CookieOptions) {
	j := own(&c.jar)

	j.forget(name)

	j.changes = append(j.changes, cookieChange{Name: name, Options: valuesOf(options)})
}

// Get gives the value of a cookie. It gives false if there is none, if it is too old, if somebody changed it, or if T is another type.
func (s *SealedCookies) Get[T any](name string) (value T, ok bool) {
	j := own(&s.jar)
	text, isWritten := j.written[s.kind+" "+name]

	if !isWritten {
		// TypeScript knows only the cookies of the request, and not the changes of this action.
		if _, exists := j.values[name]; !exists || j.open == nil || j.hasChanged(name) {
			return value, false
		}

		found, err := j.open(s.kind, name)

		// The answer of the action must not come from a value that is missing only because of a problem here.
		if err != nil && j.err == nil {
			j.err = err
		}

		text = found
	}

	if text == nil || json.Unmarshal(text, &value) != nil {
		var zero T

		return zero, false
	}

	return value, true
}

// Set writes a cookie with any value that JSON can keep.
func (s *SealedCookies) Set(name string, value any, options ...CookieOptions) {
	own(&s.jar).setSealed(s.kind, name, value, false, options)
}

// Set writes a cookie for 400 days.
func (p *PermanentCookies) Set(name, value string, options ...CookieOptions) {
	own(&p.jar).setText(name, value, true, options)
}

// Set writes a cookie for 400 days, with any value that JSON can keep.
func (p *PermanentSealed) Set(name string, value any, options ...CookieOptions) {
	own(&p.jar).setSealed(p.kind, name, value, true, options)
}

// own makes the jar of an empty Ctx, so that a test of an action works without an app.
func own(place **jar) *jar {
	if *place == nil {
		*place = &jar{}
	}

	return *place
}

func (j *jar) setText(name, value string, isPermanent bool, options []CookieOptions) {
	text, err := jsontext.AppendQuote(nil, value)

	if err != nil {
		j.fail(name, err)

		return
	}

	j.keep(name, value)
	j.changes = append(j.changes, cookieChange{Name: name, Value: text, IsPermanent: isPermanent, Options: valuesOf(options)})
}

func (j *jar) setSealed(kind, name string, value any, isPermanent bool, options []CookieOptions) {
	text, err := json.Marshal(value)

	if err != nil {
		j.fail(name, err)

		return
	}

	j.keep(name, "")

	if j.written == nil {
		j.written = map[string]jsontext.Value{}
	}

	j.written[kind+" "+name] = text
	j.changes = append(j.changes, cookieChange{Name: name, Value: text, Kind: kind, IsPermanent: isPermanent, Options: valuesOf(options)})
}

func (j *jar) keep(name, value string) {
	if j.values == nil {
		j.values = map[string]string{}
	}

	j.forget(name)

	j.values[name] = value
}

func (j *jar) forget(name string) {
	delete(j.values, name)
	delete(j.written, "signed "+name)
	delete(j.written, "encrypted "+name)
}

func (j *jar) hasChanged(name string) bool {
	return slices.ContainsFunc(j.changes, func(change cookieChange) bool { return change.Name == name })
}

func (j *jar) fail(name string, err error) {
	if j.err == nil {
		j.err = fmt.Errorf("the cookie %q: %w", name, err)
	}
}

func (j *jar) header() (string, error) {
	if j.err != nil || len(j.changes) == 0 {
		return "", j.err
	}

	text, err := json.Marshal(j.changes)

	return base64.StdEncoding.EncodeToString(text), err
}

func valuesOf(options []CookieOptions) *cookieValues {
	if len(options) == 0 {
		return nil
	}

	o := options[0]
	values := &cookieValues{Path: o.Path, Domain: o.Domain, HTTPOnly: o.HTTPOnly, Secure: o.Secure}

	if o.MaxAge != 0 {
		values.MaxAge = new(o.MaxAge.Seconds())
	}

	if !o.Expires.IsZero() {
		values.Expires = o.Expires.UTC().Format(time.RFC3339)
	}

	switch o.SameSite {
	case http.SameSiteLaxMode:
		values.SameSite = "lax"

	case http.SameSiteStrictMode:
		values.SameSite = "strict"

	case http.SameSiteNoneMode:
		values.SameSite = "none"
	}

	return values
}

// openerOf asks the TypeScript process for the content of one cookie.
func openerOf(ctx context.Context, client *http.Client, call string) func(kind, name string) (jsontext.Value, error) {
	return func(kind, name string) (jsontext.Value, error) {
		if client == nil {
			return nil, nil
		}

		request, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://app/", strings.NewReader(name))

		if err != nil {
			return nil, err
		}

		request.Header.Set(callHeader, call)
		request.Header.Set(cookieHeader, kind)

		response, err := client.Do(request)

		if err != nil {
			return nil, err
		}

		defer response.Body.Close()

		text, err := io.ReadAll(response.Body)

		if err != nil || response.StatusCode == http.StatusNotFound {
			return nil, err
		}

		if response.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("the app gave no answer for the cookie %q", name)
		}

		return text, nil
	}
}
