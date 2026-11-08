package cube

import (
	"encoding/csv"
	"fmt"
	"os"
	"strings"
	"testing"
)

// The supplemental sequences are engine compositions, not copied algorithms or
// prose. Re-export explicitly to a caller-owned path; normal tests only verify.
func TestCFOPCompletionExport(t *testing.T) {
	output := os.Getenv("CUBE_CFOP_EXPORT")
	if output == "" {
		t.Skip("set CUBE_CFOP_EXPORT to export engine-composed library entries")
	}
	cfopOnce.Do(loadCFOPDatabase)
	if cfopDB.err != nil {
		t.Fatal(cfopDB.err)
	}
	ids := []string{"OLL-5", "OLL-6", "OLL-7", "OLL-8", "OLL-9", "OLL-10", "OLL-11", "OLL-17", "OLL-18", "OLL-20", "OLL-35", "OLL-37", "OLL-38", "OLL-39", "OLL-40", "OLL-46", "OLL-47", "OLL-48", "PLL-E", "PLL-Nb", "PLL-Ra"}
	file, err := os.Create(output)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	writer := csv.NewWriter(file)
	for _, id := range ids {
		state, category, err := standardCaseState(id)
		if err != nil {
			t.Fatal(err)
		}
		cases := cfopDB.oll
		if category == "PLL" {
			cases = cfopDB.pll
		}
		found := false
		for _, candidate := range cases {
			if !matchesStickerPattern(cfopCube(state), candidate.pattern) {
				continue
			}
			description := "Orient the last layer while preserving all four pairs."
			if category == "PLL" {
				description = "Place the last-layer pieces and align the top face."
			}
			if err := writer.Write([]string{id, strings.ReplaceAll(id, "-", " ") + " combination", "CFOP-" + category, FormatMoves(candidate.moves), description, "Match the engine-generated sticker picture before applying this sequence.", "engine composition"}); err != nil {
				t.Fatal(err)
			}
			fmt.Println(id, FormatMoves(candidate.moves))
			found = true
			break
		}
		if !found {
			t.Fatal("missing", id)
		}
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		t.Fatal(err)
	}
}
