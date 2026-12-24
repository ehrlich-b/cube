package recon

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

const webDir = "../../web/"

// siteWay is one way as a page of the site shows it.
type siteWay struct {
	page, moves string
	mark        bool // marked well known
}

// siteData is everything the pages show, read from the site's own files.
type siteData struct {
	lead  map[string]string
	pairs [41][]string
	ways  []siteWay // of the OLL and PLL pages
}

var site = sync.OnceValues(func() (siteData, error) {
	var s siteData
	s.lead = map[string]string{}
	library, err := cube.LastLayerLibrary()
	if err != nil {
		return s, err
	}
	for _, c := range library {
		s.lead[c.ID] = c.Moves
	}
	js, err := os.ReadFile(webDir + "library.js")
	if err != nil {
		return s, err
	}
	block := regexp.MustCompile(`(?s)const LEAD = \{(.*?)\};`).FindStringSubmatch(string(js))
	if block == nil {
		return s, fmt.Errorf("library.js has no LEAD")
	}
	for _, m := range regexp.MustCompile(`'([A-Z]+-\w+)': "([^"]*)"`).FindAllStringSubmatch(block[1], -1) {
		s.lead[m[1]] = m[2]
	}
	if js, err = os.ReadFile(webDir + "library-pairs.js"); err != nil {
		return s, err
	}
	text := string(js)
	var pairs [][]string
	if err := json.Unmarshal([]byte(text[strings.Index(text, "["):strings.LastIndex(text, "]")+1]), &pairs); err != nil {
		return s, fmt.Errorf("library-pairs.js: %w", err)
	}
	if len(pairs) != len(s.pairs) {
		return s, fmt.Errorf("library-pairs.js has %d cases", len(pairs))
	}
	copy(s.pairs[:], pairs)
	for i, ways := range s.pairs {
		s.lead[fmt.Sprintf("F2L-%d", i+1)] = ways[0]
	}
	for _, c := range library {
		raw, err := os.ReadFile(filepath.Join(webDir, "ways", c.ID+".json"))
		if err != nil {
			return s, err
		}
		var rows [][]any
		if err := json.Unmarshal(raw, &rows); err != nil {
			return s, fmt.Errorf("%s: %w", c.ID, err)
		}
		for _, row := range rows {
			moves, ok := row[0].(string)
			if !ok {
				return s, fmt.Errorf("%s: a way without moves", c.ID)
			}
			s.ways = append(s.ways, siteWay{c.ID, moves, len(row) > 4})
		}
	}
	return s, nil
})

