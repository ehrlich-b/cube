package recon

// Reading the solve lists that timers export. The formats are csTimer's (its
// statistics text, its CSV and its backup file) and a plain list of
// "scramble<TAB>solution" lines. This file only splits a list into solves;
// ReadEntry reads one.

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The formats ReadExport tells apart, by content and never by file name.
const (
	StatsText = "csTimer statistics text"
	StatsCSV  = "csTimer CSV"
	Backup    = "csTimer backup file"
	PlainList = "scramble<TAB>solution list"
	// SolveLines is one JSON object a line, as cube gen-solves writes them.
	SolveLines = "scramble and solve JSON lines"
)

// Entry is one solve of an exported list.
type Entry struct {
	Number   int    // as the list numbers it, from 1
	Line     int    // where it starts in the file; 0 in a backup file
	Session  string // the backup file's session name
	Time     string // as csTimer writes it, such as 12.34, 14.34+ or DNF(12.34)
	Scramble string
	Solve    string // may be empty
	Comment  bool   // Solve is a free comment, which need not hold turns
	Problem  string // why this solve cannot be read, if the list itself shows it
}

const mostExport = 32 << 20

var errNoScrambles = errors.New(`this is a list of times without scrambles: in csTimer turn on "Print scramble(s) in statistics" and export again`)

// ReadExport splits an exported list into its solves and says which format it
// was.
func ReadExport(in io.Reader) ([]Entry, string, error) {
	raw, err := io.ReadAll(io.LimitReader(in, mostExport+1))
	if err != nil {
		return nil, "", err
	}
	if len(raw) > mostExport {
		return nil, "", fmt.Errorf("the file is larger than %d MB", mostExport>>20)
	}
	if !utf8.Valid(raw) {
		return nil, "", errors.New("the file is not UTF-8 text")
	}
	text := strings.ReplaceAll(strings.TrimPrefix(string(raw), "\ufeff"), "\r\n", "\n")
	trimmed := strings.TrimSpace(text)
	var entries []Entry
	var format string
	switch {
	case trimmed == "":
		return nil, "", errors.New("the file is empty")
	case isSolveLine(trimmed):
		format = SolveLines
		entries = readSolveLines(text)
	case trimmed[0] == '{':
		format = Backup
		entries, err = readBackup(trimmed)
	case strings.HasPrefix(trimmed, "No.;Time;"):
		format = StatsCSV
		entries, err = readCSV(text)
	case firstStat.MatchString(text):
		format = StatsText
		entries, err = readStats(text)
	case strings.Contains(trimmed, "csTimer"):
		return nil, "", errNoScrambles
	case strings.Contains(text, "\t"):
		format = PlainList
		entries = readList(text)
	default:
		return nil, "", errors.New("not a list this command knows: give csTimer's statistics text, CSV or backup file, or one scramble<TAB>solution per line")
	}
	if err == nil && len(entries) == 0 {
		err = errors.New("the list holds no solves")
	}
	if err != nil {
		return nil, format, fmt.Errorf("%s: %w", format, err)
	}
	return entries, format, nil
}

// solveLine is a line of the SolveLines format. Other fields are ignored.
type solveLine struct {
	ID       int     `json:"id"`
	Scramble *string `json:"scramble"`
	Solve    *string `json:"solve"`
}

// isSolveLine reports whether the first line by itself is an object with a
// scramble and a solve. A csTimer backup, even on one line, has neither.
func isSolveLine(text string) bool {
	first, _, _ := strings.Cut(text, "\n")
	var l solveLine
	return json.Unmarshal([]byte(first), &l) == nil && l.Scramble != nil && l.Solve != nil
}

