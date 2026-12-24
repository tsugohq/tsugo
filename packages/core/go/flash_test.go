package tsugo

import "testing"

func TestFlash(t *testing.T) {
	var flash Flash

	if got := flash.header(); got != "" {
		t.Errorf("without a message, the header is %q", got)
	}

	flash.Notice("Olá 100%")
	flash.Error("one")
	flash.Error("two")

	want := "%7B%22notice%22:%22Ol%C3%A1%20100%25%22%2C%22error%22:%22two%22%7D"

	if got := flash.header(); got != want {
		t.Errorf("header = %q, want %q", got, want)
	}
}
