package webapi

import "testing"

func TestPermutationReceiptInvalidInputs(t *testing.T) {
	assertReceipt := func(input string) ([]int, string) {
		t.Helper()

		receipt := PermutationReceipt(input)
		if len(receipt) != 2 {
			t.Fatalf("PermutationReceipt(%q) returned %d keys, want exactly stickers and error", input, len(receipt))
		}
		stickersValue, ok := receipt["stickers"]
		if !ok {
			t.Fatalf("PermutationReceipt(%q) is missing stickers", input)
		}
		stickers, ok := stickersValue.([]int)
		if !ok {
			t.Fatalf("PermutationReceipt(%q) stickers has type %T, want []int", input, stickersValue)
		}
		if len(stickers) != 54 {
			t.Fatalf("PermutationReceipt(%q) returned %d stickers, want 54", input, len(stickers))
		}
		errorValue, ok := receipt["error"]
		if !ok {
			t.Fatalf("PermutationReceipt(%q) is missing error", input)
		}
		errText, ok := errorValue.(string)
		if !ok {
			t.Fatalf("PermutationReceipt(%q) error has type %T, want string", input, errorValue)
		}
		return stickers, errText
	}
	assertIdentity := func(input string, stickers []int) {
		t.Helper()
		for label, got := range stickers {
			if got != label {
				t.Errorf("PermutationReceipt(%q) sticker %d = %d, want identity label %d", input, label, got, label)
			}
		}
	}

	for _, input := range []string{"", "R R'"} {
		stickers, errText := assertReceipt(input)
		if errText != "" {
			t.Errorf("PermutationReceipt(%q) error = %q, want empty", input, errText)
		}
		assertIdentity(input, stickers)
	}

	for _, input := range []string{"INVALID", "R bad", "R 4R"} {
		stickers, errText := assertReceipt(input)
		if errText == "" {
			t.Errorf("PermutationReceipt(%q) error is empty, want an invalid-input error", input)
		}
		assertIdentity(input, stickers)
	}

	first, _ := assertReceipt("")
	first[0] = -1
	second, errText := assertReceipt("")
	if first[0] != -1 {
		t.Errorf("second receipt overwrote first receipt sticker 0: got %d, want -1", first[0])
	}
	if errText != "" {
		t.Errorf("second empty-input receipt error = %q, want empty", errText)
	}
	assertIdentity("second empty-input receipt", second)
}
