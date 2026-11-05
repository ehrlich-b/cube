// Package hypercube models exact boundary pieces of multidimensional cubes.
// Positions and normals are integers; every sticker on a piece rotates together.
package hypercube

import (
	"crypto/sha256"
	"fmt"
	"strconv"
	"strings"
)

const axes = "XYZWVUT"
const maxDimension = len(axes)

type Vec []int
type positionKey [maxDimension]int
type address [2 * maxDimension]int

type Slot struct {
	Position Vec `json:"position"`
	Normal   Vec `json:"normal"`
	Cell     int `json:"cell"`
}

// Move rotates A toward B. Nil Layers selects the outer facet indicated by Sign.
// Explicit Layers are zero-based indices counted from the negative end of Axis.
type Move struct {
	Axis, Sign, A, B, Turns int
	Layers                  []int
}
type Puzzle struct {
	Unverified      bool
	Size, Dimension int
	Slots           []Slot
	IDs             []int
	addresses       map[address]int
}
type State struct {
	Unverified bool   `json:"unverified"`
	Size       int    `json:"size"`
	Dimension  int    `json:"dimension"`
	CFEN       string `json:"cfen"`
	Hash       string `json:"hash"`
	Solved     bool   `json:"solved"`
	Slots      []Slot `json:"slots"`
	IDs        []int  `json:"ids"`
	Pieces     int    `json:"pieces"`
}

func position(v Vec) (k positionKey) { copy(k[:], v); return }
func key(p, n Vec) (k address)       { copy(k[:maxDimension], p); copy(k[maxDimension:], n); return }
func power(n, d int) int {
	v := 1
	for i := 0; i < d; i++ {
		v *= n
	}
	return v
}

// New preserves the original four-dimensional API and ordering.
func New(size int) (*Puzzle, error) { return NewND(4, size) }

// NewND supports 2..9 in 4D, 2..7 in 5D, and size 3 in 6D and 7D.
func NewND(dimension, size int) (*Puzzle, error) {
	if !((dimension == 4 && size >= 2 && size <= 9) || (dimension == 5 && size >= 2 && size <= 7) || ((dimension == 6 || dimension == 7) && size == 3)) {
		return nil, fmt.Errorf("unsupported hypercube dimension %d and size %d", dimension, size)
	}
	count := 2 * dimension * power(size, dimension-1)
	p := &Puzzle{Size: size, Dimension: dimension, addresses: make(map[address]int, count), Slots: make([]Slot, 0, count), IDs: make([]int, 0, count)}
	for axis := 0; axis < dimension; axis++ {
		for side := 0; side < 2; side++ {
			sign := 2*side - 1
			for i := 0; i < power(size, dimension-1); i++ {
				pos, n := make(Vec, dimension), make(Vec, dimension)
				pos[axis] = sign * (size - 1)
				n[axis] = sign
				rem := i
				for j := dimension - 1; j >= 0; j-- {
					if j != axis {
						pos[j] = 2*(rem%size) - (size - 1)
						rem /= size
					}
				}
				p.addresses[key(pos, n)] = len(p.Slots)
				p.IDs = append(p.IDs, len(p.Slots))
				p.Slots = append(p.Slots, Slot{pos, n, axis*2 + side})
			}
		}
	}
	return p, nil
}