// buildPublished writes the table the reader builds in from the site's data.
func buildPublished() (string, error) {
	s, err := site()
	if err != nil {
		return "", err
	}
	var rows []string
	add := func(kind string, w listedWay, key string) {
		rows = append(rows, fmt.Sprintf("%s\t%s\t%s\t%d\t%d\t%s\t%s", kind, w.page, w.tier, w.htm, w.stm, key, w.moves))
	}
	// measure counts a way and says what cube it solves, centers home.
	measure := func(page, tier, text string) (listedWay, state, error) {
		moves, err := ParseSolve(text)
		if err != nil {
			return listedWay{}, state{}, fmt.Errorf("%s %q: %w", page, text, err)
		}
		w, held := listedWay{page: page, tier: tier, moves: text}, identity()
		for _, m := range moves {
			t, err := turnState(m)
			if err != nil {
				return w, held, err
			}
			held = mul(held, t)
			htm, stm := turnCount(m)
			w.htm, w.stm = w.htm+htm, w.stm+stm
		}
		return w, byCenters(held).inverse(), nil
	}
	for page, text := range s.lead {
		w, _, err := measure(page, tierLead, text)
		if err != nil {
			return "", err
		}
		add(rowLead, w, "")
	}
	for i, ways := range s.pairs {
		for n, text := range ways {
			tier := tierListed
			if n == 0 {
				tier = tierLead
			}
			w, _, err := measure(fmt.Sprintf("F2L-%d", i+1), tier, text)
			if err != nil {
				return "", err
			}
			add(rowPair, w, "")
		}
	}
	// front keeps every way that no other beats: one that takes more face turns
	// than another stays if it takes fewer slice turns. Which of them is a
	// saving depends on the solve. Of equals one stays, a page's first algorithm
	// before others. Those first ones always stay: some end in a top turn, which
	// can cancel, so their count alone does not say what they cost.
	type front []listedWay
	keep := func(kept *front, w listedWay) {
		beats := func(a, b listedWay) bool {
			if a.htm != b.htm || a.stm != b.stm {
				return a.htm <= b.htm && a.stm <= b.stm
			}
			if (a.tier == tierLead) != (b.tier == tierLead) {
				return a.tier == tierLead
			}
			return a.moves <= b.moves
		}
		for _, old := range *kept {
			if w.tier != tierLead && beats(old, w) || old == w {
				return
			}
		}
		*kept = append(slices.DeleteFunc(*kept, func(old listedWay) bool { return old.tier != tierLead && beats(w, old) }), w)
	}
	// The ways of one OLL page all solve the orientation; which of them needs no
	// top turn first depends on how it starts, so one is kept for each start.
	oll, layer, corner := map[[3]string]*front{}, map[[2]string]*front{}, map[[2]string]*front{}
	of := func(m map[[2]string]*front, k [2]string) *front {
		if m[k] == nil {
			m[k] = &front{}
		}
		return m[k]
	}
	ways := slices.Clone(s.ways)
	for _, c := range sortedKeys(s.lead) {
		if !strings.HasPrefix(c, "F2L") {
			ways = append(ways, siteWay{c, s.lead[c], true})
		}
	}
	for _, way := range ways {
		tier := tierComputer
		switch {
		case way.moves == s.lead[way.page]:
			tier = tierLead
		case way.mark:
			tier = tierKnown
		}
		w, start, err := measure(way.page, tier, way.moves)
		if err != nil {
			return "", err
		}
		if !slices.ContainsFunc(cfopRest(start), func(done parts) bool { return done&allPairs == allPairs }) {
			return "", fmt.Errorf("%s %q does not keep the first two layers", way.page, way.moves)
		}
		group := tierKnown
		if tier == tierComputer {
			group = tierComputer
		}
		if strings.HasPrefix(way.page, "OLL") {
			shown := ollKey(start)
			k := [3]string{way.page, group, shown}
			if oll[k] == nil {
				oll[k] = &front{}
			}
			keep(oll[k], w)
		}
		key, ok := stickerKey(start, layerStickers)
		if !ok {
			return "", fmt.Errorf("%s %q: no key", way.page, way.moves)
		}
		keep(of(layer, [2]string{key, group}), w)
		corners, ok := stickerKey(start, cornerStickers)
		if !ok {
			return "", fmt.Errorf("%s %q: no corner key", way.page, way.moves)
		}
		keep(of(corner, [2]string{corners, group}), w)
	}
	each := func(kind, key string, kept *front) {
		for _, w := range *kept {
			add(kind, w, key)
		}
	}
	for _, b := range oll {
		each(rowOLL, "", b)
	}
	for k, b := range layer {
		each(rowLayer, k[0], b)
	}
	for k, b := range corner {
		each(rowCorner, k[0], b)
	}
	sort.Strings(rows)
	rows = slices.Compact(rows)
	return strings.Join(rows, "\n") + "\n", nil
}

func sortedKeys(m map[string]string) (out []string) {
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// The built-in table holds what the site's pages show today.
func TestPublishedMatchesSite(t *testing.T) {
	t.Parallel()
	want, err := buildPublished()
	if err != nil {
		t.Fatal(err)
	}
	if os.Getenv("RECON_UPDATE") != "" {
		if err := os.WriteFile("published.tsv", []byte(want), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	if want != publishedTSV {
		t.Fatal("published.tsv is not what the site's data give; run RECON_UPDATE=1 go test ./internal/recon -run TestPublishedMatchesSite")
	}
	s, _ := site()
	table := published()
	pairs := 0
	for _, ways := range table.pair {
		pairs += len(ways)
	}
	t.Logf("%d OLL and PLL ways and %d F2L ways on the site; %d leads, %d pair rows, %d last layers, %d corner cases", len(s.ways), pairs, len(table.lead), pairs, len(table.layer), len(table.corner))
	if len(table.lead) != 41+57+21 || len(table.pair) != 41 || len(table.oll) != 57 || len(table.layer) == 0 || len(table.corner) == 0 {
		t.Errorf("table is short: %d leads, %d pair pages, %d OLL pages", len(table.lead), len(table.pair), len(table.oll))
	}
}
