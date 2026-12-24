package recon

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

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

// A timer's time stamp: seconds with decimals, or minutes and seconds, as
// 12.34, 1:02.34, 1:02:03.45, 0:12, 14.34+ or DNF(12.34), bare or in brackets.
const (
	clock = `(?:(?:[0-9]{1,2}:){0,2}[0-9]{1,3}\.[0-9]{2,3}|[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?(?:\.[0-9]{1,3})?)`
	timed = `(?:DNF\(` + clock + `\)|` + clock + `\+?)`
)

var (
	stamp = regexp.MustCompile(`^ *(?:\[` + timed + `\]|\(` + timed + `\)|` + timed + `)(?: *[:|-])?(?: |$)`)
	// When a smart cube made the turn, in milliseconds.
	moveTime = regexp.MustCompile(`^@[0-9]+`)
	// One turn: layer count, letter, w, then an amount and primes in either order.
	oneTurn = regexp.MustCompile(`^([0-9]*)([RUFDLBMESxyzrufdlb])(w?)(?:([1-3])('?)|(')([1-3]?))?`)
	// How often a bracket is made. A bare number, or one after "*".
	gluedX  = regexp.MustCompile(`^x[0-9]+`)
	repeats = regexp.MustCompile(`^(\s*\*\s*|\s*)([0-9]+)`)
)

// mostTurns bounds a solve once its repeats are written out.
const mostTurns = 2000

// scrub readies pasted text for the parser, rune for rune, so that positions
// stay those of the text as written: look-alike primes become ', every kind of
// space and line end a space, and comments and time stamps blanks. A /* never
// closed blanks the rest, and its offset is returned; else unclosed is -1.
func scrub(written []rune) (out []rune, unclosed int) {
	out, unclosed = make([]rune, len(written)), -1
	for i, c := range written {
		switch {
		case strings.ContainsRune("’′‘´ʼʹ‛`", c):
			c = '\''
		case c == '×':
			c = '*'
		case c == '\r' || c == '\u2028' || c == '\u2029':
			c = '\n'
		case c != '\n' && (unicode.IsSpace(c) || c == '\ufeff' || c == '\u200b'):
			c = ' '
		}
		out[i] = c
	}
	pair := func(i int, a, b rune) bool { return i+1 < len(out) && out[i] == a && out[i+1] == b }
	for i := 0; i < len(out); i++ {
		switch {
		case pair(i, '/', '/'):
			for ; i < len(out) && out[i] != '\n'; i++ {
				out[i] = ' '
			}
			i--
		case pair(i, '/', '*'):
			from := i
			for i += 2; i < len(out) && !pair(i, '*', '/'); i++ {
			}
			to := i + 2 // past the closing */
			if i >= len(out) {
				unclosed, to = from, len(out)
			}
			for i = from; i < to; i++ {
				if out[i] != '\n' {
					out[i] = ' '
				}
			}
			i--
		}
	}
	lines := strings.Split(string(out), "\n")
	for i, line := range lines {
		if m := stamp.FindString(line); m != "" { // ASCII, so a byte is a rune
			lines[i] = strings.Repeat(" ", len(m)) + line[len(m):]
		}
	}
	return []rune(strings.Join(lines, " ")), unclosed
}

// position names the line and column, both from 1 and in characters, of a rune.
func position(written []rune, offset int) string {
	line, column := 1, 1
	for i, c := range written[:offset] {
		column++
		if c == '\n' || c == '\u2028' || c == '\u2029' || c == '\r' && (i+1 >= len(written) || written[i+1] != '\n') {
			line, column = line+1, 1
		}
	}
	return fmt.Sprintf("line %d, column %d", line, column)
}

// ParseError is text that cannot be read as turns. Turn counts the turns as
// written, before repeats are written out, from 1.
type ParseError struct {
	Turn  int
	Where string // "line 1, column 5"
	msg   string
}

func (e *ParseError) Error() string {
	return fmt.Sprintf("%s (turn %d, %s)", e.msg, e.Turn, e.Where)
}

// ParseSolve accepts the notation people write solves in: Rw or r, R3 for R',
// turns with or without spaces, "." for a pause, brackets around triggers with
// a repeat count, // and /* */ comments, a timer's time stamp at the start of a
// line, and a smart cube's @milliseconds after a turn. Comments are dropped,
// never believed. Repeats come back written out. What could mean two things is
// an error, a *ParseError that says where.
func ParseSolve(text string) ([]cube.Move, error) {
	written := []rune(text)
	clean, unclosed := scrub(written)
	turns := 0 // as written
	failAt := func(offset int, format string, a ...any) error {
		return &ParseError{turns + 1, position(written, offset), fmt.Sprintf(format, a...)}
	}
	rest := string(clean)
	offset := func() int { return len(clean) - utf8.RuneCountInString(rest) }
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
				return nil, failAt(offset(), "square brackets with %q in them stand for more turns than they show: write those turns out in full", rest[:1])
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
				return nil, failAt(offset(), "%s", err)
			}
			if after != rest && from == len(out) {
				return nil, failAt(offset(), "a repeat count with no bracketed turns before it")
			}
			once := out[from:len(out):len(out)]
			if len(out)+len(once)*(times-1) > mostTurns {
				return nil, failAt(offset(), "more than %d turns once repeats are written out", mostTurns)
			}
			rest = after
			for ; times > 1; times-- {
				out = append(out, once...)
			}
			continue
		}
		token := rest
		// at is counted only for a mistake: counting it for every turn would
		// take time as the square of the text.
		where := func() int { return len(clean) - utf8.RuneCountInString(token) }
		// unreadable names the whole word the bad characters sit in.
		unreadable := func() error {
			at := where()
			from, to := at, at
			for from > 0 && !strings.ContainsRune(" ([", clean[from-1]) {
				from--
			}
			for to < len(clean) && clean[to] != ' ' {
				to++
			}
			short := func(word []rune) string {
				w := strings.TrimRight(string(word), ")]")
				if w == "" {
					w = string(word)
				}
				if r := []rune(w); len(r) > 20 {
					w = string(r[:20]) + "…"
				}
				return w
			}
			bad, word := short(written[at:to]), short(written[from:to])
			if bad == word {
				return failAt(at, "cannot read %q as a turn", bad)
			}
			return failAt(at, "cannot read %q in %q", bad, word)
		}
		m := oneTurn.FindStringSubmatch(rest)
		if m == nil {
			return nil, unreadable()
		}
		after := rest[len(m[0]):]
		if after != "" && strings.ContainsRune("0123456789'", rune(after[0])) {
			return nil, unreadable()
		}
		name, amount, prime := m[2], m[4]+m[7], m[5]+m[6] != ""
		if strings.Contains("rufdlb", name) {
			if m[3] != "" {
				return nil, unreadable()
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
			return nil, failAt(where(), "%q: %s", m[0], err)
		}
		if out = append(out, move); len(out) > mostTurns {
			return nil, failAt(where(), "more than %d turns", mostTurns)
		}
		turns++
		rest = after[len(moveTime.FindString(after)):]
	}
	if unclosed >= 0 { // reported last, so that an earlier mistake comes first
		return nil, failAt(unclosed, "a /* comment is never closed")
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
