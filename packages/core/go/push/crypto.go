package push

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// largest: a push service accepts 4096 bytes. The header, the end mark and the seal use 103 of them.
const largest = 4096 - 103

// life: the services accept a proof of 24 hours at most.
const life = 12 * time.Hour

var encoding = base64.RawURLEncoding

// decode accepts a text with or without "=" at the end.
func decode(text string) ([]byte, error) { return encoding.DecodeString(strings.TrimRight(text, "=")) }

// encrypt follows RFC 8291. Without a key and a salt, it makes new ones. Only a test gives them.
func encrypt(text []byte, keys Keys, key *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	point, pointErr := decode(keys.P256dh)
	auth, authErr := decode(keys.Auth)
	theirs, err := ecdh.P256().NewPublicKey(point)

	if errors.Join(pointErr, authErr, err) != nil {
		return nil, errors.New("push: the key of the device is not correct")
	}

	if key == nil {
		salt = make([]byte, 16)
		rand.Read(salt)

		key, err = ecdh.P256().GenerateKey(rand.Reader)

		if err != nil {
			return nil, err
		}
	}

	shared, sharedErr := key.ECDH(theirs)
	ours := key.PublicKey().Bytes()

	secret, secretErr := hkdf.Key(sha256.New, shared, auth, "WebPush: info\x00"+string(point)+string(ours), 32)
	content, contentErr := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: aes128gcm\x00", 16)
	nonce, nonceErr := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: nonce\x00", 12)

	if err := errors.Join(sharedErr, secretErr, contentErr, nonceErr); err != nil {
		return nil, err
	}

	block, err := aes.NewCipher(content)

	if err != nil {
		return nil, err
	}

	seal, err := cipher.NewGCM(block)

	if err != nil {
		return nil, err
	}

	body := binary.BigEndian.AppendUint32(append([]byte{}, salt...), 4096)
	body = append(body, byte(len(ours)))
	body = append(body, ours...)

	// The 2 says that this is the last part.
	last := append(append([]byte{}, text...), 2)

	return seal.Seal(body, nonce, last, nil), nil
}

// signer proves to a push service which server sends, as RFC 8292 says.
type signer struct {
	key     *ecdsa.PrivateKey
	public  string
	contact string
}

func newSigner(privateKey, contact string) (*signer, error) {
	if privateKey == "" || contact == "" {
		return nil, errors.New("push: PUSH_PRIVATE_KEY and PUSH_CONTACT must have a value. Make the keys with: push-notifications keys")
	}

	if !strings.HasPrefix(contact, "https://") && !(strings.HasPrefix(contact, "mailto:") && strings.Contains(contact, "@")) {
		return nil, errors.New("push: PUSH_CONTACT must be an address for the push services: mailto:you@example.com")
	}

	raw, rawErr := decode(privateKey)
	key, keyErr := ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)

	if errors.Join(rawErr, keyErr) != nil {
		return nil, errors.New("push: PUSH_PRIVATE_KEY is not correct. Make the keys with: push-notifications keys")
	}

	public, err := key.PublicKey.Bytes()

	if err != nil {
		return nil, err
	}

	return &signer{key: key, public: encoding.EncodeToString(public), contact: contact}, nil
}

func (s *signer) authorize(origin string) (string, error) {
	claims, err := json.Marshal(map[string]any{"aud": origin, "exp": time.Now().Add(life).Unix(), "sub": s.contact})

	if err != nil {
		return "", err
	}

	text := encoding.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + encoding.EncodeToString(claims)
	hash := sha256.Sum256([]byte(text))

	r, v, err := ecdsa.Sign(rand.Reader, s.key, hash[:])

	if err != nil {
		return "", err
	}

	signature := make([]byte, 64)
	r.FillBytes(signature[:32])
	v.FillBytes(signature[32:])

	return "vapid t=" + text + "." + encoding.EncodeToString(signature) + ", k=" + s.public, nil
}
