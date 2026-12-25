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

// SearchDepth is the most turns a search tries, but for second blocks and the
// last six edges of Roux.
const SearchDepth = 10

// EndDepth is the most for Roux second blocks and last six edges, whose
// turns preserve the standing first block.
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
	untried         bool       // the page is named, but its ways could not be tried
}

// The notes of a step with no option.
const (
	NothingShorter = "nothing shorter found"
	NotSearched    = "not searched: no step is named"
	notBoth        = "not searched: two blocks were finished by the same turns"
	pageNotTried   = "not searched: the page's algorithms could not be tried from here; no shorter turns were found otherwise"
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
		}
		// The page is named for every case that was read, whether or not
		// anything can be tried against it.
		b.Published = r.named(s, held)
		if s.Skip || s.HTM == 0 {
			b.Note = NothingShorter // no turns are counted to this step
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
			if b.untried {
				b.Note = pageNotTried
			}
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
	if from.inside || from.undone {
		turns, ok := between(open, from.state)
		if !ok {
			return nil, false
		}
		var words []string
		for _, turn := range turns {
			w, ok := a.handWords(turn)
			if !ok {
				return nil, false
			}
			words = append(words, w...)
		}
		a.joinHTM, a.joinSTM = turnsOf(turns)
		a.first = strings.Join(words, " ")
	}
	if to.undone {
		turns, ok := between(byCenters(held[to.token]), to.state)
		if !ok {
			return nil, false
		}
		htm, stm := turnsOf(turns)
		a.joinHTM, a.joinSTM = a.joinHTM+htm, a.joinSTM+stm
	}
	return a, true
}

// between gives the fewest turns from a state the cube stood in to a hidden
// one. A hidden state is part of a turn away, one turn off, or both, so there
// are at most two.
func between(x, y state) ([]state, bool) {
	if x == y {
		return nil, true
	}
	whole := mul(x.inverse(), y)
	if _, ok := axisTurns[whole]; ok {
		return []state{whole}, true
	}
	for f := range facePowers {
		for n := 1; n < 4; n++ {
			last := facePowers[f][n]
			if first := mul(whole, last.inverse()); axisTurns[first] != (axisTurn{}) {
				return []state{first, last}, true
			}
		}
	}
	return nil, false
}

// turnsOf counts turns of the cube with centers home in both metrics.
func turnsOf(turns []state) (htm, stm int) {
	for _, t := range turns {
		turn := axisTurns[t]
		htm += btoi(turn.a > 0) + btoi(turn.b > 0)
	}
	return htm, len(turns)
}

func reference(page string) *Reference {
	lead, ok := published().lead[page]
	if !ok {
		return nil
	}
	return &Reference{Page: page, HTM: lead.htm, STM: lead.stm}
}

// gripAt is the hand after so many tokens.
func gripAt(held []state, token int) state {
	return mul(byCenters(held[token]).inverse(), held[token])
}

// named is the page of the case read at a step, or nil when none was.
func (r *Reading) named(s *Step, held []state) *Reference {
	switch s.Step {
	case OLL, PLL:
		return reference(s.Case)
	case Pair:
		if s.Case == "" || len(s.Parts) != 1 {
			return nil
		}
		grip := gripAt(held, s.from.token)
		return pairReference(r.on, grip, (&attempt{on: r.on}).bottomUp(grip), r.slot(s), s.Case)
	}
	return nil
}

// slot is the slot of the one pair a step put in.
func (r *Reading) slot(s *Step) int {
	slot := 0
	for slot < 3 && r.on.pairName(slot) != s.Parts[0] {
		slot++
	}
	return slot
}

// seat is where a slot is in the hand, after the rotation.
func seat(on plan, grip state, rotation string, slot int) int {
	p := mul(grip, mustTurn(rotation)).inverse()[on.hold[pairCorner[slot][0]]]
	in := 0
	for in < 3 && !slices.Contains(pairCorner[in], int(p)) {
		in++
	}
	return in
}

func pairReference(on plan, grip state, rotation string, slot int, id string) *Reference {
	ref := reference(id)
	if ref != nil {
		ref.Page = id + slotSuffixes[seat(on, grip, rotation, slot)]
	}
	return ref
}