// ParseMove accepts X+:YZ, X-:YZ2, X[1]:YZ and X[0,1]:YZ'.
// Explicit sets may describe inner, wide, nonadjacent, or whole-puzzle turns.
func ParseMove(token string) (Move, error) {
	m := Move{Turns: 1}
	original := token
	if strings.HasSuffix(token, "2") {
		m.Turns = 2
		token = strings.TrimSuffix(token, "2")
	} else if strings.HasSuffix(token, "'") {
		m.Turns = 3
		token = strings.TrimSuffix(token, "'")
	}
	parts := strings.Split(token, ":")
	if len(parts) != 2 || len(parts[0]) < 2 || len(parts[1]) != 2 {
		return m, fmt.Errorf("use a facet or layer set, for example X+:YZ or X[1]:YZ")
	}
	m.Axis = strings.IndexByte(axes, parts[0][0])
	m.A = strings.IndexByte(axes, parts[1][0])
	m.B = strings.IndexByte(axes, parts[1][1])
	selector := parts[0][1:]
	switch selector {
	case "+":
		m.Sign = 1
	case "-":
		m.Sign = -1
	default:
		if len(selector) < 3 || selector[0] != '[' || selector[len(selector)-1] != ']' {
			return m, fmt.Errorf("invalid layer set %q", original)
		}
		m.Layers = []int{}
		seen := map[int]bool{}
		for _, part := range strings.Split(selector[1:len(selector)-1], ",") {
			n, err := strconv.Atoi(part)
			if err != nil || n < 0 || n >= 9 || strconv.Itoa(n) != part || seen[n] {
				return m, fmt.Errorf("invalid layer set %q", original)
			}
			seen[n] = true
			m.Layers = append(m.Layers, n)
		}
	}
	if m.Axis < 0 || m.A < 0 || m.B < 0 || m.A >= m.B || m.A == m.Axis || m.B == m.Axis {
		return m, fmt.Errorf("invalid twist %q", original)
	}
	return m, nil
}
func rotate(v Vec, m Move) Vec {
	out := append(Vec(nil), v...)
	for t := 0; t < m.Turns; t++ {
		out[m.A], out[m.B] = -out[m.B], out[m.A]
	}
	return out
}
func (p *Puzzle) layerMask(m Move) (uint16, error) {
	if m.Axis < 0 || m.Axis >= p.Dimension || m.A < 0 || m.B < 0 || m.A >= p.Dimension || m.B >= p.Dimension || m.A >= m.B || m.A == m.Axis || m.B == m.Axis || m.Turns < 1 || m.Turns > 3 {
		return 0, fmt.Errorf("invalid move")
	}
	if m.Layers == nil {
		if m.Sign == -1 {
			return 1, nil
		}
		if m.Sign == 1 {
			return 1 << uint(p.Size-1), nil
		}
		return 0, fmt.Errorf("invalid facet sign")
	}
	if m.Sign != 0 || len(m.Layers) == 0 {
		return 0, fmt.Errorf("invalid explicit layer set")
	}
	var mask uint16
	for _, layer := range m.Layers {
		if layer < 0 || layer >= p.Size || mask&(1<<uint(layer)) != 0 {
			return 0, fmt.Errorf("invalid layer index")
		}
		mask |= 1 << uint(layer)
	}
	return mask, nil
}
func (p *Puzzle) Permutation(m Move) ([]int, error) {
	mask, err := p.layerMask(m)
	if err != nil {
		return nil, err
	}
	perm := make([]int, len(p.Slots))
	for i, s := range p.Slots {
		perm[i] = i
		layer := (s.Position[m.Axis] + p.Size - 1) / 2
		if mask&(1<<uint(layer)) != 0 {
			// Rotate directly into a comparable address, avoiding per-sticker allocations.
			k := key(s.Position, s.Normal)
			for t := 0; t < m.Turns; t++ {
				k[m.A], k[m.B] = -k[m.B], k[m.A]
				a, b := maxDimension+m.A, maxDimension+m.B
				k[a], k[b] = -k[b], k[a]
			}
			dest, ok := p.addresses[k]
			if !ok {
				return nil, fmt.Errorf("rotation left the sticker lattice")
			}
			perm[i] = dest
		}
	}
	return perm, nil
}
func (p *Puzzle) Apply(m Move) error {
	perm, err := p.Permutation(m)
	if err != nil {
		return err
	}
	next := make([]int, len(p.IDs))
	for i, j := range perm {
		next[j] = p.IDs[i]
	}
	p.IDs = next
	return nil
}
func (p *Puzzle) ApplyText(text string) error {
	tokens := strings.Fields(text)
	if len(tokens) > 4096 {
		return fmt.Errorf("at most 4096 twists")
	}
	moves := make([]Move, len(tokens))
	for i, t := range tokens {
		m, err := ParseMove(t)
		if err != nil {
			return err
		}
		if _, err = p.layerMask(m); err != nil {
			return err
		}
		moves[i] = m
	}
	for _, m := range moves {
		if err := p.Apply(m); err != nil {
			return err
		}
	}
	return nil
}
func Parse(source string) (*Puzzle, error) {
	if len(source) > 400000 {
		return nil, fmt.Errorf("state too large")
	}
	parts := strings.Split(source, "|")
	if len(parts) != 3 || len(parts[0]) != 2 || parts[0][0] != 'H' {
		return nil, fmt.Errorf("invalid hypercube state")
	}
	dimension, err := strconv.Atoi(parts[0][1:])
	if err != nil {
		return nil, err
	}
	n, err := strconv.Atoi(parts[1])
	if err != nil {
		return nil, err
	}
	p, err := NewND(dimension, n)
	if err != nil {
		return nil, err
	}
	ids := strings.Split(parts[2], ".")
	if len(ids) != len(p.IDs) {
		return nil, fmt.Errorf("incorrect sticker count")
	}
	seen := make([]bool, len(ids))
	pieceDest := make(map[positionKey]positionKey)
	destPiece := make(map[positionKey]positionKey)
	for i, t := range ids {
		id, e := strconv.ParseInt(t, 36, 32)
		if e != nil || id < 0 || int(id) >= len(ids) || seen[int(id)] {
			return nil, fmt.Errorf("invalid sticker bijection")
		}
		seen[int(id)] = true
		p.IDs[i] = int(id)
		home, dest := position(p.Slots[id].Position), position(p.Slots[i].Position)
		if v, ok := pieceDest[home]; ok && v != dest {
			return nil, fmt.Errorf("split piece")
		}
		pieceDest[home] = dest
		if v, ok := destPiece[dest]; ok && v != home {
			return nil, fmt.Errorf("merged pieces")
		}
		destPiece[dest] = home
	}
	if p.Snapshot().CFEN != source {
		return nil, fmt.Errorf("noncanonical hypercube state")
	}
	return p, nil
}
func (p *Puzzle) Snapshot() State {
	ids := make([]string, len(p.IDs))
	solved := true
	for i, id := range p.IDs {
		ids[i] = strconv.FormatInt(int64(id), 36)
		solved = solved && id == i
	}
	cfen := "H" + strconv.Itoa(p.Dimension) + "|" + strconv.Itoa(p.Size) + "|" + strings.Join(ids, ".")
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(cfen)))
	slots := make([]Slot, len(p.Slots))
	for i, s := range p.Slots {
		slots[i] = Slot{append(Vec(nil), s.Position...), append(Vec(nil), s.Normal...), s.Cell}
	}
	return State{p.Unverified, p.Size, p.Dimension, cfen, hash, solved, slots, append([]int(nil), p.IDs...), power(p.Size, p.Dimension) - power(p.Size-2, p.Dimension)}
}
func Dispatch(size int, source, moves string) (State, error) {
	return DispatchND(4, size, source, moves)
}

// DispatchND uses dimension 0 to infer it from an imported state.
func DispatchND(dimension, size int, source, moves string) (State, error) {
	var p *Puzzle
	var err error
	if source != "" {
		p, err = Parse(source)
		if err == nil && ((size != 0 && size != p.Size) || (dimension != 0 && dimension != p.Dimension)) {
			return State{}, fmt.Errorf("hypercube size or dimension mismatch")
		}
	} else {
		if dimension == 0 {
			dimension = 4
		}
		p, err = NewND(dimension, size)
	}
	if err != nil {
		return State{}, err
	}
	if err = p.ApplyText(moves); err != nil {
		return State{}, err
	}
	return p.Snapshot(), nil
}
