package recon

// Summary adds up what the options found over many readings.

import (
	"fmt"
	"strings"
)

// StepSum is one kind of step over all the solves.
type StepSum struct {
	Step  string `json:"step"`
	Count int    `json:"count"`
	HTM   int    `json:"htm"` // turns as done
	STM   int    `json:"stm"`
	// Turns if each of these steps had been done by its best option.
	BestHTM  int `json:"best_htm"`
	BestSTM  int `json:"best_stm"`
	Improved int `json:"improved"` // steps with a shorter option
	// How often each kind of option is there to take.
	Kinds       map[string]int `json:"kinds"`
	NotSearched int            `json:"not_searched,omitempty"`
}

// LayerSum is the last layer of the solves whose OLL and PLL both took turns,
// done four ways. The ways are alternatives: none adds to another.
type LayerSum struct {
	Count      int `json:"count"`
	Done       int `json:"done_htm"`
	Separate   int `json:"separate_htm"`     // best OLL and best PLL
	OneLook    int `json:"one_look_htm"`     // or one known algorithm where shorter
	OneLookAny int `json:"one_look_any_htm"` // or a computer-found one where shorter still
	KnownCount int `json:"one_look_known"`   // layers a known algorithm ends shorter than done
	AnyCount   int `json:"one_look_any"`     // layers any listed algorithm does
	OnlyByComp int `json:"one_look_only_computer"`
}

// Summary is what --summary prints.
type Summary struct {
	Solves        int        `json:"solves"`
	DoneHTM       int        `json:"done_htm"`
	DoneSTM       int        `json:"done_stm"`
	SearchStopped int        `json:"search_stopped"`
	Steps         []*StepSum `json:"steps"`
	Layer         LayerSum   `json:"last_layer"`
}

// The names the options are counted under.
var kindNames = []string{"published lead", "other known", "computer-found", "search", "one-look known", "one-look computer"}

func kindOf(o *Option) string {
	switch {
	case o.Kind == KindOneLook && o.Tier == tierComputer:
		return "one-look computer"
	case o.Kind == KindOneLook:
		return "one-look known"
	case o.Kind == KindSearch:
		return "search"
	case o.Tier == tierLead:
		return "published lead"
	case o.Tier == tierComputer:
		return "computer-found"
	}
	return "other known"
}

var stepOrder = []string{Cross, Pair, OLL, PLL, FirstBlock, NextBlock, CMLL, EO, Sides, LastFour, Unread}

func (s *Summary) step(name string) *StepSum {
	for _, sum := range s.Steps {
		if sum.Step == name {
			return sum
		}
	}
	rank := func(name string) int {
		for i, n := range stepOrder {
			if n == name {
				return i
			}
		}
		return len(stepOrder)
	}
	sum := &StepSum{Step: name, Kinds: map[string]int{}}
	at := 0
	for at < len(s.Steps) && rank(s.Steps[at].Step) < rank(name) {
		at++
	}
	s.Steps = append(s.Steps[:at], append([]*StepSum{sum}, s.Steps[at:]...)...)
	return sum
}

