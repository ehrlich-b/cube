package recon

// A better option for each step: the site's published algorithm for the case
// that was read, the shortest turns a search finds, and, at OLL, one algorithm
// that finishes the whole last layer. Each is replayed from the cube as it
// stood when the step began, and kept only if it gets everything the step got,
// in fewer turns. docs/RECON.md has the rules.

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/ehrlich-b/cube/internal/cube"
)

// SearchLimit is how long one search may run unless the caller says otherwise.
const SearchLimit = time.Second

// SearchDepth is the most turns a search tries, but for the last six edges of Roux.
const SearchDepth = 10

// EndDepth is the most for the last six edges of Roux, which take only two
// kinds of turn.
const EndDepth = 14

// The kinds of option.
const (
	KindPublished = "published" // an algorithm a page of the site lists
	KindSearch    = "search"    // turns a search found
	KindOneLook   = "one-look"  // one listed algorithm that ends the last layer
)

// Option is a shorter way to do a step.
type Option struct {
	Kind string `json:"kind"`
	Page string `json:"page,omitempty"` // the site's page that lists it
	// Tier is who it comes from: lead, known or listed are algorithms people
	// are shown as such, computer was found by the site's computer search.
	Tier string `json:"tier,omitempty"`
	// First is turns to make before Moves. The step began part-way through a
	// written turn, and these put the cube where it began.
	First string `json:"first,omitempty"`
	Moves string `json:"moves"` // as held when the step begins
	HTM   int    `json:"htm"`
	STM   int    `json:"stm"`
	// What it saves on the step as done, counting First and any turn that had
	// merged with the next step.
	SavedHTM int      `json:"saved_htm"`
	SavedSTM int      `json:"saved_stm"`
	Covers   []string `json:"covers,omitempty"` // the steps it replaces, when more than this one
}

// Reference is the first algorithm of the page for the case that was read.
type Reference struct {
	Page string `json:"page"`
	HTM  int    `json:"htm"`
	STM  int    `json:"stm"`
}

// Better is what Improve found for one step. An absent option means none
// shorter was found, or none was looked for: Note says which.
type Better struct {
	Published       *Reference `json:"published,omitempty"`
	Listed          *Option    `json:"listed,omitempty"`            // the shortest the site's pages show people
	Computer        *Option    `json:"computer,omitempty"`          // a computer-found one, when shorter still
	Search          *Option    `json:"search,omitempty"`            // the shortest the search found
	OneLook         *Option    `json:"one_look,omitempty"`          // OLL and PLL in one known algorithm
	OneLookComputer *Option    `json:"one_look_computer,omitempty"` // or a computer-found one, when shorter still
	SearchStopped   bool       `json:"search_stopped,omitempty"`    // the search ran out of time
	Note            string     `json:"note,omitempty"`
}

// The notes of a step with no option.
const (
	NothingShorter = "nothing shorter found"
	NotSearched    = "not searched: no step is named"
	notBoth        = "not searched: two blocks were finished by the same turns"
	notCounted     = "not searched: the turns merged at its ends cannot be counted"
)

// Best is the shortest option for the step alone, or nil.
func (b *Better) Best() *Option {
	var best *Option
	for _, o := range []*Option{b.Listed, b.Search, b.Computer} {
		if o != nil && (best == nil || shorterThan(*o, *best)) {
			best = o
		}
	}
	return best
}

var tierRank = map[string]int{tierLead: 0, tierKnown: 1, tierListed: 2, "": 3, tierComputer: 4}

// shorterThan ranks two options: face turns saved, slice turns saved, then an
// algorithm people know, then fewer rotations to write.
func shorterThan(a, b Option) bool {
	for _, d := range []int{a.SavedHTM - b.SavedHTM, a.SavedSTM - b.SavedSTM, tierRank[b.Tier] - tierRank[a.Tier], len(b.First) - len(a.First), len(b.Moves) - len(a.Moves)} {
		if d != 0 {
			return d > 0
		}
	}
	return false
}

