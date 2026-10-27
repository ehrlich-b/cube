package cube

import (
	"reflect"
	"testing"
)

func TestCFOPMergedAlgorithmCategoryLabels(t *testing.T) {
	for _, tc := range []struct {
		a              Algorithm
		category, want string
	}{
		{Algorithm{CaseID: "OLL-27", Name: "Sune", Aliases: []string{"PLL-X", "Other"}}, "OLL", "OLL-27 · Sune"},
		{Algorithm{CaseID: "TRIG-A", Name: "Primary", Aliases: []string{"Unrelated", "OLL-9", "Secondary"}}, "OLL", "OLL-9 · Secondary"},
		{Algorithm{CaseID: "TRIG-A", Name: "Primary", Aliases: []string{"Unrelated", "OLL-9"}}, "OLL", "OLL-9 · Primary"},
		{Algorithm{CaseID: "TRIG-A", Name: "Primary", Aliases: []string{"OLL-9", "Secondary"}}, "PLL", "TRIG-A · Primary"},
	} {
		before := tc.a
		before.Aliases = append([]string(nil), tc.a.Aliases...)
		if got := cfopAlgorithmName(tc.a, tc.category); got != tc.want {
			t.Fatalf("category %s got %q want %q", tc.category, got, tc.want)
		}
		if !reflect.DeepEqual(tc.a, before) {
			t.Fatal("category label mutated algorithm")
		}
	}
}