// readSolveLines reads one solve a line. A broken line is that solve's problem,
// not the file's.
func readSolveLines(text string) []Entry {
	var out []Entry
	for i, line := range strings.Split(text, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		e := Entry{Number: len(out) + 1, Line: i + 1}
		var l solveLine
		switch err := json.Unmarshal([]byte(line), &l); {
		case err != nil:
			e.Problem = fmt.Sprintf("line %d is not a JSON object: %v", i+1, err)
		case l.Scramble == nil || l.Solve == nil:
			e.Problem = fmt.Sprintf("line %d lacks a \"scramble\" or a \"solve\"", i+1)
		default:
			e.Scramble, e.Solve = strings.TrimSpace(*l.Scramble), strings.TrimSpace(*l.Solve)
			if l.ID > 0 {
				e.Number = l.ID
			}
		}
		out = append(out, e)
	}
	return out
}

// statTime is a time in csTimer's text export, with its penalty.
const statTime = `(?:DNF(?:\([0-9:.]+\))?|[0-9][0-9:.]*\+?)`

var (
	// A solve of the statistics text: "1. 12.34[comment]   scramble   @date".
	// The best and worst may stand in brackets, and times may show phases.
	firstStat = regexp.MustCompile(`(?m)^([0-9]+)\. \(?` + statTime)
	statHead  = regexp.MustCompile(`^\(?(` + statTime + `)(?:=[0-9:.+]+)?`)
	statDate  = regexp.MustCompile(`\s+@(?:[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9:]{8}|N/A)\s*$`)
	endOfNote = regexp.MustCompile(`\]\)?   `)
	numbered  = regexp.MustCompile(`(?m)^[0-9]+\. `)
)

// readStats starts a solve at every numbered time line outside a comment,
// whatever its number: a solve may have been cut out of the list, and lists
// may have been pasted one after another. A comment of several lines, numbered
// ones included, stays with its solve. Text that belongs to no solve is an
// error naming its line.
func readStats(text string) ([]Entry, error) {
	type start struct{ number, from, body, line int }
	var starts []start
	// Where a comment may end, found once.
	closes := endOfNote.FindAllStringIndex(text, -1)
	opened := -1 // where the last solve's comment begins, if it has one
	// unclosed reports whether that comment is still open at the line starting
	// at "to", so that a numbered line there is part of it.
	unclosed := func(to int) bool {
		if opened < 0 {
			return false
		}
		i, _ := slices.BinarySearchFunc(closes, opened, func(c []int, at int) int { return c[0] - at })
		return i == len(closes) || closes[i][1] > to
	}
	for _, m := range firstStat.FindAllStringSubmatchIndex(text, -1) {
		n, err := strconv.Atoi(text[m[2]:m[3]])
		if err != nil {
			return nil, fmt.Errorf("line %d: %q is no solve number", 1+strings.Count(text[:m[0]], "\n"), text[m[2]:m[3]])
		}
		if unclosed(m[0]) {
			continue
		}
		body := m[3] + len(". ")
		opened = -1
		// A head is a few characters; the rest of the file need not be searched.
		if head := statHead.FindString(text[body:min(len(text), body+100)]); head != "" && strings.HasPrefix(text[body+len(head):], "[") {
			opened = body + len(head)
		}
		starts = append(starts, start{n, m[0], m[3] + len(". "), 1 + strings.Count(text[:m[0]], "\n")})
	}
	// Only a list's header may stand before the first solve.
	if len(starts) > 0 {
		if m := numbered.FindStringIndex(text[:starts[0].from]); m != nil {
			return nil, fmt.Errorf("line %d: a numbered line that is no solve", 1+strings.Count(text[:m[0]], "\n"))
		}
	}
	var out []Entry
	for i, s := range starts {
		to := len(text)
		if i+1 < len(starts) {
			to = starts[i+1].from
		}
		body := text[s.body:to]
		head := statHead.FindStringSubmatch(body)
		if head == nil {
			return nil, fmt.Errorf("line %d: no time", s.line)
		}
		e := Entry{Number: s.number, Line: s.line, Time: head[1], Comment: true}
		rest := body[len(head[0]):]
		if strings.HasPrefix(rest, "[") {
			// Comments may hold "]", scrambles do not: cut at the last one.
			ends := endOfNote.FindAllStringIndex(rest, -1)
			if ends == nil {
				return nil, fmt.Errorf("line %d: %w", s.line, errNoScrambles)
			}
			cut := ends[len(ends)-1]
			e.Solve, rest = rest[1:cut[0]], rest[cut[1]:]
		} else {
			rest = strings.TrimPrefix(rest, ")")
		}
		// The scramble and its date end the line. Only the header of the next
		// list may follow.
		rest, after, _ := strings.Cut(rest, "\n")
		rest = statDate.ReplaceAllString(strings.TrimRight(rest, " "), "")
		if stray := strayLine(after); stray >= 0 {
			line := 1 + strings.Count(text[:to-len(after)], "\n") + stray
			e.Problem = fmt.Sprintf("line %d belongs to no solve: %q", line, shortened(strings.Split(after, "\n")[stray]))
		}
		if e.Scramble = strings.TrimSpace(rest); e.Scramble == "" {
			return nil, fmt.Errorf("line %d: %w", s.line, errNoScrambles)
		}
		out = append(out, e)
	}
	return out, nil
}

