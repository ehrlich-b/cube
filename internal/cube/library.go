package cube

import (
	"fmt"
	"strings"
)

// LibraryCase is one standard last-layer case in the grip shown by its picture.
// Names and move sequences are public notation facts; recognition text and
// pictures are derived here from the engine's stickers, not imported prose.
type LibraryCase struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Kind        string `json:"kind"`
	Pattern     string `json:"pattern"`
	Moves       string `json:"moves"`
	Recognition string `json:"recognition"`
	SVG         string `json:"svg"`
	Start       *Cube  `json:"-"`
}

// These replace rejected historical CSV rows. All entries are checked against
// standard_cases.go's algorithm-independent physical coordinates.
var libraryReplacements = map[string][2]string{
	"OLL-5":  {"Left Square", "r' U2 R U R' U r"},
	"OLL-6":  {"Right Square", "r U2 R' U' R U' r'"},
	"OLL-7":  {"Wide Sune", "r U R' U R U2 r'"},
	"OLL-8":  {"Wide Anti-Sune", "r' U' R U' R' U2 r"},
	"OLL-9":  {"Fish", "R U R' U' R' F R2 U R' U' F'"},
	"OLL-10": {"Anti-Fish", "R U R' U R' F R F' R U2 R'"},
	"OLL-11": {"Downstairs", "r U R' U R' F R F' R U2 r'"},
	"OLL-17": {"Diagonal Corners", "R U R' U R' F R F' U2 R' F R F'"},
	"OLL-18": {"Crown", "r U R' U R U2 r2 U' R U' R' U2 r"},
	"OLL-20": {"X", "r U R' U' M2 U R U' R' U' M'"},
	"OLL-35": {"Fish Salad", "R U2 R2 F R F' R U2 R'"},
	"OLL-37": {"Mario", "F R' F' R U R U' R'"},
	"OLL-38": {"Mounted Fish", "R U R' U R U' R' U' R' F R F'"},
	"OLL-39": {"Big Lightning", "L F' L' U' L U F U' L'"},
	"OLL-40": {"Anti Big Lightning", "R' F R U R' U' F' U R"},
	"OLL-46": {"Anti-C", "R' U' R' F R F' U R"},
	"OLL-47": {"Small L", "F' L' U' L U L' U' L U F"},
	"OLL-48": {"Small L (mirror)", "F R U R' U' R U R' U' F'"},
	"PLL-E":  {"E Permutation", "x' R U' R' D R U R' D' R U R' D R U' R' D' x"},
	"PLL-Ra": {"R Permutation A", "R U' R' U' R U R D R' U' R D' R' U2 R'"},
	"PLL-Nb": {"N Permutation B", "R' U R U' R' F' U' F R U R' F R' F' R U' R"},
}

func LastLayerLibrary() ([]LibraryCase, error) {
	ids := []string{}
	for _, name := range []string{"Aa", "Ab", "E", "F", "Ga", "Gb", "Gc", "Gd", "H", "Ja", "Jb", "Na", "Nb", "Ra", "Rb", "T", "Ua", "Ub", "V", "Y", "Z"} {
		ids = append(ids, "PLL-"+name)
	}
	for i := 1; i <= 57; i++ {
		ids = append(ids, fmt.Sprintf("OLL-%d", i))
	}
	result := make([]LibraryCase, 0, len(ids))
	for _, id := range ids {
		var name, text string
		for _, a := range AlgorithmDatabase {
			if a.CaseID == id {
				name, text = a.Name, a.Moves
				break
			}
		}
		if replacement, ok := libraryReplacements[id]; ok {
			name, text = replacement[0], strings.NewReplacer("r", "Rw", "l", "Lw").Replace(replacement[1])
		}
		if text == "" {
			return nil, fmt.Errorf("missing library algorithm %s", id)
		}
		moves, err := ParseMoves(text)
		if err != nil {
			return nil, err
		}
		// Close any net grip change before inverting. This puts the inverse
		// case in the standard yellow-up frame, retaining familiar notation.
		end := NewCube(3)
		if err = end.ApplyMoves(moves); err != nil {
			return nil, err
		}
		_, restore, err := canonical3x3(end)
		if err != nil {
			return nil, err
		}
		moves = OptimizeMoves(append(moves, restore...))
		start := NewCube(3)
		if err = start.ApplyMoves(inverseSequence(moves)); err != nil {
			return nil, err
		}
		entry := LibraryCase{ID: id, Name: name, Kind: strings.Split(id, "-")[0], Moves: FormatMoves(moves), Start: start}
		entry.Pattern, entry.Recognition = libraryRecognition(start, entry.Kind)
		entry.SVG = libraryPicture(start, entry.Kind)
		if err := VerifyLibraryCase(entry); err != nil {
			return nil, fmt.Errorf("%s: %w", id, err)
		}
		result = append(result, entry)
	}
	return result, nil
}

