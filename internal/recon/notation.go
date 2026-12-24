package recon

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/ehrlich-b/cube/internal/cube"
)

// A hold is written as its top and front colours. The rest of this repo starts
// from yellow and blue; competition scrambles start from white and green.
const (
	DefaultHold     = "yellow-blue"
	CompetitionHold = "white-green"
)

// parseHold returns the hold's plain name and the rotation that brings a cube
// from DefaultHold into it.
func parseHold(text string) (string, []cube.Move, error) {
	name := strings.ToLower(strings.TrimSpace(text))
	for _, roll := range []string{"", "x", "x2", "x'", "z", "z'"} {
		for _, spin := range []string{"", "y", "y2", "y'"} {
			turns := strings.TrimSpace(roll + " " + spin)
			held := mustTurn(turns)
			if colours[faceOf(int(held[at(u, 1, 1)]))]+"-"+colours[faceOf(int(held[at(f, 1, 1)]))] == name {
				moves, err := cube.ParseMoves(turns)
				return name, moves, err
			}
		}
	}
	return "", nil, fmt.Errorf("unknown hold %q: give the top and front colours the scramble was made with, such as %s or %s", text, CompetitionHold, DefaultHold)
}

var (
	comment = regexp.MustCompile(`//[^\n]*`)
	marks   = strings.NewReplacer("’", "'", "′", "'", "‘", "'", "`", "'", "×", "*")
	// One turn: layer count, letter, w, then an amount and primes in either order.
	oneTurn = regexp.MustCompile(`^([0-9]*)([RUFDLBMESxyzrufdlb])(w?)(?:([1-3])('?)|(')([1-3]?))?`)
	// How often a bracket is made. A bare number, or one after "*".
	gluedX  = regexp.MustCompile(`^x[0-9]+`)
	repeats = regexp.MustCompile(`^(\s*\*\s*|\s*)([0-9]+)`)
)

// mostTurns bounds a solve once its repeats are written out.
const mostTurns = 2000

// ParseSolve accepts the notation people write solves in: Rw or r, R3 for R',
// turns with or without spaces, "." for a pause, brackets around triggers with
// a repeat count, and // comments. Comments are dropped, never believed.
// Repeats come back written out. What could mean two things is an error.
func ParseSolve(text string) ([]cube.Move, error) {
	rest := marks.Replace(comment.ReplaceAllString(text, " "))
	rest = strings.Join(strings.Fields(rest), " ") // whatever kind of space was pasted
	out := []cube.Move{}
	type bracket struct {
		square bool
		from   int // where its turns begin
	}
	var opened []bracket
	for {
		rest = strings.TrimLeft(rest, " .")
		if rest == "" {
			break
		}
		switch rest[0] {
		case '(', '[':
			opened, rest = append(opened, bracket{rest[0] == '[', len(out)}), rest[1:]
			continue
		case ',', ':':
			if n := len(opened); n > 0 && opened[n-1].square {
				return nil, fmt.Errorf("square brackets with %q in them stand for more turns than they show: write those turns out in full", rest[:1])
			} else if rest[0] == ',' {
				rest = rest[1:]
				continue
			}
		case ')', ']':
			from := len(out)
			if n := len(opened); n > 0 {
				from, opened = opened[n-1].from, opened[:n-1]
			}
			rest = rest[1:]
			times, after, err := readRepeat(rest)
			if err != nil {
				return nil, err
			}
			if after != rest && from == len(out) {
				return nil, fmt.Errorf("a repeat count with no bracketed turns before it")
			}
			rest = after
			once := out[from:len(out):len(out)]
			if len(out)+len(once)*(times-1) > mostTurns {
				return nil, fmt.Errorf("more than %d turns once repeats are written out", mostTurns)
			}
			for ; times > 1; times-- {
				out = append(out, once...)
			}
			continue
		}
		m := oneTurn.FindStringSubmatch(rest)
		if m == nil {
			return nil, unreadable(rest)
		}
		rest = rest[len(m[0]):]
		if rest != "" && strings.ContainsRune("0123456789'", rune(rest[0])) {
			return nil, unreadable(m[0] + rest)
		}
		name, amount, prime := m[2], m[4]+m[7], m[5]+m[6] != ""
		if strings.Contains("rufdlb", name) {
			if m[3] != "" {
				return nil, unreadable(m[0] + rest)
			}
			name = strings.ToUpper(name) + "w"
		}
		if amount == "3" { // three quarters one way is one the other way
			amount, prime = "", !prime
		}
		word := m[1] + name + m[3]
		if amount == "2" {
			word += "2"
		} else if prime {
			word += "'"
		}
		move, err := cube.ParseMove(word)
		if err == nil {
			err = move.Validate(3)
		}
		if err != nil {
			return nil, fmt.Errorf("%q: %w", m[0], err)
		}
		if out = append(out, move); len(out) > mostTurns {
			return nil, fmt.Errorf("more than %d turns", mostTurns)
		}
	}
	return out, nil
}

// readRepeat reads the count after a closing bracket. "x2" against the bracket
// could be a count or a rotation, so it is refused; after a space it is a turn.
func readRepeat(text string) (times int, rest string, err error) {
	if glued := gluedX.FindString(text); glued != "" {
		return 0, "", fmt.Errorf("%q right after a bracket: write %q for a repeat, or put a space before a rotation", glued, ")"+glued[1:])
	}
	m := repeats.FindStringSubmatch(text)
	if m == nil {
		return 1, text, nil
	}
	rest = text[len(m[0]):]
	if rest != "" && !strings.ContainsRune(" .,()[]", rune(rest[0])) {
		if m[1] != "" && !strings.Contains(m[1], "*") {
			return 1, text, nil // a layer number, as in "(R) 2R"
		}
		return 0, "", fmt.Errorf("%q after a bracket: put a space after a repeat count", m[2]+rest[:1])
	}
	times, err = strconv.Atoi(m[2])
	if err != nil || times < 1 || times > mostTurns {
		return 0, "", fmt.Errorf("cannot repeat a bracket %s times", m[2])
	}
	return times, rest, nil
}

func unreadable(text string) error {
	word := strings.Fields(text)[0]
	if len([]rune(word)) > 20 {
		word = string([]rune(word)[:20]) + "…"
	}
	return fmt.Errorf("cannot read %q as a turn", word)
}
