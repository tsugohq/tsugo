package push

import (
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

const (
	privateKey = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"
	contact    = "mailto:team@example.com"
)

var keys = Keys{
	P256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
	Auth:   "BTBZMqHH6r4Tts7J_aSIgg",
}

type row struct {
	Device
	ID int
}

type transport func(*http.Request) (*http.Response, error)

func (t transport) RoundTrip(request *http.Request) (*http.Response, error) { return t(request) }

func answerWith(t *testing.T, answer transport) {
	t.Helper()
	t.Setenv("PUSH_PRIVATE_KEY", privateKey)
	t.Setenv("PUSH_CONTACT", contact)

	client.Transport = answer

	t.Cleanup(func() { client.Transport = nil })
}

func status(code int) *http.Response {
	return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader("the reason"))}
}

// The example of RFC 8291, appendix A. The TypeScript test has the same one.
func TestEncryptGivesTheTextOfTheStandard(t *testing.T) {
	raw, _ := decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
	salt, _ := decode("DGv6ra1nlYgDCS1FRnbzlw")
	key, err := ecdh.P256().NewPrivateKey(raw)

	if err != nil {
		t.Fatal(err)
	}

	body, err := encrypt([]byte("When I grow up, I want to be a watermelon"), keys, key, salt)

	if err != nil {
		t.Fatal(err)
	}

	const want = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"

	if got := encoding.EncodeToString(body); got != want {
		t.Errorf("got %s", got)
	}
}

func TestSendSortsTheDevices(t *testing.T) {
	answerWith(t, func(request *http.Request) (*http.Response, error) {
		switch request.URL.Path {
		case "/gone":
			return status(410), nil
		case "/busy":
			return status(503), nil
		case "/lost":
			return nil, errors.New("no network")
		}

		if request.Header.Get("TTL") != "60" || request.Header.Get("Urgency") != "high" || request.Header.Get("Content-Encoding") != "aes128gcm" {
			t.Errorf("wrong headers: %v", request.Header)
		}

		return status(201), nil
	})

	var rows []row

	for i, path := range []string{"/ok", "/gone", "/busy", "/lost"} {
		rows = append(rows, row{Device{"https://push.example.com" + path, keys}, i})
	}

	rows = append(rows, row{Device{"https://push.example.com/ok", Keys{}}, 4}, row{Device{"https://push.example.com/ok", Keys{P256dh: "?", Auth: "?"}}, 5})

	result, err := Send(context.Background(), rows, Message{Title: "Hello", Badge: new(3), TTL: time.Minute})

	if err != nil {
		t.Fatal(err)
	}

	if len(result.Sent) != 1 || result.Sent[0].ID != 0 || len(result.Gone) != 1 || result.Gone[0].ID != 1 || len(result.Failed) != 4 {
		t.Errorf("got %+v", result)
	}

	if !slices.ContainsFunc(result.Failed, func(f Failure[row]) bool { return strings.Contains(f.Err.Error(), "503: the reason") }) {
		t.Errorf("no reason in %+v", result.Failed)
	}
}

func TestSendProvesWhoSends(t *testing.T) {
	var header string

	answerWith(t, func(request *http.Request) (*http.Response, error) {
		header = request.Header.Get("Authorization")

		return status(201), nil
	})

	if _, err := Send(context.Background(), []Device{{"https://push.example.com/a", keys}}, Message{Title: "Hello"}); err != nil {
		t.Fatal(err)
	}

	token, public, _ := strings.Cut(strings.TrimPrefix(header, "vapid t="), ", k=")
	parts := strings.Split(token, ".")
	claims, _ := decode(parts[1])

	var values struct {
		Aud, Sub string
		Exp      int64
	}

	if err := json.Unmarshal(claims, &values); err != nil {
		t.Fatal(err)
	}

	if values.Aud != "https://push.example.com" || values.Sub != contact || time.Until(time.Unix(values.Exp, 0)) > 24*time.Hour {
		t.Errorf("got %+v", values)
	}

	point, _ := decode(public)
	key, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), point)

	if err != nil {
		t.Fatal(err)
	}

	signature, _ := decode(parts[2])
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))

	if !ecdsa.Verify(key, hash[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) {
		t.Error("the signature is not correct")
	}
}

func TestSendRefusesAPrivateNetwork(t *testing.T) {
	answerWith(t, func(request *http.Request) (*http.Response, error) {
		t.Errorf("it called %s", request.URL)

		return status(201), nil
	})

	var devices []Device

	for _, endpoint := range []string{"http://push.example.com/a", "https://localhost/a", "https://10.0.0.1/a", "https://[::1]/a", "https://db.internal/a", "https://push.example.com:8443/a", "https://a.com:80@10.0.0.1/", ":"} {
		devices = append(devices, Device{endpoint, keys})
	}

	result, err := Send(context.Background(), devices, Message{Title: "Hello"})

	if err != nil || len(result.Failed) != len(devices) {
		t.Errorf("got %+v, %v", result, err)
	}
}

func TestSendSaysWhatIsWrong(t *testing.T) {
	for _, test := range []struct{ key, contact, title, want string }{
		{"", contact, "a", "must have a value"},
		{"?", contact, "a", "PUSH_PRIVATE_KEY is not correct"},
		{"AAAA", contact, "a", "PUSH_PRIVATE_KEY is not correct"},
		{privateKey, "team", "a", "PUSH_CONTACT must be"},
		{privateKey, contact, strings.Repeat("a", 4000), "too large"},
	} {
		t.Setenv("PUSH_PRIVATE_KEY", test.key)
		t.Setenv("PUSH_CONTACT", test.contact)

		_, err := Send(context.Background(), []Device{}, Message{Title: test.title})

		if err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("got %v, and not %q", err, test.want)
		}
	}
}