// attempt is one step being bettered: the cube and the hand as it began, what
// must stand afterwards, and the turns it has to beat.
type attempt struct {
	on       plan
	start    state // centers home
	grip     state // the hand: the cube as held is start then grip
	done     parts
	solved   bool // the step left the cube solved
	htm, stm int  // as done
	// Turns that had merged with a neighbouring step and come back when this
	// one is replaced.
	joinHTM, joinSTM int
	first            string // those at the start, written for the hand
}

// stands reports whether a cube, centers home, has everything the step got.
func (a *attempt) stands(end state) bool {
	if a.solved {
		return end.solved()
	}
	return slices.ContainsFunc(a.on.rest(view(end, a.on.hold)), func(p parts) bool { return p&a.done == a.done })
}

// follow says what turns written for the hand do to a cube with centers home,
// and how many they are.
func (a *attempt) follow(moves []cube.Move) (end state, htm, stm int) {
	held := a.grip
	for _, m := range moves {
		t, err := turnState(m)
		if err != nil {
			return identity(), 0, 0
		}
		held = mul(held, t)
		h, s := turnCount(m)
		htm, stm = htm+h, stm+s
	}
	return mul(a.start, byCenters(held)), htm, stm
}

// accept is the only way into the output: it replays the turns from where the
// step began, and takes them only if everything the step got is there at the
// end and they are shorter. Shorter is fewer in one count and no more in the
// other.
func (a *attempt) accept(kind, page, tier, text string) (Option, bool) {
	moves, err := ParseSolve(text)
	if err != nil {
		return Option{}, false
	}
	end, htm, stm := a.follow(moves)
	o := Option{Kind: kind, Page: page, Tier: tier, First: a.first, Moves: text, HTM: htm, STM: stm, SavedHTM: a.htm - htm - a.joinHTM, SavedSTM: a.stm - stm - a.joinSTM}
	if o.SavedHTM < 0 || o.SavedSTM < 0 || o.SavedHTM+o.SavedSTM == 0 || !a.stands(end) {
		return Option{}, false
	}
	return o, true
}

// offer keeps the option in slot if it is shorter than what is there.
func (a *attempt) offer(slot **Option, kind, page, tier, text string) {
	if o, ok := a.accept(kind, page, tier, text); ok && (*slot == nil || shorterThan(o, **slot)) {
		*slot = &o
	}
}

var topWords = [4]string{"", "U", "U2", "U'"}

func topQuarters(word string) int { return slices.Index(topWords[1:], word) + 1 }

// compose puts a page's algorithm after a rotation and a top turn and before
// another, joining top turns that meet.
func compose(rotation string, before int, moves string, after int) string {
	words := strings.Fields(moves)
	join := func(at, quarters int) {
		word := topWords[(topQuarters(words[at])+quarters)%4]
		if word == "" {
			words = slices.Delete(words, at, at+1)
		} else {
			words[at] = word
		}
	}
	if before > 0 {
		if len(words) > 0 && topQuarters(words[0]) > 0 {
			join(0, before)
		} else {
			words = slices.Insert(words, 0, topWords[before])
		}
	}
	if after > 0 {
		if n := len(words); n > 0 && topQuarters(words[n-1]) > 0 {
			join(n-1, after)
		} else {
			words = append(words, topWords[after])
		}
	}
	return strings.Join(append(strings.Fields(rotation), words...), " ")
}

// The ways to hold a cube as rotations to write, fewest first.
var gripWords = func() (out []string) {
	seen := map[state]bool{}
	for _, first := range []string{"", "y", "y2", "y'"} {
		for _, roll := range []string{"", "x2", "x", "x'", "z", "z'"} {
			for _, words := range []string{strings.TrimSpace(roll + " " + first), strings.TrimSpace(first + " " + roll)} {
				if s := mustTurn(words); !seen[s] {
					seen[s] = true
					out = append(out, words)
				}
			}
		}
	}
	slices.SortStableFunc(out, func(a, b string) int { return len(strings.Fields(a)) - len(strings.Fields(b)) })
	return out
}()