// VerifyLibraryCase checks identity as well as replay; round trips alone would
// accept any mislabeled sequence. The reference coordinates do not use moves.
func VerifyLibraryCase(entry LibraryCase) error {
	if entry.Start == nil {
		return fmt.Errorf("missing start")
	}
	if err := VerifyStandardCase(Algorithm{Moves: entry.Moves}, entry.ID); err != nil {
		return err
	}
	moves, err := ParseMoves(entry.Moves)
	if err != nil {
		return err
	}
	inverse := NewCube(3)
	if err := inverse.ApplyMoves(inverseSequence(moves)); err != nil {
		return err
	}
	if inverse.String() != entry.Start.String() {
		return fmt.Errorf("picture differs from inverse state")
	}
	if !WhiteCrossSolved(inverse) || cfopSlots(inverse) != 15 {
		return fmt.Errorf("first two layers disturbed")
	}
	if err := inverse.ApplyMoves(moves); err != nil {
		return err
	}
	if inverse.String() != NewCube(3).String() {
		return fmt.Errorf("algorithm does not solve in displayed grip")
	}
	return nil
}

func libraryRecognition(c *Cube, kind string) (string, string) {
	if kind == "PLL" {
		headlights, bars := 0, 0
		for _, f := range []Face{Front, Right, Back, Left} {
			row := c.Faces[f][0]
			if row[0] == row[2] {
				headlights++
			}
			if row[0] == row[1] && row[1] == row[2] {
				bars++
			}
		}
		return fmt.Sprintf("%d headlights", headlights), fmt.Sprintf("%d matching corner pairs · %d solid side bars. Match the colored rim; front is below.", headlights, bars)
	}
	edges, corners := 0, 0
	for _, i := range []int{1, 3, 5, 7} {
		if c.Faces[Up][i/3][i%3] == Yellow {
			edges++
		}
	}
	for _, i := range []int{0, 2, 6, 8} {
		if c.Faces[Up][i/3][i%3] == Yellow {
			corners++
		}
	}
	pattern := "Dot"
	if edges == 4 {
		pattern = "Cross"
	}
	if edges == 2 {
		if c.Faces[Up][0][1] == Yellow && c.Faces[Up][2][1] == Yellow || c.Faces[Up][1][0] == Yellow && c.Faces[Up][1][2] == Yellow {
			pattern = "Line"
		} else {
			pattern = "L shape"
		}
	}
	return pattern, fmt.Sprintf("%s · %d yellow edges · %d yellow corners. Match yellow on top and around the rim.", pattern, edges, corners)
}

// Top-view face and side rim use actual engine stickers. B and R run opposite
// the U face's screen coordinates. Gray hides irrelevant OLL permutations.
func libraryPicture(c *Cube, kind string) string {
	colors := map[Color]string{Yellow: "#f3d45d", White: "#fffcef", Blue: "#6aa7db", Green: "#81c388", Red: "#e7604c", Orange: "#f3a44d"}
	var b strings.Builder
	b.WriteString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 120" role="img" aria-label="Top view, front below"><rect width="112" height="112" rx="8" fill="#15251f"/>`)
	tile := func(x, y, w, h int, color Color) {
		fill := colors[color]
		if kind == "OLL" && color != Yellow {
			fill = "#51645a"
		}
		fmt.Fprintf(&b, `<rect x="%d" y="%d" width="%d" height="%d" rx="2" fill="%s"/>`, x, y, w, h, fill)
	}
	for r := 0; r < 3; r++ {
		for col := 0; col < 3; col++ {
			tile(21+col*24, 21+r*24, 22, 22, c.Faces[Up][r][col])
		}
	}
	for i := 0; i < 3; i++ {
		tile(21+i*24, 6, 22, 11, c.Faces[Back][0][2-i])
		tile(21+i*24, 95, 22, 11, c.Faces[Front][0][i])
		tile(6, 21+i*24, 11, 22, c.Faces[Left][0][i])
		tile(95, 21+i*24, 11, 22, c.Faces[Right][0][2-i])
	}
	b.WriteString(`<path d="M52 119 L56 114 L60 119" fill="#b7d389"/></svg>`)
	return b.String()
}
