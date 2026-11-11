package cli

import (
	"reflect"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestDsIdentifyTieOrder(t *testing.T) {
	fixture := []AlgorithmMatch{
		{Algorithm: cube.Algorithm{CaseID: "B", Name: "Alpha", Moves: "R"}, MatchType: "exact_start", Confidence: 1},
		{Algorithm: cube.Algorithm{CaseID: "A", Name: "Beta", Moves: "R"}, MatchType: "exact_target", Confidence: 1},
		{Algorithm: cube.Algorithm{CaseID: "A", Name: "Alpha", Moves: "U"}, MatchType: "exact_start", Confidence: 1},
		{Algorithm: cube.Algorithm{CaseID: "A", Name: "Alpha", Moves: "R"}, MatchType: "exact_target", Confidence: 1},
		{Algorithm: cube.Algorithm{CaseID: "0", Name: "First", Moves: "F"}, MatchType: "partial_match", Confidence: 0.5},
		{Algorithm: cube.Algorithm{CaseID: "Z", Name: "Last", Moves: "D"}, MatchType: "partial_match", Confidence: 0.75},
	}
	wantIdentities := []string{"A/Alpha/R", "A/Alpha/U", "A/Beta/R", "B/Alpha/R", "Z/Last/D", "0/First/F"}
	wantRecords := []AlgorithmMatch{fixture[3], fixture[2], fixture[1], fixture[0], fixture[5], fixture[4]}
	permutations := 0
	var permute func(int)
	permute = func(start int) {
		if start == len(fixture) {
			matches := append([]AlgorithmMatch(nil), fixture...)
			sortAlgorithmMatches(matches)
			identities := make([]string, len(matches))
			for i, match := range matches {
				identities[i] = match.Algorithm.CaseID + "/" + match.Algorithm.Name + "/" + match.Algorithm.Moves
				if i > 0 && matches[i-1].Confidence < match.Confidence {
					t.Fatalf("permutation %d: confidence increased at %d", permutations, i)
				}
			}
			if !reflect.DeepEqual(identities, wantIdentities) {
				t.Fatalf("permutation %d: identities = %v, want %v", permutations, identities, wantIdentities)
			}
			if !reflect.DeepEqual(matches, wantRecords) {
				t.Fatalf("permutation %d: records changed: got %+v, want %+v", permutations, matches, wantRecords)
			}
			permutations++
			return
		}
		for i := start; i < len(fixture); i++ {
			fixture[start], fixture[i] = fixture[i], fixture[start]
			permute(start + 1)
			fixture[start], fixture[i] = fixture[i], fixture[start]
		}
	}
	permute(0)
	if permutations != 720 {
		t.Fatalf("checked %d permutations, want 720", permutations)
	}
	t.Logf("all %d permutations preserve records and order: %v", permutations, wantIdentities)
}