// bottomUp is the shortest rotation that brings the plan's bottom to the bottom
// of the hand.
func (a *attempt) bottomUp(grip state) string {
	bottom := at(d, 1, 1)
	for _, words := range gripWords {
		if mul(grip, mustTurn(words))[bottom] == a.on.hold[bottom] {
			return words
		}
	}
	return ""
}

// handWords writes, for the hand, a turn of the cube with centers home: one
// face, or two opposite ones.
func (a *attempt) handWords(turn state) (words []string, ok bool) {
	held := mul(mul(a.grip.inverse(), turn), a.grip)
	axis, ok := axisTurns[held]
	if !ok {
		return nil, held == identity()
	}
	for i, n := range []int{axis.a, axis.b} {
		if n > 0 {
			words = append(words, cube.Face(layerPairs[axis.axis][i]).String()+[4]string{"", "", "2", "'"}[n])
		}
	}
	return words, true
}

// Improve looks for a shorter way to do each step of a reading that Read or
// ReadText made, and puts what it finds on the step. No search runs longer
// than limit; zero means SearchLimit.
func (r *Reading) Improve(limit time.Duration) error {
	if r.scramble == nil && r.solve == nil {
		return errors.New("recon: this reading was not made by Read, so there is nothing to better")
	}
	if limit <= 0 {
		limit = SearchLimit
	}
	// The cube as held after each token of the solve.
	raw := identity()
	apply := func(m cube.Move) error {
		t, err := turnState(m)
		if err == nil {
			raw = mul(raw, t)
		}
		return err
	}
	for _, m := range r.scramble {
		if err := apply(m); err != nil {
			return err
		}
	}
	held := []state{raw}
	for _, m := range r.solve {
		if err := apply(m); err != nil {
			return err
		}
		held = append(held, raw)
	}
	for i := range r.Steps {
		s := &r.Steps[i]
		b := &Better{}
		s.Better = b
		switch {
		case s.Step == Unread:
			b.Note = NotSearched
			continue
		case s.Skip || s.HTM == 0:
			b.Note = NothingShorter
			continue
		}
		a, ok := r.attempt(s, s, held)
		if !ok {
			b.Note = notCounted
			continue
		}
		switch s.Step {
		case Cross:
			r.search(a, b, limit)
		case Pair:
			r.pairPublished(a, b, s, held)
			r.search(a, b, limit)
		case OLL, PLL:
			layerPublished(a, b, s)
			if s.Step == OLL && i+1 < len(r.Steps) && r.Steps[i+1].Step == PLL && !r.Steps[i+1].Skip {
				r.oneLook(b, s, &r.Steps[i+1], held)
			}
		case CMLL:
			cornerPublished(a, b)
		case FirstBlock, NextBlock:
			if !blockSearch(a, b, limit) {
				b.Note = notBoth
				continue
			}
		case EO, Sides, LastFour:
			endSearch(a, b, limit)
		}
		// A computer's algorithm is worth naming only beyond the others.
		if b.Computer != nil && b.Listed != nil && !moreSaved(*b.Computer, *b.Listed) {
			b.Computer = nil
		}
		if b.OneLookComputer != nil && b.OneLook != nil && !moreSaved(*b.OneLookComputer, *b.OneLook) {
			b.OneLookComputer = nil
		}
		if b.Best() == nil && b.OneLook == nil && b.OneLookComputer == nil {
			b.Note = NothingShorter
			if b.SearchStopped {
				b.Note += " in " + limit.String()
			}
		}
	}
	return nil
}

func moreSaved(a, b Option) bool {
	return a.SavedHTM > b.SavedHTM || a.SavedHTM == b.SavedHTM && a.SavedSTM > b.SavedSTM
}