// strayLine finds, in the text after a solve's line, the first line that is
// neither blank nor part of a following list's header, which csTimer opens with
// a line naming itself and which holds no numbered line. It returns -1 if all
// is well.
func strayLine(after string) int {
	header := false
	for i, line := range strings.Split(after, "\n") {
		switch t := strings.TrimSpace(line); {
		case t == "":
		case numbered.MatchString(line):
			return i
		case strings.Contains(t, "csTimer"):
			header = true
		case !header:
			return i
		}
	}
	return -1
}

func shortened(line string) string {
	if r := []rune(line); len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return line
}

// readCSV reads csTimer's semicolon list. It quotes a field only when the field
// holds ";" or a line end, so a comment that merely starts with a quote mark
// stands bare, which encoding/csv cannot read.
func readCSV(text string) ([]Entry, error) {
	line, rest := 1, strings.TrimLeft(text, " \n")
	line += strings.Count(text[:len(text)-len(rest)], "\n")
	var header []string
	var out []Entry
	for rest != "" {
		from := line
		var fields []string
		for {
			field, n := csvField(rest)
			// Only the comment can leave a doubt: csTimer quotes a field that
			// holds ";" or a line end and no other, so a bare comment may
			// itself start with a quote mark.
			if len(fields) == commentColumn && header != nil {
				field, n = commentField(rest, fields[0], len(header)-commentColumn-1)
			}
			line += strings.Count(rest[:n], "\n")
			fields, rest = append(fields, field), rest[n:]
			if rest == "" || rest[0] == '\n' {
				break
			}
			rest = rest[1:] // the ";"
		}
		if rest != "" {
			rest, line = rest[1:], line+1
		}
		if len(fields) == 1 && strings.TrimSpace(fields[0]) == "" {
			continue
		}
		if header == nil {
			header = fields
			if len(header) < 4 || header[2] != "Comment" || header[3] != "Scramble" {
				return nil, errors.New("the columns are not No.;Time;Comment;Scramble")
			}
			continue
		}
		if len(fields) < 4 {
			return nil, fmt.Errorf("line %d: %d columns, want at least 4", from, len(fields))
		}
		n, err := strconv.Atoi(fields[0])
		if err != nil {
			return nil, fmt.Errorf("line %d: %q is no solve number", from, fields[0])
		}
		out = append(out, Entry{Number: n, Line: from, Time: fields[1], Solve: fields[2], Scramble: fields[3], Comment: true})
	}
	return out, nil
}

const commentColumn = 2

// commentField reads a comment column of the row numbered number, which has
// after more columns behind it. It is read as quoted only if that leaves those
// columns in place and does not swallow the next row; else it stands bare.
func commentField(text, number string, after int) (field string, n int) {
	field, n = csvField(text)
	if !strings.HasPrefix(text, `"`) || n > 0 && text[:n] == field {
		return field, n // already bare
	}
	next, err := strconv.Atoi(number)
	if err == nil && !strings.Contains(field, "\n"+strconv.Itoa(next+1)+";") {
		rest, left := text[n:], after
		for ; left > 0 && strings.HasPrefix(rest, ";"); left-- {
			_, used := csvField(rest[1:])
			rest = rest[1+used:]
		}
		if left == 0 && (rest == "" || rest[0] == '\n') {
			return field, n
		}
	}
	if n = strings.IndexAny(text, ";\n"); n < 0 {
		n = len(text)
	}
	return text[:n], n
}