// pairPublished tries every way the page of the pair's case lists, written for
// the slot the pair goes into as the hand has it.
func (r *Reading) pairPublished(a *attempt, b *Better, s *Step, held []state) {
	if s.Case == "" || len(s.Parts) != 1 {
		return // no case was read, so there is no page
	}
	slot := r.slot(s)
	// The case is met where the step begins, or, when a piece had to be got
	// out first, part-way: then the solver's own turns lead up to it.
	met := func(now state) bool {
		c, ok := pairCase(view(now, a.on.hold), slot)
		return ok && c.ID == s.Case
	}
	prefix, grip, ok := "", a.grip, met(a.start)
	if !ok {
		prefix, grip, ok = r.leadUp(a, s, held, met)
	}
	if !ok {
		b.untried = true
		return
	}
	rotation := a.bottomUp(grip)
	in := seat(a.on, grip, rotation, slot)
	b.Published = pairReference(a.on, grip, rotation, slot, s.Case)
	page := b.Published.Page
	for _, way := range published().pair[s.Case] {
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

// leadUp writes the solver's own turns from the start of a step to the first
// moment inside it that shows the case, and says how the cube is then held.
func (r *Reading) leadUp(a *attempt, s *Step, held []state, met func(state) bool) (turns string, grip state, ok bool) {
	// A hidden start is first brought back to the next written turn.
	next := s.from.token + btoi(s.from.inside)
	var words []string
	if s.from.inside || s.from.undone {
		rest, ok := between(a.start, byCenters(held[next]))
		if !ok {
			return "", a.grip, false
		}
		for _, turn := range rest {
			w, ok := a.handWords(turn)
			if !ok {
				return "", a.grip, false
			}
			words = append(words, w...)
		}
		// The written turns that follow may be for another grip.
		for _, rotation := range gripWords {
			if mul(a.grip, mustTurn(rotation)) == gripAt(held, next) {
				words = append(words, strings.Fields(rotation)...)
				break
			}
		}
	}
	for token := next; token < s.to.token || token == s.to.token && (s.to.inside || s.to.undone); token++ {
		now := byCenters(held[token])
		if cfopRest(view(now, a.on.hold)) != nil && met(now) {
			lead := append(slices.Clone(words), strings.Fields(cube.FormatMoves(r.solve[next:token]))...)
			return strings.Join(lead, " "), gripAt(held, token), true
		}
	}
	return "", a.grip, false
}

// offerWay offers a page's algorithm in every grip after a top turn, and before
// the one that finishes the layer.
func (a *attempt) offerWay(listed, computer **Option, kind string, way listedWay, before, after int) {
	slot := listed
	if way.tier == tierComputer {
		slot = computer
	}
	if !a.solved {
		// The step did not need the top lined up, so no turn is spent on it,
		// and one that ends the algorithm is dropped.
		words := strings.Fields(way.moves)
		after = (4 - topQuarters(words[len(words)-1])) % 4
	}
	for _, rotation := range gripWords {
		a.offer(slot, kind, way.page, way.tier, compose(rotation, before, way.moves, after))
	}
}

// waysFor offers the ways a table lists for the cube the stretch began from,
// under the key of the given stickers, with each top turn before and after.
func waysFor(a *attempt, now state, kind string, positions []int, table map[string][]listedWay, listed, computer **Option) {
	for after := 0; after < 4; after++ {
		for before := 0; before < 4; before++ {
			key, ok := stickerKey(mul(mul(power(upTurn, after), now), power(upTurn, before)), positions)
			if !ok {
				return // pieces of the last layer are elsewhere
			}
			for _, way := range table[key] {
				a.offerWay(listed, computer, kind, way, before, after)
			}
		}
	}
}

// layerWays offers every listed way that ends the whole last layer from where
// the stretch began.
func layerWays(a *attempt, kind string, listed, computer **Option) {
	waysFor(a, view(a.start, a.on.hold), kind, layerStickers, published().layer, listed, computer)
}

// layerPublished tries the ways for an OLL or a PLL.
func layerPublished(a *attempt, b *Better, s *Step) {
	// An OLL that left a PLL skip needs a way for the whole layer.
	if s.Step == PLL || a.solved || a.done&placed != 0 {
		layerWays(a, KindPublished, &b.Listed, &b.Computer)
		return
	}
	for _, way := range published().oll[s.Case] {
		for before := 0; before < 4; before++ {
			a.offerWay(&b.Listed, &b.Computer, KindPublished, way, before, 0)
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
	table := published().corner
	if a.solved || a.done&^(bothBlocks|corners) != 0 {
		// It left edges right as well, and what a way does to those is in the
		// rows for the whole layer.
		table = layersByCorners()
	}
	waysFor(a, squared(view(a.start, a.on.hold)), KindPublished, cornerStickers, table, &b.Listed, &b.Computer)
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
		if b.Listed == nil && b.Computer == nil && !b.untried && p.HTM < s.HTM {
			out.WriteString("; no way on the page is shorter from here and keeps all the step got")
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
