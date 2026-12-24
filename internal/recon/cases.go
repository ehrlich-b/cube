package recon

import (
	"fmt"
	"strings"
	"sync"

	"github.com/ehrlich-b/cube/internal/cube"
)

// The case tables map what a last layer or a pair looks like to its standard
// number. A case is looked up from the state it was met in, at any top turn;
// no turn sequence from the solve is ever compared with a listed one.

// Case is a known case by its standard number and usual name.
type Case struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

func (c Case) String() string {
	if c.Name == "" {
		return c.ID
	}
	return c.ID + " " + c.Name
}

type caseTables struct {
	oll, pll, cmll, f2l map[string]Case
	names               map[string]string // OLL nicknames by number
}

var tables = sync.OnceValue(buildTables)

// ollKey shows which top-layer stickers carry the last-layer colour.
func ollKey(s state) string {
	var key strings.Builder
	for p, label := range s {
		if faceOf(p) == u || p%9 < 3 && faceOf(p) != d {
			key.WriteByte("-X"[btoi(faceOf(int(label)) == u)])
		}
	}
	return key.String()
}

func btoi(yes bool) int {
	if yes {
		return 1
	}
	return 0
}

// cmllKey is ollKey for the corners alone.
func cmllKey(s state) string {
	var key strings.Builder
	for p := range topCorners {
		if topCorners[p] {
			key.WriteByte("-X"[btoi(faceOf(int(s[p])) == u)])
		}
	}
	return key.String()
}

// pairKey says where the front-right corner and edge are and which way round.
func pairKey(s state) string {
	where := s.inverse()
	var key []byte
	for _, p := range append(append([]int{}, pairCorner[0]...), pairEdge[0]...) {
		key = append(key, where[p])
	}
	return string(key)
}

func buildTables() caseTables {
	t := caseTables{map[string]Case{}, map[string]Case{}, map[string]Case{}, map[string]Case{}, map[string]string{}}
	add := func(table map[string]Case, key string, c Case) {
		if old, ok := table[key]; ok && old != c {
			panic(fmt.Sprintf("recon: %s and %s look the same", old.ID, c.ID))
		}
		table[key] = c
	}
	library, err := cube.LastLayerLibrary()
	if err != nil {
		panic(err)
	}
	cornerNames := map[string]string{"OLL-21": "H", "OLL-22": "Pi", "OLL-23": "U", "OLL-24": "T", "OLL-25": "L", "OLL-26": "AS", "OLL-27": "S"}
	for _, entry := range library {
		c := Case{entry.ID, entry.Name}
		if entry.Kind == "OLL" {
			t.names[entry.ID] = entry.Name
		}
		start := byCenters(mustTurn(entry.Moves)).inverse()
		for grip := 0; grip < 4; grip++ {
			for top := 0; top < 4; top++ {
				seen := mul(view(start, power(yaw, grip)), power(upTurn, top))
				if entry.Kind == "OLL" {
					add(t.oll, ollKey(seen), c)
					if name, ok := cornerNames[c.ID]; ok {
						add(t.cmll, cmllKey(seen), Case{ID: "CMLL-" + name})
					}
					continue
				}
				for after := 0; after < 4; after++ {
					// A leftover top turn after the algorithm is the same case.
					full := mul(power(upTurn, after), seen)
					add(t.pll, string(full[:]), c)
				}
			}
		}
	}
	add(t.cmll, cmllKey(identity()), Case{ID: "CMLL-O"})
	for i, text := range pairAlgorithms {
		start := byCenters(mustTurn(text)).inverse()
		for top := 0; top < 4; top++ {
			add(t.f2l, pairKey(mul(start, power(upTurn, top))), Case{ID: fmt.Sprintf("F2L-%d", i+1)})
		}
	}
	return t
}

// ollCase names a state whose pairs are done and whose top is not one colour.
func ollCase(s state) (Case, bool) {
	c, ok := tables().oll[ollKey(s)]
	return c, ok
}

func pllCase(s state) (Case, bool) {
	c, ok := tables().pll[string(s[:])]
	return c, ok
}

func cmllCase(s state) (Case, bool) {
	c, ok := tables().cmll[cmllKey(s)]
	return c, ok
}

// pairCase names a pair waiting in the top layer or in its own slot. A piece
// stuck in another slot has no standard number.
func pairCase(s state, slot int) (Case, bool) {
	// Slots run FR, FL, BL, BR; each y brings the next one round to the front right.
	turns := map[int]int{0: 0, 1: 3, 2: 2, 3: 1}[slot]
	c, ok := tables().f2l[pairKey(view(s, power(yaw, turns)))]
	return c, ok
}