// csvField reads the field at the start of text and returns how many bytes of
// it were used.
func csvField(text string) (field string, n int) {
	if strings.HasPrefix(text, `"`) {
		var b strings.Builder
		for i := 1; i < len(text); i++ {
			if text[i] != '"' {
				b.WriteByte(text[i])
				continue
			}
			if strings.HasPrefix(text[i:], `""`) {
				b.WriteByte('"')
				i++
				continue
			}
			end := i+1 == len(text) || text[i+1] == ';' || text[i+1] == '\n'
			if end && strings.ContainsAny(b.String(), ";\n") {
				return b.String(), i + 1
			}
			break
		}
	}
	if n = strings.IndexAny(text, ";\n"); n < 0 {
		n = len(text)
	}
	return text[:n], n
}

var sessionKey = regexp.MustCompile(`^session([0-9]+)$`)

// readBackup reads csTimer's "export to file": one list per session, each
// solve as [[penalty,ms,…],scramble,comment,when,[solution,puzzle]].
func readBackup(text string) ([]Entry, error) {
	var file map[string]json.RawMessage
	if err := json.Unmarshal([]byte(text), &file); err != nil {
		return nil, fmt.Errorf("broken JSON: %w", err)
	}
	// unwrap decodes a value that may also come as a string holding JSON.
	unwrap := func(raw json.RawMessage, into any) error {
		var s string
		if json.Unmarshal(raw, &s) == nil {
			if s == "" {
				return nil
			}
			raw = json.RawMessage(s)
		}
		return json.Unmarshal(raw, into)
	}
	var properties struct {
		SessionData json.RawMessage `json:"sessionData"`
	}
	var names map[string]struct {
		Name any `json:"name"`
	}
	if raw := file["properties"]; raw != nil && unwrap(raw, &properties) == nil && properties.SessionData != nil {
		_ = unwrap(properties.SessionData, &names) // names are a nicety
	}
	var sessions []int
	for key := range file {
		if m := sessionKey.FindStringSubmatch(key); m != nil {
			n, err := strconv.Atoi(m[1])
			if err != nil {
				return nil, fmt.Errorf("%s: %w", key, err)
			}
			sessions = append(sessions, n)
		}
	}
	slices.Sort(sessions)
	var out []Entry
	for _, session := range sessions {
		key := fmt.Sprintf("session%d", session)
		var solves [][]json.RawMessage
		if err := unwrap(file[key], &solves); err != nil {
			return nil, fmt.Errorf("%s: %w", key, err)
		}
		name := strconv.Itoa(session)
		if n := names[name].Name; n != nil && fmt.Sprint(n) != name {
			name = fmt.Sprintf("%s %v", name, n)
		}
		for i, solve := range solves {
			e := Entry{Number: i + 1, Session: name, Comment: true}
			var times []float64
			if len(solve) < 2 || json.Unmarshal(solve[0], &times) != nil || len(times) < 2 || json.Unmarshal(solve[1], &e.Scramble) != nil {
				return nil, fmt.Errorf("%s solve %d: not [[penalty,time],scramble,…]", key, i+1)
			}
			e.Time = shownTime(int(times[0]), int(times[1]))
			if len(solve) > 2 {
				_ = json.Unmarshal(solve[2], &e.Solve)
			}
			if len(solve) > 4 {
				smartCube(&e, solve[4])
			}
			out = append(out, e)
		}
	}
	return out, nil
}