// attempt sets up the stretch from the start of one step to the end of another.
func (r *Reading) attempt(first, last *Step, held []state) (*attempt, bool) {
	from, to := first.from, last.to
	open := byCenters(held[from.token])
	a := &attempt{
		on: r.on, start: from.state, grip: mul(open.inverse(), held[from.token]),
		done: last.done, solved: to.state.solved(), htm: first.HTM, stm: first.STM,
	}
	if first != last {
		a.htm, a.stm = first.HTM+last.HTM, first.STM+last.STM
	}
	// A turn between a state the cube stood in and a hidden one.
	count := func(x, y state) (int, int, bool) {
		if x == y {
			return 0, 0, true
		}
		turn, ok := axisTurns[mul(x.inverse(), y)]
		return btoi(turn.a > 0) + btoi(turn.b > 0), 1, ok
	}
	if from.inside || from.undone {
		htm, stm, ok := count(open, from.state)
		if !ok {
			return nil, false
		}
		words, ok := a.handWords(mul(open.inverse(), from.state))
		if !ok {
			return nil, false
		}
		a.joinHTM, a.joinSTM, a.first = htm, stm, strings.Join(words, " ")
	}
	if to.undone {
		htm, stm, ok := count(byCenters(held[to.token]), to.state)
		if !ok {
			return nil, false
		}
		a.joinHTM, a.joinSTM = a.joinHTM+htm, a.joinSTM+stm
	}
	return a, true
}

func reference(page string) *Reference {
	lead, ok := published().lead[page]
	if !ok {
		return nil
	}
	return &Reference{Page: page, HTM: lead.htm, STM: lead.stm}
}

// pairPublished tries every way the page of the pair's case lists, written for
// the slot the pair goes into as the hand has it.
func (r *Reading) pairPublished(a *attempt, b *Better, s *Step, held []state) {
	if len(s.Parts) != 1 {
		return // two pairs at once are no one case
	}
	slot := 0
	for slot < 4 && a.on.pairName(slot) != s.Parts[0] {
		slot++
	}
	// The case is met where the step begins, or, when a piece had to be got
	// out first, part-way: then the solver's own turns lead up to it.
	prefix, grip := "", a.grip
	found, ok := pairCase(view(a.start, a.on.hold), slot)
	if !ok && !s.from.inside && !s.from.undone {
		for token := s.from.token + 1; token < s.to.token && !ok; token++ {
			now := view(byCenters(held[token]), a.on.hold)
			if cfopRest(now) == nil {
				continue
			}
			if found, ok = pairCase(now, slot); ok {
				prefix = cube.FormatMoves(r.solve[s.from.token:token])
				grip = mul(byCenters(held[token]).inverse(), held[token])
			}
		}
	}
	if !ok {
		return
	}
	rotation := a.bottomUp(grip)
	// Where the slot is in the hand.
	seat := mul(grip, mustTurn(rotation)).inverse()[a.on.hold[pairCorner[slot][0]]]
	in := 0
	for in < 3 && !slices.Contains(pairCorner[in], int(seat)) {
		in++
	}
	page := found.ID + slotSuffixes[in]
	lead, ok := published().lead[found.ID]
	if !ok {
		return
	}
	b.Published = &Reference{Page: page, HTM: lead.htm, STM: lead.stm}
	for _, way := range published().pair[found.ID] {
		moves := slotLetters(way.moves, in)
		for top := 0; top < 4; top++ {
			text := compose(rotation, top, moves, 0)
			if prefix != "" {
				text = prefix + " " + text
			}
			a.offer(&b.Listed, KindPublished, page, way.tier, text)
		}
	}
}

// layerWays offers every listed way that ends the whole last layer from where
// the stretch began. The table says which ways solve this cube after which top
// turns.
func layerWays(a *attempt, kind string, listed, computer **Option) {
	now := view(a.start, a.on.hold)
	seen := map[string]bool{}
	for after := 0; after < 4; after++ {
		for before := 0; before < 4; before++ {
			key, ok := stickerKey(mul(mul(power(upTurn, after), now), power(upTurn, before)), layerStickers)
			if !ok {
				return // the first two layers are not done
			}
			for _, way := range published().layer[key] {
				for _, rotation := range gripWords {
					text := compose(rotation, before, way.moves, after)
					if seen[text] {
						continue
					}
					seen[text] = true
					slot := listed
					if way.tier == tierComputer {
						slot = computer
					}
					a.offer(slot, kind, way.page, way.tier, text)
				}
			}
		}
	}
}

