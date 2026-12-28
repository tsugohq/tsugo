package tsugo

import (
	"fmt"
	"net/http"
	"reflect"
	"slices"
)

// description becomes the TypeScript types of an action.
type description struct {
	Name    string `json:"name"`
	Context shape  `json:"context"`
	Input   shape  `json:"input"`
	Output  shape  `json:"output"`
}

type shape struct {
	Kind     string       `json:"kind"`
	Nullable bool         `json:"nullable,omitzero"`
	Items    *shape       `json:"items,omitzero"`
	Fields   []shapeField `json:"fields,omitzero"`
}

type shapeField struct {
	Name     string `json:"name"`
	Optional bool   `json:"optional,omitzero"`
	Type     shape  `json:"type"`
}

// describeInput also finds the mistakes in the tags, so that they stop the build and not a request.
func describeInput(t reflect.Type) shape {
	if t.Kind() != reflect.Struct {
		panic(fmt.Sprintf("%v must be a struct, or tsugo.None", t))
	}

	checkTags(t, nil)

	_ = validate.Struct(reflect.New(t).Interface())

	return describe(t, nil)
}

func checkTags(t reflect.Type, seen []reflect.Type) {
	switch {
	case slices.Contains(seen, t) || isText(t) || isCustom(t):
		return

	case t.Kind() == reflect.Pointer || t.Kind() == reflect.Slice || t.Kind() == reflect.Map:
		checkTags(t.Elem(), seen)

	case t.Kind() == reflect.Struct:
		for _, f := range fieldsOf(t) {
			if len(f.options) > 0 {
				panic(fmt.Sprintf("%v: the json option %q of %q does not work in the input", t, f.options[0], f.name))
			}

			checkTags(f.typ, append(seen, t))
		}
	}
}

func describe(t reflect.Type, seen []reflect.Type) shape {
	// As in TypeScript, nobody knows what is in a complete answer.
	if t == reflect.TypeFor[*http.Response]() || t == reflect.TypeFor[*Socket]() {
		return shape{Kind: "never"}
	}

	if t.Kind() == reflect.Pointer {
		inner := describe(t.Elem(), seen)
		inner.Nullable = true

		return inner
	}

	if isText(t) {
		return shape{Kind: "string"}
	}

	// TypeScript cannot know what a custom type writes, and a type inside itself has no end.
	if isCustom(t) || slices.Contains(seen, t) {
		return shape{Kind: "unknown"}
	}

	switch t.Kind() {
	case reflect.String:
		return shape{Kind: "string"}

	case reflect.Bool:
		return shape{Kind: "boolean"}

	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64,
		reflect.Float32, reflect.Float64:
		return shape{Kind: "number"}

	case reflect.Slice, reflect.Array:
		return shape{Kind: "array", Items: new(describe(t.Elem(), seen))}

	case reflect.Map:
		return shape{Kind: "record", Items: new(describe(t.Elem(), seen))}

	case reflect.Struct:
		return describeStruct(t, append(seen, t))
	}

	panic(fmt.Sprintf("%v cannot be JSON", t))
}

func describeStruct(t reflect.Type, seen []reflect.Type) shape {
	result := shape{Kind: "object"}

	for _, f := range fieldsOf(t) {
		inner := shape{Kind: "unknown"}

		if slices.Contains(f.options, "string") {
			inner.Kind = "string"
		} else if len(f.options) == 0 {
			inner = describe(f.typ, seen)
		}

		result.Fields = append(result.Fields, shapeField{Name: f.name, Optional: f.optional, Type: inner})
	}

	return result
}
