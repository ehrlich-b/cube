package recon

import (
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/ehrlich-b/cube/internal/cube"
)

// singleTurns lists every turn one token can make, plainest spelling first.
var singleTurns = sync.OnceValue(func() map[state]string {
	out := map[state]string{}
	for _, name := range strings.Fields("U R F L D B Uw Rw Fw Lw Dw Bw M E S x y z") {
		for _, suffix := range []string{"", "'", "2"} {
			if turn := mustTurn(name + suffix); out[turn] == "" {
				out[turn] = name + suffix
			}
		}
	}
	return out
})

// mend is one change that would make an unsolved solve end solved.
type mend struct {
	before, after int    // tokens ahead of the place, and tokens up to where the solve goes on
	word          string // the turn to put there, or empty for none
	text          string
}

// made is the solve with the change in it.
func (m mend) made(solve []cube.Move) ([]cube.Move, error) {
	out := slices.Clone(solve[:m.before])
	if m.word != "" {
		turn, err := cube.ParseMove(m.word)
		if err != nil {
			return nil, err
		}
		out = append(out, turn)
	}
	return append(out, solve[m.after:]...), nil
}

// mends looks for the one turn that keeps the cube from being solved: a token
// turned the wrong way, or else a last turn that is missing, a token that
// should be another turn or none, or one missing on the way. More than one place can fit; all of the first
// kind found are returned, in order.
func mends(scramble, solve []cube.Move) ([]mend, error) {
	at := identity()
	for _, m := range scramble {
		turn, err := turnState(m)
		if err != nil {
			return nil, err
		}
		at = mul(at, turn)
	}
	path, turns := []state{at}, []state{}
	for _, m := range solve {
		turn, err := turnState(m)
		if err != nil {
			return nil, err
		}
		at = mul(at, turn)
		path, turns = append(path, at), append(turns, turn)
	}
	rest := make([]state, len(solve)+1) // the turns from each token to the end
	rest[len(solve)] = identity()
	for i := len(solve) - 1; i >= 0; i-- {
		rest[i] = mul(turns[i], rest[i+1])
	}
	// between lists what would have to stand between two stretches of the
	// solve for it to end solved, in any grip.
	between := func(from, to int) (words []string, nothing bool) {
		back, on := path[from].inverse(), rest[to].inverse()
		for _, grip := range rotations {
			need := mul(mul(back, grip), on)
			if word := singleTurns()[need]; word != "" {
				words = append(words, word)
			}
			nothing = nothing || need == identity()
		}
		return words, nothing
	}
	const ends = "the solve would end solved"
	var turned, other, extra, missing []mend
	for i, m := range solve {
		words, nothing := between(i, i+1)
		for _, word := range words {
			one := mend{i, i + 1, word, fmt.Sprintf("turn %d (%s) may be wrong: with %s there %s", i+1, m, word, ends)}
			if strings.TrimRight(word, "'2") == strings.TrimRight(m.String(), "'2") {
				turned = append(turned, one)
			} else {
				other = append(other, one)
			}
		}
		if nothing {
			extra = append(extra, mend{i, i + 1, "", fmt.Sprintf("turn %d (%s) may be one too many: without it %s", i+1, m, ends)})
		}
		if words, _ := between(i, i); len(words) > 0 {
			missing = append(missing, mend{i, i, words[0], fmt.Sprintf("a turn may be missing before turn %d (%s): with %s there %s", i+1, m, words[0], ends)})
		}
	}
	var last []mend
	if words, _ := between(len(solve), len(solve)); len(words) > 0 {
		last = []mend{{len(solve), len(solve), words[0], fmt.Sprintf("the solve may stop one turn short: with %s at the end it would end solved", words[0])}}
	}
	for _, found := range [][]mend{turned, last, other, extra, missing} {
		if len(found) > 0 {
			return found, nil
		}
	}
	return nil, nil
}

const shortNote = "stops one top turn short"

// doubtUnsolved warns that a wrong turn may have wrecked what follows it. When
// one change would mend the solve, it marks the steps that end after that
// place. If no step ended before it, nothing shows what the solve was built
// on, so no step is named at all.
func (r *Reading) doubtUnsolved(found []mend, tokens int) {
	if slices.Contains(r.Steps[len(r.Steps)-1].Notes, shortNote) {
		return // that is all that is wrong
	}
	if len(found) == 0 {
		switch {
		case r.Method == "":
		case len(r.Steps) == 1 || r.Steps[1].Step == Unread:
			r.Caution = "one finished step alone does not show the method; it may stand by luck"
		default:
			r.Caution = "if a turn is wrong or missing, steps named after it may stand by luck"
		}
		return
	}
	var texts []string
	for _, one := range found {
		texts = append(texts, one.text)
	}
	r.Caution = strings.Join(texts, "; or ")
	if r.Steps[0].End > found[len(found)-1].before {
		r.Method, r.Steps = "", []Step{{Step: Unread, End: tokens, Notes: []string{"no step finishes before the turn that may be wrong"}}}
		return
	}
	for i := range r.Steps {
		s := &r.Steps[i]
		if s.Step == Unread || s.End <= found[0].before {
			continue
		}
		if s.Caution != "" {
			s.Caution += "; "
		}
		s.Caution += "ends after the turn that may be wrong, so it may stand by luck"
	}
}
