package tsugo

import (
	"fmt"
	"net/http"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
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
	Values   []any        `json:"values,omitzero"`
	Items    *shape       `json:"items,omitzero"`
	Fields   []shapeField `json:"fields,omitzero"`
}

type shapeField struct {
	Name     string `json:"name"`
	Optional bool   `json:"optional,omitzero"`
	Type     shape  `json:"type"`
}

// describeBody is for what the browser sends: the fields, or the complete request.
func describeBody(t reflect.Type) shape {
	if t == requestType {
		return shape{Kind: "request"}
	}

	if t.Kind() != reflect.Struct {
		panic(fmt.Sprintf("the input is %v. It must be a struct, or tsugo.None. For the complete request, with its bytes, use *http.Request", t))
	}

	return describeInput(t)
}

// describeInput also finds the mistakes in the tags, so that they stop the build and not a request.
func describeInput(t reflect.Type) shape {
	if t.Kind() != reflect.Struct {
		panic(fmt.Sprintf("%v must be a struct, or tsugo.None", t))
	}

	checkTags(t, nil)

	_ = validate.Struct(reflect.New(t).Interface())

	return describe(t, nil, true)
}

func checkTags(t reflect.Type, seen []reflect.Type) {
	switch {
	case t == fileType || slices.Contains(seen, t) || isText(t) || isCustom(t):
		return

	case t == fileType.Elem():
		panic(fmt.Sprintf("a file in the input is a pointer: *%v", t))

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

// describe has no values of "oneof" in an output, because nothing checks what a function returns.
func describe(t reflect.Type, seen []reflect.Type, isInput bool) shape {
	// As in TypeScript, nobody knows what is in a complete answer.
	if t == reflect.TypeFor[*http.Response]() || t == reflect.TypeFor[*Socket]() {
		return shape{Kind: "never"}
	}

	if t == fileType && isInput {
		return shape{Kind: "file"}
	}

	if t.Kind() == reflect.Pointer {
		inner := describe(t.Elem(), seen, isInput)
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
		return shape{Kind: "array", Items: new(describe(t.Elem(), seen, isInput))}

	case reflect.Map:
		return shape{Kind: "record", Items: new(describe(t.Elem(), seen, isInput))}

	case reflect.Struct:
		return describeStruct(t, append(seen, t), isInput)
	}

	panic(fmt.Sprintf("%v cannot be JSON", t))
}

func describeStruct(t reflect.Type, seen []reflect.Type, isInput bool) shape {
	result := shape{Kind: "object"}

	for _, f := range fieldsOf(t) {
		inner := shape{Kind: "unknown"}

		if slices.Contains(f.options, "string") {
			inner.Kind = "string"
		} else if len(f.options) == 0 {
			inner = describe(f.typ, seen, isInput)
		}

		if isInput {
			inner.limit(f.typ, f.rules)
		}

		result.Fields = append(result.Fields, shapeField{Name: f.name, Optional: f.optional, Type: inner})
	}

	return result
}

// oneofPart finds the values of "oneof", as the validator does: a value with a space is between two quotes.
var oneofPart = regexp.MustCompile(`'[^']*'|\S+`)

// limit reads "oneof" in the rules, so that TypeScript knows the only values that a field can have.
func (s *shape) limit(t reflect.Type, rules string) {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}

	own, inner, hasInner := strings.Cut(rules, "dive")

	if s.Kind == "array" && hasInner {
		s.Items.limit(t.Elem(), strings.TrimPrefix(inner, ","))

		return
	}

	isNumber := s.Kind == "number"

	if !isNumber && (s.Kind != "string" || t.Kind() != reflect.String) {
		return
	}

	var values []any

	isEmptyToo := false

	for rule := range strings.SplitSeq(own, ",") {
		name, list, _ := strings.Cut(rule, "=")

		switch name {
		case "omitempty", "omitzero":
			isEmptyToo = true

		case "oneof":
			// With "|", another rule can accept more values.
			if strings.Contains(list, "|") {
				return
			}

			for _, part := range oneofPart.FindAllString(list, -1) {
				if !isNumber {
					values = append(values, strings.ReplaceAll(part, "'", ""))
				} else if number, err := strconv.ParseInt(part, 10, 64); err == nil {
					values = append(values, number)
				}
			}
		}
	}

	if len(values) == 0 {
		return
	}

	if isEmptyToo {
		empty := any("")

		if isNumber {
			empty = int64(0)
		}

		if !slices.Contains(values, empty) {
			values = append(values, empty)
		}
	}

	s.Values = values
}
