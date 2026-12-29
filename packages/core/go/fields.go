package tsugo

import (
	"encoding"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"reflect"
	"slices"
	"strings"
	"time"
)

type field struct {
	name     string
	index    []int
	typ      reflect.Type
	optional bool

	// rules is the tag "validate".
	rules string

	// options are the parts of the json tag that change the format, such as "string".
	options []string
}

// fieldsOf lists the fields as encoding/json sees them. The fields of an embedded struct go up.
func fieldsOf(t reflect.Type) []field {
	var fields []field

	for f := range t.Fields() {
		parts := strings.Split(f.Tag.Get("json"), ",")
		name, options := parts[0], parts[1:]

		if f.Anonymous && name == "" && f.Type.Kind() == reflect.Struct {
			for _, inner := range fieldsOf(f.Type) {
				inner.index = append(slices.Clone(f.Index), inner.index...)
				fields = append(fields, inner)
			}

			continue
		}

		if !f.IsExported() || name == "-" {
			continue
		}

		if name == "" {
			name = f.Name
		}

		isOption := func(option string) bool { return option == "omitzero" || option == "omitempty" }

		fields = append(fields, field{
			name:     name,
			index:    f.Index,
			rules:    f.Tag.Get("validate"),
			typ:      f.Type,
			optional: isOptional(f) || slices.ContainsFunc(options, isOption),
			options:  slices.DeleteFunc(options, isOption),
		})
	}

	return fields
}

// isOptional is true for a pointer. A file is always one, so its rules say if the person must send it.
func isOptional(f reflect.StructField) bool {
	if f.Type == fileType {
		return !slices.Contains(strings.Split(f.Tag.Get("validate"), ","), "required")
	}

	return f.Type.Kind() == reflect.Pointer
}

func implements[T any](t reflect.Type) bool {
	wanted := reflect.TypeFor[T]()

	return t.Implements(wanted) || reflect.PointerTo(t).Implements(wanted)
}

// isText is true for a type that JSON shows as text, such as a time or a UUID.
func isText(t reflect.Type) bool {
	isBytes := t.Kind() == reflect.Slice && t.Elem().Kind() == reflect.Uint8 && t != reflect.TypeFor[jsontext.Value]()

	return isBytes || t == reflect.TypeFor[time.Time]() || implements[encoding.TextMarshaler](t) || implements[encoding.TextUnmarshaler](t)
}

// isCustom is true for a type that writes or reads its own JSON.
func isCustom(t reflect.Type) bool {
	return t.Kind() == reflect.Interface || t == reflect.TypeFor[jsontext.Value]() ||
		implements[json.Marshaler](t) || implements[json.MarshalerTo](t) ||
		implements[json.Unmarshaler](t) || implements[json.UnmarshalerFrom](t)
}
