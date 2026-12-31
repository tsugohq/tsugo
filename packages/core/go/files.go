package tsugo

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"mime/multipart"
	"net/http"
	"reflect"
	"strings"
)

// The names of the parts. The other half is src/bridge/files.ts.
const (
	callPart = "call"
	filePart = "file"
)

// filesInMemory is the limit in bytes. What is above it goes to the folder for temporary files.
const filesInMemory = 32 << 20

// fileType is the type of a file in the input, as in the forms of net/http.
var fileType = reflect.TypeFor[*multipart.FileHeader]()

// readCall reads JSON, or a form with the same JSON and the files. The function removes the temporary files.
func readCall(r *http.Request, target *call) (remove func(), err error) {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		return func() {}, json.UnmarshalRead(r.Body, target)
	}

	if err := r.ParseMultipartForm(filesInMemory); err != nil {
		return nil, err
	}

	removeFiles := func() { _ = r.MultipartForm.RemoveAll() }

	values := r.MultipartForm.Value[callPart]

	if len(values) != 1 {
		removeFiles()

		return nil, errors.New("the form of the app has no call")
	}

	if err := json.Unmarshal([]byte(values[0]), target); err != nil {
		removeFiles()

		return nil, err
	}

	target.files = r.MultipartForm.File[filePart]

	if target.Request == nil {
		return removeFiles, nil
	}

	closeBody, err := target.Request.open(target)

	if err != nil {
		removeFiles()

		return nil, err
	}

	return func() {
		closeBody()
		removeFiles()
	}, nil
}

// file puts the file of this place in the field. Text, and JSON that a person wrote, have no file.
func (d *decoder) file(raw jsontext.Value, v reflect.Value, path string) {
	var place struct {
		File *int `json:"file"`
	}

	if raw.Kind() == 'n' {
		return
	}

	if raw.Kind() != '{' || json.Unmarshal(raw, &place) != nil || place.File == nil || *place.File < 0 || *place.File >= len(d.files) {
		d.add(path, "must be a file")

		return
	}

	v.Set(reflect.ValueOf(d.files[*place.File]))
}