// layerPublished tries the ways for an OLL or a PLL.
func layerPublished(a *attempt, b *Better, s *Step) {
	b.Published = reference(s.Case)
	if s.Step == PLL {
		layerWays(a, KindPublished, &b.Listed, &b.Computer)
		return
	}
	for _, way := range published().oll[s.Case] {
		slot := &b.Listed
		if way.tier == tierComputer {
			slot = &b.Computer
		}
		for before := 0; before < 4; before++ {
			for _, rotation := range gripWords {
				a.offer(slot, KindPublished, way.page, way.tier, compose(rotation, before, way.moves, 0))
			}
		}
	}
}

// oneLook tries to end the whole last layer in one algorithm, against the
// turns of the OLL and the PLL together.
func (r *Reading) oneLook(b *Better, oll, pll *Step, held []state) {
	a, ok := r.attempt(oll, pll, held)
	if !ok {
		return
	}
	layerWays(a, KindOneLook, &b.OneLook, &b.OneLookComputer)
	for _, o := range []*Option{b.OneLook, b.OneLookComputer} {
		if o != nil {
			o.Covers = []string{OLL, PLL}
		}
	}
}

// cornerPublished tries the ways for the top corners once both blocks stand.
func cornerPublished(a *attempt, b *Better) {
	now := squared(view(a.start, a.on.hold))
	seen := map[string]bool{}
	for after := 0; after < 4; after++ {
		for before := 0; before < 4; before++ {
			key, ok := stickerKey(mul(mul(power(upTurn, after), now), power(upTurn, before)), cornerStickers)
			if !ok {
				continue
			}
			for _, way := range published().corner[key] {
				// The goal allows a leftover top turn, so none is added after.
				for _, rotation := range gripWords {
					text := compose(rotation, before, way.moves, 0)
					if seen[text] {
						continue
					}
					seen[text] = true
					slot := &b.Listed
					if way.tier == tierComputer {
						slot = &b.Computer
					}
					a.offer(slot, KindPublished, way.page, way.tier, text)
				}
			}
		}
	}
}

// text sets out the options under their step.
func (b *Better) text(s Step) string {
	var out strings.Builder
	line := func(label string, o *Option) {
		if o == nil {
			return
		}
		fmt.Fprintf(&out, "    %s: %d HTM, %d STM, saves %d HTM, %d STM", label, o.HTM, o.STM, o.SavedHTM, o.SavedSTM)
		if o.First != "" {
			fmt.Fprintf(&out, " (counting %s, merged with the step before)", o.First)
		}
		out.WriteString(": ")
		if o.First != "" {
			out.WriteString(o.First + ", then ")
		}
		out.WriteString(o.Moves + "\n")
	}
	named := func(o *Option) string {
		if o == nil {
			return ""
		}
		who := map[string]string{tierLead: "first on its page", tierKnown: "marked well known", tierListed: "listed", tierComputer: "computer-found"}[o.Tier]
		return o.Page + ", " + who
	}
	if p := b.Published; p != nil {
		fmt.Fprintf(&out, "    published %s: %d HTM, %d STM", p.Page, p.HTM, p.STM)
		if b.Listed == nil && b.Computer == nil && p.HTM < s.HTM {
			out.WriteString(", no shorter once the turns that set it up are counted")
		}
		out.WriteByte('\n')
	}
	line("shorter published ("+named(b.Listed)+")", b.Listed)
	line("shorter published ("+named(b.Computer)+")", b.Computer)
	line("shortest found by search", b.Search)
	line("one look for OLL and PLL ("+named(b.OneLook)+")", b.OneLook)
	line("one look for OLL and PLL ("+named(b.OneLookComputer)+")", b.OneLookComputer)
	if b.SearchStopped && b.Note == "" {
		out.WriteString("    the search stopped before it finished: a shorter way may exist\n")
	}
	if b.Note != "" {
		out.WriteString("    " + b.Note + "\n")
	}
	return out.String()
}
