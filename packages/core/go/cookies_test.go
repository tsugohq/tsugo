package tsugo

import (
	"context"
	"encoding/base64"
	"encoding/json/v2"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

type cart struct {
	Items []int `json:"items"`
}

// sent gives the changes that TypeScript receives.
func sent(t *testing.T, c *Cookies) string {
	t.Helper()

	header, err := c.jar.header()

	if err != nil {
		t.Fatal(err)
	}

	text, err := base64.StdEncoding.DecodeString(header)

	if err != nil {
		t.Fatal(err)
	}

	return string(text)
}

func TestCookiesSendTheChanges(t *testing.T) {
	c := newCookies(map[string]string{"theme": "light"}, nil)

	if got, ok := c.Get("theme"); got != "light" || !ok {
		t.Errorf("Get = %q, %v", got, ok)
	}

	c.Set("theme", "olá")
	c.Permanent.Set("lang", "pt")
	c.Encrypted.Set("cart", cart{Items: []int{1}}, CookieOptions{MaxAge: time.Minute, Path: "/shop", Domain: "all", SameSite: http.SameSiteNoneMode, HTTPOnly: new(false), Secure: new(true)})
	c.Permanent.Signed.Set("id", 7, CookieOptions{SameSite: http.SameSiteLaxMode})
	c.Signed.Set("until", nil, CookieOptions{Expires: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), SameSite: http.SameSiteStrictMode})
	c.Delete("theme")

	want := `[{"name":"theme","value":"olá"},` +
		`{"name":"lang","value":"pt","isPermanent":true},` +
		`{"name":"cart","value":{"items":[1]},"kind":"encrypted","options":{"maxAge":60,"path":"/shop","domain":"all","httpOnly":false,"secure":true,"sameSite":"none"}},` +
		`{"name":"id","value":7,"kind":"signed","isPermanent":true,"options":{"sameSite":"lax"}},` +
		`{"name":"until","value":null,"kind":"signed","options":{"expires":"2026-01-02T03:04:05Z","sameSite":"strict"}},` +
		`{"name":"theme"}]`

	if got := sent(t, &c); got != want {
		t.Errorf("the changes are\n%s\nwant\n%s", got, want)
	}
}

func TestCookiesGiveTheNewValue(t *testing.T) {
	c := newCookies(nil, nil)

	c.Encrypted.Set("cart", cart{Items: []int{1, 2}})

	if got, ok := c.Encrypted.Get[cart]("cart"); !ok || len(got.Items) != 2 {
		t.Errorf("Get = %v, %v", got, ok)
	}

	if _, ok := c.Encrypted.Get[int]("cart"); ok {
		t.Error("a value of another type must give false")
	}

	if _, ok := c.Signed.Get[cart]("cart"); ok {
		t.Error("the value is encrypted, and not signed")
	}

	c.Delete("cart")

	if _, ok := c.Encrypted.Get[cart]("cart"); ok {
		t.Error("a deleted cookie must give false")
	}
}

func TestCookiesOfAnEmptyContext(t *testing.T) {
	var c Ctx[None]

	c.Cookies.Set("theme", "dark")

	if got, ok := c.Cookies.Get("theme"); got != "dark" || !ok {
		t.Errorf("Get = %q, %v", got, ok)
	}

	if _, ok := c.Cookies.Signed.Get[int]("nothing"); ok {
		t.Error("there is no cookie")
	}
}

func TestCookiesKeepTheFirstError(t *testing.T) {
	c := newCookies(nil, nil)

	c.Signed.Set("one", func() {})
	c.Set("two", "\xff")

	if _, err := c.jar.header(); err == nil || !strings.Contains(err.Error(), `the cookie "one"`) {
		t.Errorf("err = %v", err)
	}
}

func TestCookiesAskTheApp(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(callHeader) != "call" {
			w.WriteHeader(http.StatusForbidden)

			return
		}

		name := make([]byte, r.ContentLength)
		_, _ = r.Body.Read(name)

		switch string(name) {
		case "cart":
			_ = json.MarshalWrite(w, cart{Items: []int{len(r.Header.Get(cookieHeader))}})
		case "bad":
			w.WriteHeader(http.StatusInternalServerError)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))

	defer server.Close()

	address, err := url.Parse(server.URL)

	if err != nil {
		t.Fatal(err)
	}

	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(address)}}
	values := map[string]string{"cart": "x", "old": "x", "bad": "x"}
	c := newCookies(values, openerOf(t.Context(), client, "call"))

	if got, ok := c.Signed.Get[cart]("cart"); !ok || got.Items[0] != len("signed") {
		t.Errorf("Get = %v, %v", got, ok)
	}

	if _, ok := c.Signed.Get[cart]("old"); ok || c.jar.err != nil {
		t.Errorf("a changed cookie is only missing, and not an error: %v", c.jar.err)
	}

	c.Set("cart", "")

	if _, ok := c.Signed.Get[cart]("cart"); ok {
		t.Error("the action wrote a plain text over the old value")
	}

	if got := sent(t, &c); got != `[{"name":"cart","value":""}]` {
		t.Errorf("an empty text is not a deleted cookie: %s", got)
	}

	if _, ok := c.Signed.Get[cart]("bad"); ok || c.jar.err == nil {
		t.Error("a problem in the app must stop the answer")
	}

	ended, cancel := context.WithCancel(t.Context())

	cancel()

	if _, err := openerOf(ended, client, "call")("signed", "cart"); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v", err)
	}

	if text, err := openerOf(ended, nil, "call")("signed", "cart"); text != nil || err != nil {
		t.Errorf("without an app: %s, %v", text, err)
	}
}
