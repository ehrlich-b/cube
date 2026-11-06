package cube

import (
	"reflect"
	"testing"
)

// TestDsLookupSliceOwnership verifies that lookup results own their metadata
// slices. Mutating a returned algorithm must not change the stored database or
// a later lookup result.
func TestDsLookupSliceOwnership(t *testing.T) {
	t.Run("fixture", func(t *testing.T) {
		dsOwnershipFixture(t)
		snapshot := dsCopyAlgorithms(AlgorithmDatabase)
		dsAssertSliceCoverage(t, snapshot)

		lookups := []struct {
			name string
			fn   func() []Algorithm
		}{
			{"LookupAlgorithm", func() []Algorithm { return LookupAlgorithm("") }},
			{"LookupByMoves", func() []Algorithm { return LookupByMoves("R U R' U'") }},
			{"GetByCategory", func() []Algorithm { return GetByCategory("OLL") }},
		}
		for _, lookup := range lookups {
			t.Run(lookup.name, func(t *testing.T) {
				dsCheckLookupOwnership(t, snapshot, lookup.fn)
			})
		}
		for _, query := range []string{"Alpha", "pha"} {
			t.Run(query, func(t *testing.T) {
				first := LookupAlgorithm(query)
				if !reflect.DeepEqual(first, snapshot[:1]) {
					t.Fatal("lookup did not return the expected matching algorithm")
				}
				dsMutateAlgorithms(first)
				if !reflect.DeepEqual(LookupAlgorithm(query), snapshot[:1]) {
					t.Fatal("mutating the matching algorithm changed a later lookup result")
				}
				if !reflect.DeepEqual(AlgorithmDatabase, snapshot) {
					t.Fatal("mutating the matching algorithm changed the stored database")
				}
			})
		}
	})

	t.Run("live_database", func(t *testing.T) {
		snapshot := dsCopyAlgorithms(AlgorithmDatabase)
		dsCheckLookupOwnership(t, snapshot, func() []Algorithm {
			return LookupAlgorithm("")
		})
	})
}

// dsOwnershipFixture deliberately includes one algorithm with every metadata
// slice populated and one with every metadata slice nil.
func dsOwnershipFixture(t *testing.T) {
	t.Helper()
	saved := AlgorithmDatabase
	AlgorithmDatabase = []Algorithm{
		{
			Name:       "Alpha",
			CaseID:     "DS-1",
			Category:   "OLL",
			Categories: []string{"OLL", "Merged"},
			Dimension:  3,
			Sources:    []string{"alpha.csv:1"},
			References: []string{"reference-alpha"},
			Aliases:    []string{"alias-alpha"},
			Moves:      "R U R' U'",
			Variants:   []string{"R U R' U'"},
			Related:    []string{"DS-2"},
		},
		{
			Name:      "Beta",
			CaseID:    "DS-2",
			Category:  "OLL",
			Dimension: 3,
			Moves:     "R U R' U'",
		},
	}
	t.Cleanup(func() { AlgorithmDatabase = saved })
}

func dsCheckLookupOwnership(t *testing.T, snapshot []Algorithm, lookup func() []Algorithm) {
	t.Helper()

	first := lookup()
	if !reflect.DeepEqual(first, snapshot) {
		t.Fatalf("lookup result differs from the database snapshot before mutation")
	}
	dsMutateAlgorithms(first)

	second := lookup()
	if !reflect.DeepEqual(second, snapshot) {
		t.Fatalf("mutating the first lookup result changed a later lookup result")
	}
	dsMutateAlgorithms(second)

	third := lookup()
	if !reflect.DeepEqual(third, snapshot) {
		t.Fatalf("mutating the second lookup result changed a later lookup result")
	}
	if !reflect.DeepEqual(AlgorithmDatabase, snapshot) {
		t.Fatalf("mutating lookup results changed the stored database")
	}
}

func dsMutateAlgorithms(algs []Algorithm) {
	for i := range algs {
		for _, field := range dsSliceFields(&algs[i]) {
			if *field.slice == nil {
				*field.slice = []string{"mutated nil " + field.name}
				continue
			}
			if len(*field.slice) > 0 {
				(*field.slice)[0] = "mutated " + field.name
			}
			*field.slice = append(*field.slice, "appended "+field.name)
		}
	}
}

type dsSliceField struct {
	name  string
	slice *[]string
}

func dsSliceFields(alg *Algorithm) []dsSliceField {
	return []dsSliceField{
		{name: "Categories", slice: &alg.Categories},
		{name: "Sources", slice: &alg.Sources},
		{name: "References", slice: &alg.References},
		{name: "Aliases", slice: &alg.Aliases},
		{name: "Variants", slice: &alg.Variants},
		{name: "Related", slice: &alg.Related},
	}
}

func dsAssertSliceCoverage(t *testing.T, algs []Algorithm) {
	t.Helper()
	for _, name := range []string{"Categories", "Sources", "References", "Aliases", "Variants", "Related"} {
		var sawNil, sawPopulated bool
		for i := range algs {
			for _, field := range dsSliceFields(&algs[i]) {
				if field.name != name {
					continue
				}
				if *field.slice == nil {
					sawNil = true
				} else {
					sawPopulated = true
				}
			}
		}
		if !sawNil || !sawPopulated {
			t.Fatalf("fixture must cover both nil and populated %s slices", name)
		}
	}
}

// dsCopyAlgorithms is an independent test-local deep copy. Comparisons must
// not use slices that alias either the database or a lookup result.
func dsCopyAlgorithms(algs []Algorithm) []Algorithm {
	cloned := make([]Algorithm, len(algs))
	for i, alg := range algs {
		alg.Categories = dsCopyStrings(alg.Categories)
		alg.Sources = dsCopyStrings(alg.Sources)
		alg.References = dsCopyStrings(alg.References)
		alg.Aliases = dsCopyStrings(alg.Aliases)
		alg.Variants = dsCopyStrings(alg.Variants)
		alg.Related = dsCopyStrings(alg.Related)
		cloned[i] = alg
	}
	return cloned
}

func dsCopyStrings(values []string) []string {
	if values == nil {
		return nil
	}
	cloned := make([]string, len(values))
	copy(cloned, values)
	return cloned
}
