package cfen

import (
	"testing"
	"time"
)

func TestFaceStickerLimit(t *testing.T) {
	// Check a small excess first: without the cap, the long run below would
	// exhaust the machine's memory.
	for _, text := range []string{
		"YB|W401/R401/G401/Y401/O401/B401",
		"WG|W401/R9/G9/Y9/O9/B9",
		"WG|W399W2/R9/G9/Y9/O9/B9",
	} {
		if _, err := ParseCFEN(text); err == nil {
			t.Fatalf("ParseCFEN(%q) accepted more than 400 stickers on a face", text)
		}
	}
	if state, err := ParseCFEN("YB|Y400/R400/B399B/W400/O400/G400"); err != nil || state.Dimension != 20 {
		t.Fatalf("a 20x20 cube must still parse: %v", err)
	}
	for _, text := range []string{
		"WG|W9999999999/R9/G9/Y9/O9/B9",
		"WG|W9R9223372036854775807/R9/G9/Y9/O9/B9",
	} {
		start := time.Now()
		if _, err := ParseCFEN(text); err == nil {
			t.Fatalf("ParseCFEN(%q) returned no error", text)
		}
		if elapsed := time.Since(start); elapsed > time.Second {
			t.Fatalf("ParseCFEN(%q) took %v", text, elapsed)
		}
	}
}
