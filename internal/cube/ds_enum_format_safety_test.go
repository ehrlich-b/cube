package cube

import (
	"fmt"
	"strconv"
	"testing"
)

func TestDsEnumFormatSafety(t *testing.T) {
	maxInt := int(^uint(0) >> 1)
	minInt := -maxInt - 1
	check := func(t *testing.T, want string, format func() string) {
		t.Helper()
		defer func() {
			if p := recover(); p != nil {
				t.Errorf("formatter panicked: %v", p)
			}
		}()
		if got := format(); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
	faces := []struct {
		value Face
		want  string
	}{
		{Front, "F"}, {Back, "B"}, {Left, "L"}, {Right, "R"}, {Up, "U"}, {Down, "D"},
		{-1, "Face(-1)"}, {6, "Face(6)"},
		{Face(minInt), "Face(" + strconv.Itoa(minInt) + ")"},
		{Face(maxInt), "Face(" + strconv.Itoa(maxInt) + ")"},
	}
	for _, tc := range faces {
		t.Run("Face/"+strconv.Itoa(int(tc.value)), func(t *testing.T) {
			t.Run("String", func(t *testing.T) { check(t, tc.want, tc.value.String) })
			for _, verb := range []string{"%s", "%v", "%q"} {
				t.Run(verb, func(t *testing.T) {
					want := tc.want
					if verb == "%q" {
						want = strconv.Quote(want)
					}
					check(t, want, func() string { return fmt.Sprintf(verb, tc.value) })
				})
			}
		})
	}
	colors := []struct {
		value                         Color
		plain, colored, unicode, mono string
	}{
		{White, "W", "\033[37mW\033[0m", "⬜", "\033[47m█\033[0m"},
		{Yellow, "Y", "\033[33mY\033[0m", "🟨", "\033[43m█\033[0m"},
		{Red, "R", "\033[31mR\033[0m", "🟥", "\033[41m█\033[0m"},
		{Orange, "O", "\033[35mO\033[0m", "🟧", "\033[45m█\033[0m"},
		{Blue, "B", "\033[34mB\033[0m", "🟦", "\033[44m█\033[0m"},
		{Green, "G", "\033[32mG\033[0m", "🟩", "\033[42m█\033[0m"},
		{Grey, ".", "\033[90m.\033[0m", "⬛", "\033[100m█\033[0m"},
	}
	for _, value := range []int{-1, 7, minInt, maxInt} {
		want := "Color(" + strconv.Itoa(value) + ")"
		colors = append(colors, struct {
			value                         Color
			plain, colored, unicode, mono string
		}{Color(value), want, want, want, want})
	}
	for _, tc := range colors {
		t.Run("Color/"+strconv.Itoa(int(tc.value)), func(t *testing.T) {
			for _, method := range []struct {
				name, want string
				format     func() string
			}{
				{"String", tc.plain, tc.value.String},
				{"ColoredString", tc.colored, tc.value.ColoredString},
				{"UnicodeString", tc.unicode, tc.value.UnicodeString},
				{"MonoString", tc.mono, tc.value.MonoString},
			} {
				t.Run(method.name, func(t *testing.T) { check(t, method.want, method.format) })
			}
			for _, verb := range []string{"%s", "%v", "%q"} {
				t.Run(verb, func(t *testing.T) {
					want := tc.plain
					if verb == "%q" {
						want = strconv.Quote(want)
					}
					check(t, want, func() string { return fmt.Sprintf(verb, tc.value) })
				})
			}
			for _, useColor := range []bool{false, true} {
				for _, useUnicode := range []bool{false, true} {
					t.Run(fmt.Sprintf("FormatSticker/color=%t/unicode=%t", useColor, useUnicode), func(t *testing.T) {
						want := tc.plain
						if useUnicode {
							want = tc.unicode
						} else if useColor {
							want = tc.colored
						}
						check(t, want, func() string { return (&Cube{}).FormatSticker(tc.value, useColor, useUnicode) })
					})
				}
			}
		})
	}
}
