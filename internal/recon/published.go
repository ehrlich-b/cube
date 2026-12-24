package recon

// The algorithms the site publishes, as a table small enough to build in.
// published.tsv is generated from web/ways, web/library-pairs.js, web/library.js
// and cube.LastLayerLibrary by TestPublishedMatchesSite, which also fails when
// they and the table no longer agree.

import (
	_ "embed"
	"strconv"
	"strings"
	"sync"
)

//go:embed published.tsv
var publishedTSV string

// Who an algorithm on a page comes from. The F2L pages do not say which of
// their ways are well known, so those other than the first are only listed.
const (
	tierLead     = "lead"     // the one the page shows first
	tierKnown    = "known"    // marked well known on an OLL or PLL page
	tierListed   = "listed"   // another way on an F2L page
	tierComputer = "computer" // found by the site's computer search
)

// The kinds of row.
const (
	rowLead = "lead" // a page's first algorithm
	rowPair = "pair" // every way on an F2L page, written for the front-right slot
	// The rest hold every way that no other for the same thing beats in both
	// counts. A step that got more than its name says, such as an OLL that left
	// a PLL skip, must be looked up by the whole last layer: the rows for less
	// have dropped the longer ways that keep the rest.
	rowOLL    = "oll"    // by OLL page
	rowLayer  = "layer"  // by the whole last layer it solves
	rowCorner = "corner" // by the top corners it solves
)

type listedWay struct {
	page, tier, moves string
	htm, stm          int
}

type publishedTables struct {
	lead   map[string]listedWay
	pair   map[string][]listedWay
	oll    map[string][]listedWay
	layer  map[string][]listedWay
	corner map[string][]listedWay
}

var published = sync.OnceValue(func() publishedTables {
	t := publishedTables{map[string]listedWay{}, map[string][]listedWay{}, map[string][]listedWay{}, map[string][]listedWay{}, map[string][]listedWay{}}
	rest := publishedTSV
	for rest != "" {
		var line string
		line, rest, _ = strings.Cut(rest, "\n")
		var f [7]string
		for i := range f[:6] {
			f[i], line, _ = strings.Cut(line, "\t")
		}
		f[6] = line
		way := listedWay{page: f[1], tier: f[2], moves: f[6]}
		way.htm, _ = strconv.Atoi(f[3])
		way.stm, _ = strconv.Atoi(f[4])
		switch f[0] {
		case rowLead:
			t.lead[way.page] = way
		case rowPair:
			t.pair[way.page] = append(t.pair[way.page], way)
		case rowOLL:
			t.oll[way.page] = append(t.oll[way.page], way)
		case rowLayer:
			t.layer[f[5]] = append(t.layer[f[5]], way)
		case rowCorner:
			t.corner[f[5]] = append(t.corner[f[5]], way)
		}
	}
	return t
})

// The stickers of the top layer but for its center, and those of its corners.
var layerStickers, cornerStickers = func() (layer, corner []int) {
	for p := 0; p < stickers; p++ {
		if topLayer(p) && p != at(u, 1, 1) {
			layer = append(layer, p)
			if topCorners[p] {
				corner = append(corner, p)
			}
		}
	}
	return layer, corner
}()

// stickerKey writes which sticker is at each of the positions, the same for all
// four ways of turning the whole cube about the top. It has no key when one of
// them holds a sticker from elsewhere.
func stickerKey(s state, positions []int) (string, bool) {
	best := ""
	for grip := 0; grip < 4; grip++ {
		seen := view(s, power(yaw, grip))
		key := make([]byte, len(positions))
		for i, p := range positions {
			label := int(seen[p])
			n := 0
			for n < len(positions) && positions[n] != label {
				n++
			}
			if n == len(positions) {
				return "", false
			}
			key[i] = byte('A' + n)
		}
		if best == "" || string(key) < best {
			best = string(key)
		}
	}
	return best, true
}

// slotLetters turns a way written for the front-right slot into one for the
// slot that many places round, as the site's pages do.
func slotLetters(moves string, slot int) string {
	const ring = "FLBR"
	return strings.Map(func(c rune) rune {
		if i := strings.IndexRune(ring, c); i >= 0 {
			return rune(ring[(i+slot)%4])
		}
		return c
	}, moves)
}

var slotSuffixes = [4]string{"", "-FL", "-BL", "-BR"}

// layersByCorners lists the rows for a whole last layer by the corners they
// solve.
var layersByCorners = sync.OnceValue(func() map[string][]listedWay {
	out := map[string][]listedWay{}
	for key, ways := range published().layer {
		s := identity()
		for i, p := range layerStickers {
			s[p] = uint8(layerStickers[key[i]-'A'])
		}
		if corners, ok := stickerKey(s, cornerStickers); ok {
			out[corners] = append(out[corners], ways...)
		}
	}
	return out
})