// smartCube prefers the turns a smart cube recorded to the comment.
func smartCube(e *Entry, raw json.RawMessage) {
	var record []any
	if json.Unmarshal(raw, &record) != nil || len(record) == 0 {
		return
	}
	turns, _ := record[0].(string)
	if strings.TrimSpace(turns) == "" {
		return
	}
	e.Solve, e.Comment = turns, false
	if len(record) > 1 {
		if puzzle, ok := record[1].(string); ok && puzzle != "" && !strings.HasPrefix(puzzle, "333") {
			e.Problem = fmt.Sprintf("a smart-cube solve of puzzle %q, not a 3×3", puzzle)
		}
	}
}

// shownTime writes a time as csTimer does, cut to hundredths.
func shownTime(penalty, ms int) string {
	clock := func(ms int) string {
		s := fmt.Sprintf("%.2f", float64(ms%60000/10)/100)
		if ms >= 60000 {
			return fmt.Sprintf("%d:%05s", ms/60000, s)
		}
		return s
	}
	switch {
	case penalty < 0:
		return "DNF(" + clock(ms) + ")"
	case penalty > 0:
		return clock(ms+penalty) + "+"
	}
	return clock(ms)
}

// readList reads one solve a line, the scramble, a tab and the solution. Blank
// lines and lines starting with # are skipped.
func readList(text string) []Entry {
	var out []Entry
	for i, line := range strings.Split(text, "\n") {
		if t := strings.TrimSpace(line); t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		e := Entry{Number: len(out) + 1, Line: i + 1}
		if fields := strings.Split(line, "\t"); len(fields) != 2 {
			e.Problem = fmt.Sprintf("line %d has %d tabs, want one between the scramble and the solution", i+1, len(fields)-1)
		} else {
			e.Scramble, e.Solve = strings.TrimSpace(fields[0]), strings.TrimSpace(fields[1])
		}
		out = append(out, e)
	}
	return out
}

// ExportHold is the hold to assume for a list in this format: csTimer scrambles
// are competition scrambles. Plain lists and generated files use this repo's
// own hold.
func ExportHold(format string) string {
	if format == PlainList || format == SolveLines {
		return DefaultHold
	}
	return CompetitionHold
}

// solveTurns is how many turns a free comment must hold before a mistake in it
// is reported. With fewer it is taken for prose: "DNF", "Bad", "Sub 10" and
// "Dropped it" all hold letters that are turns, and no solve is this short.
const solveTurns = 8

// runTurns is how many turns in a row make part of an unreadable word count:
// prose holds letters that are turns, but seldom several together.
const runTurns = 4

// turnsIn counts the turns a text holds, comments aside: all those of each word
// that can be read by itself, and of any other word, such as a solve typed
// without spaces that has a mistake in it, each run of runTurns or more.
func turnsIn(text string) (n int) {
	clean, _ := scrub([]rune(text))
	for _, word := range strings.FieldsFunc(string(clean), func(c rune) bool { return strings.ContainsRune(" ()[],.:;", c) }) {
		if moves, err := ParseSolve(word); err == nil {
			n += len(moves)
			continue
		}
		run := 0
		for word != "" {
			turn := oneTurn.FindString(word)
			if turn != "" {
				run++
				word = word[len(turn):]
				continue
			}
			if run >= runTurns {
				n += run
			}
			run = 0
			_, size := utf8.DecodeRuneInString(word)
			word = word[size:]
		}
		if run >= runTurns {
			n += run
		}
	}
	return n
}

// ReadEntry reads one solve of a list. It returns no reading and no error for
// a solve that records no turns: an empty solution, or a comment in prose.
func ReadEntry(hold string, e Entry) (*Reading, error) {
	if e.Problem != "" {
		return nil, errors.New(e.Problem)
	}
	turns, err := ParseSolve(e.Solve)
	if err != nil && e.Comment && turnsIn(e.Solve) < solveTurns {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("solve: %w", err)
	}
	if len(turns) == 0 {
		return nil, nil
	}
	if strings.TrimSpace(e.Scramble) == "" {
		return nil, errors.New("no scramble")
	}
	reading, err := ReadText(hold, e.Scramble, e.Solve)
	if err != nil {
		return nil, err
	}
	return &reading, nil
}
