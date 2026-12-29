package tsugo

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"mime/multipart"
	"reflect"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-playground/validator/v10"
)

// embedded is the name of an embedded struct in the paths of the validator. It is not a JSON name.
const embedded = "<embedded>"

var validate = newValidator()

func newValidator() *validator.Validate {
	v := validator.New(validator.WithRequiredStructEnabled())

	v.RegisterTagNameFunc(func(f reflect.StructField) string {
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")

		if name == "" && f.Anonymous {
			return embedded
		}

		return name
	})

	return v
}

// decode fills the target and gives all the errors, and not only the first one.
func decode(raw jsontext.Value, target any, text bool, files []*multipart.FileHeader) Errors {
	value := reflect.ValueOf(target).Elem()

	if value.NumField() == 0 {
		return nil
	}

	d := &decoder{text: text, files: files, errs: Errors{}}

	d.value(raw, value, "")
	d.rules(target)

	if len(d.errs) == 0 {
		return nil
	}

	return d.errs
}

type decoder struct {
	text  bool
	files []*multipart.FileHeader
	errs  Errors
}

func (d *decoder) add(path, message string) {
	if path == "" {
		path = "input"
	}

	d.errs[path] = append(d.errs[path], message)
}

func (d *decoder) value(raw jsontext.Value, v reflect.Value, path string) {
	t := v.Type()

	switch {
	case t == fileType:
		d.file(raw, v, path)

	case t.Kind() == reflect.Pointer:
		if raw.Kind() == 'n' {
			return
		}

		v.Set(reflect.New(t.Elem()))
		d.value(raw, v.Elem(), path)

	case isText(t) || isCustom(t):
		d.leaf(raw, v, path)

	case t.Kind() == reflect.Struct:
		d.fields(raw, v, path)

	case t.Kind() == reflect.Slice:
		d.list(raw, v, path)

	default:
		d.leaf(raw, v, path)
	}
}

func (d *decoder) fields(raw jsontext.Value, v reflect.Value, path string) {
	var values map[string]jsontext.Value

	if raw.Kind() != '{' || json.Unmarshal(raw, &values) != nil {
		d.add(path, "must be an object")

		return
	}

	for _, f := range fieldsOf(v.Type()) {
		value, ok := values[f.name]
		at := join(path, f.name)

		// A checkbox that is not selected is not in the form.
		if !ok && d.text && f.typ.Kind() == reflect.Bool {
			continue
		}

		if !ok || (value.Kind() == 'n' && !isCustom(f.typ)) {
			if !f.optional {
				d.add(at, "is required")
			}

			continue
		}

		d.value(value, v.FieldByIndex(f.index), at)
	}
}

func (d *decoder) list(raw jsontext.Value, v reflect.Value, path string) {
	var values []jsontext.Value

	// A form with one value does not know that it is a list.
	if d.text && raw.Kind() != '[' {
		values = []jsontext.Value{raw}
	} else if raw.Kind() != '[' || json.Unmarshal(raw, &values) != nil {
		d.add(path, "must be a list")

		return
	}

	v.Set(reflect.MakeSlice(v.Type(), len(values), len(values)))

	for i, value := range values {
		d.value(value, v.Index(i), join(path, strconv.Itoa(i)))
	}
}

func (d *decoder) leaf(raw jsontext.Value, v reflect.Value, path string) {
	if d.text {
		raw = fromText(raw, v.Kind())
	}

	if raw.Kind() == 'n' && !isCustom(v.Type()) {
		d.add(path, "is required")

		return
	}

	if err := json.Unmarshal(raw, v.Addr().Interface()); err != nil {
		d.add(path, "must be "+nameOf(v.Type()))
	}
}

// fromText changes the text of a form to a number or a boolean, if the field is one.
func fromText(raw jsontext.Value, kind reflect.Kind) jsontext.Value {
	var text string

	if json.Unmarshal(raw, &text) != nil {
		return raw
	}

	text = strings.TrimSpace(text)

	switch {
	case kind == reflect.Bool && (text == "on" || text == "1"):
		return jsontext.Value("true")

	case kind == reflect.Bool, kind >= reflect.Int && kind <= reflect.Float64:
		if value := jsontext.Value(text); value.IsValid() {
			return value
		}
	}

	return raw
}

func nameOf(t reflect.Type) string {
	switch kind := t.Kind(); {
	case isText(t):
		return "a valid " + strings.ToLower(t.Name())

	case kind == reflect.String:
		return "text"

	case kind == reflect.Bool:
		return "true or false"

	case kind >= reflect.Int && kind <= reflect.Uint64:
		return "a whole number"

	case kind == reflect.Float32, kind == reflect.Float64:
		return "a number"
	}

	return "a valid value"
}

var position = regexp.MustCompile(`\[([^\]]*)\]`)

// rules runs the `validate` tags on the fields that have a correct type.
func (d *decoder) rules(target any) {
	failed := make([]string, 0, len(d.errs))

	for path := range d.errs {
		failed = append(failed, path)
	}

	// The validator puts the name of the type first, if the type has one.
	name := reflect.TypeOf(target).Elem().Name()
	found, _ := errors.AsType[validator.ValidationErrors](validate.Struct(target))

	for _, err := range found {
		path := strings.TrimPrefix(err.Namespace(), name+".")
		path = position.ReplaceAllString(strings.ReplaceAll(path, embedded+".", ""), ".$1")

		if !isInside(path, failed) {
			d.add(path, messageOf(err))
		}
	}
}

func isInside(path string, failed []string) bool {
	for _, other := range failed {
		if other == "input" || path == other || strings.HasPrefix(path, other+".") {
			return true
		}
	}

	return false
}

func messageOf(err validator.FieldError) string {
	unit := ""

	switch err.Kind() {
	case reflect.String:
		unit = " characters"

	case reflect.Slice, reflect.Map:
		unit = " items"
	}

	switch err.Tag() {
	case "required":
		return "is required"

	case "email":
		return "must be an email"

	case "len":
		return fmt.Sprintf("must have %s%s", err.Param(), unit)

	case "min", "gte":
		return fmt.Sprintf("must be %s%s or more", err.Param(), unit)

	case "max", "lte":
		return fmt.Sprintf("must be %s%s or fewer", err.Param(), unit)

	case "oneof":
		return "must be one of: " + strings.ReplaceAll(err.Param(), " ", ", ")
	}

	return "is not valid (" + strings.TrimSpace(err.Tag()+" "+err.Param()) + ")"
}

func join(path, name string) string {
	if path == "" {
		return name
	}

	return path + "." + name
}