// Add counts a reading that Improve has been run on. A step that was skipped is
// counted with its no turns, so that means are over every solve with the step.
func (s *Summary) Add(r *Reading) {
	s.Solves++
	s.DoneHTM, s.DoneSTM = s.DoneHTM+r.HTM, s.DoneSTM+r.STM
	for i, step := range r.Steps {
		b := step.Better
		if b == nil {
			continue
		}
		sum := s.step(step.Step)
		sum.Count++
		sum.HTM, sum.STM = sum.HTM+step.HTM, sum.STM+step.STM
		htm, stm := step.HTM, step.STM
		if best := b.Best(); best != nil {
			sum.Improved++
			htm, stm = htm-best.SavedHTM, stm-best.SavedSTM
		}
		sum.BestHTM, sum.BestSTM = sum.BestHTM+htm, sum.BestSTM+stm
		for _, o := range []*Option{b.Listed, b.Computer, b.Search, b.OneLook, b.OneLookComputer} {
			if o != nil {
				sum.Kinds[kindOf(o)]++
			}
		}
		if strings.HasPrefix(b.Note, "not searched") {
			sum.NotSearched++
		}
		if b.SearchStopped {
			s.SearchStopped++
		}
		if step.Step != OLL || step.Skip || i+1 >= len(r.Steps) || r.Steps[i+1].Step != PLL || r.Steps[i+1].Skip {
			continue
		}
		pll := r.Steps[i+1]
		l := &s.Layer
		done := step.HTM + pll.HTM
		separate := done
		for _, one := range []Step{step, pll} {
			if one.Better != nil && one.Better.Best() != nil {
				separate -= one.Better.Best().SavedHTM
			}
		}
		known := separate
		if b.OneLook != nil {
			l.KnownCount++
			known = min(known, done-b.OneLook.SavedHTM)
		}
		every := known
		if b.OneLookComputer != nil {
			every = min(every, done-b.OneLookComputer.SavedHTM)
			if b.OneLook == nil {
				l.OnlyByComp++
			}
		}
		if b.OneLook != nil || b.OneLookComputer != nil {
			l.AnyCount++
		}
		l.Count++
		l.Done, l.Separate, l.OneLook, l.OneLookAny = l.Done+done, l.Separate+separate, l.OneLook+known, l.OneLookAny+every
	}
}

func mean(total, n int) float64 { return float64(total) / float64(max(1, n)) }

// Text sets out the sums as tables.
func (s Summary) Text() string {
	var out strings.Builder
	fmt.Fprintf(&out, "%d solves added up, %.2f HTM and %.2f STM a solve as done.\n\n", s.Solves, mean(s.DoneHTM, s.Solves), mean(s.DoneSTM, s.Solves))
	out.WriteString("Mean turns a step, as done and with the best option for that step (HTM, STM):\n")
	fmt.Fprintf(&out, "%-12s %6s  %13s  %13s  %8s\n", "step", "count", "as done", "best option", "shorter")
	for _, p := range s.Steps {
		fmt.Fprintf(&out, "%-12s %6d  %6.2f %6.2f  %6.2f %6.2f  %7.1f%%\n", p.Step, p.Count, mean(p.HTM, p.Count), mean(p.STM, p.Count), mean(p.BestHTM, p.Count), mean(p.BestSTM, p.Count), 100*mean(p.Improved, p.Count))
	}
	out.WriteString("\nHow often each kind of suggestion applies (a step can have more than one):\n")
	fmt.Fprintf(&out, "%-12s", "step")
	for _, k := range kindNames {
		fmt.Fprintf(&out, "  %s", k)
	}
	out.WriteByte('\n')
	for _, p := range s.Steps {
		fmt.Fprintf(&out, "%-12s", p.Step)
		for _, k := range kindNames {
			fmt.Fprintf(&out, "  %*d", len(k), p.Kinds[k])
		}
		if p.NotSearched > 0 {
			fmt.Fprintf(&out, "  (%d not searched)", p.NotSearched)
		}
		out.WriteByte('\n')
	}
	if l := s.Layer; l.Count > 0 {
		fmt.Fprintf(&out, "\nLast layer of the %d solves with both an OLL and a PLL, mean HTM. These are alternatives, so their savings do not add:\n", l.Count)
		fmt.Fprintf(&out, "  as done                                     %6.2f\n", mean(l.Done, l.Count))
		fmt.Fprintf(&out, "  best OLL, then best PLL                     %6.2f\n", mean(l.Separate, l.Count))
		fmt.Fprintf(&out, "  or one known algorithm, where shorter       %6.2f  (there is one shorter than done for %d, %.1f%%)\n", mean(l.OneLook, l.Count), l.KnownCount, 100*mean(l.KnownCount, l.Count))
		fmt.Fprintf(&out, "  or a computer-found one, where shorter      %6.2f  (any listed one for %d, %.1f%%; only computer-found for %d)\n", mean(l.OneLookAny, l.Count), l.AnyCount, 100*mean(l.AnyCount, l.Count), l.OnlyByComp)
	}
	fmt.Fprintf(&out, "\nSearches stopped by the time limit: %d\n", s.SearchStopped)
	out.WriteString("Fewer turns is not always faster in the hand.\n")
	out.WriteString("A different ending changes what comes next, so what the steps save does not add up to a shorter solve.\n")
	return out.String()
}
