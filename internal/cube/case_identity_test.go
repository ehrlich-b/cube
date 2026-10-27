package cube

import "testing"

func TestStandardCaseIdentitySuffixes(t *testing.T) {
	for _, base := range []string{"OLL-27", "PLL-T", "F2L-1"} {
		want, category, err := standardCaseState(base)
		if err != nil {
			t.Fatal(err)
		}
		for _, suffix := range []string{"-CSV", "-CSV-CSV", "-CSV-CSV-CSV"} {
			got, cat, err := standardCaseState(base + suffix)
			if err != nil || cat != category || got != want {
				t.Errorf("%s%s: %v", base, suffix, err)
			}
		}
	}
	for _, id := range []string{"OLL-999-CSV-CSV", "PLL-BOGUS-CSV", "F2L-42-CSV", "OLL-27-BOGUS-CSV", "PLL-T-CSV-X", "F2L-1-CSV-X"} {
		if _, _, err := standardCaseState(id); err == nil {
			t.Errorf("accepted malformed ID %q", id)
		}
	}
}
