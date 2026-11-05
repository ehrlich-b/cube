// Package hypercube models boundary pieces of a four dimensional NxNxNxN cube.
// Positions and normals are exact integers; all stickers on a piece rotate together.
package hypercube

import (
	"crypto/sha256"
	"fmt"
	"strconv"
	"strings"
)

type Vec [4]int
type Slot struct {
	Position Vec `json:"position"`
	Normal   Vec `json:"normal"`
	Cell     int `json:"cell"`
}
type Move struct{ Axis, Sign, A, B, Turns int }
type Puzzle struct {
	Unverified bool
	Size       int
	Slots      []Slot
	IDs        []int
	addresses  map[[8]int]int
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

func key(p, n Vec) [8]int { return [8]int{p[0], p[1], p[2], p[3], n[0], n[1], n[2], n[3]} }
func New(size int) (*Puzzle, error) {
	if size != 2 && size != 3 {
		return nil, fmt.Errorf("4D puzzles support sizes 2 and 3")
	}
	p := &Puzzle{Size: size, addresses: make(map[[8]int]int)}
	for axis := 0; axis < 4; axis++ {
		for side := 0; side < 2; side++ {
			sign := 2*side - 1
			for i := 0; i < size*size*size; i++ {
				var pos, n Vec
				pos[axis] = sign * (size - 1)
				n[axis] = sign
				rem := i
				for j := 3; j >= 0; j-- {
					if j != axis {
						pos[j] = 2*(rem%size) - (size - 1)
						rem /= size
					}
				}
				s := Slot{pos, n, axis*2 + side}
				p.addresses[key(pos, n)] = len(p.Slots)
				p.IDs = append(p.IDs, len(p.Slots))
				p.Slots = append(p.Slots, s)
			}
		}
	}
	return p, nil
}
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
	if len(token) != 5 || token[2] != ':' {
		return m, fmt.Errorf("use a facet and tangent plane, for example X+:YZ")
	}
	m.Axis = strings.IndexByte("XYZW", token[0])
	m.A = strings.IndexByte("XYZW", token[3])
	m.B = strings.IndexByte("XYZW", token[4])
	m.Sign = 1
	if token[1] == '-' {
		m.Sign = -1
	} else if token[1] != '+' {
		m.Sign = 0
	}
	if m.Axis < 0 || m.A < 0 || m.B < 0 || m.A >= m.B || m.A == m.Axis || m.B == m.Axis || m.Sign == 0 {
		return m, fmt.Errorf("invalid tangent-plane twist %q", original)
	}
	return m, nil
}
func rotate(v Vec, m Move) Vec {
	for t := 0; t < m.Turns; t++ {
		v[m.A], v[m.B] = -v[m.B], v[m.A]
	}
	return v
}
func (p *Puzzle) Permutation(m Move) ([]int, error) {
	if m.Axis < 0 || m.Axis > 3 || m.A < 0 || m.B > 3 || m.A >= m.B || m.A == m.Axis || m.B == m.Axis || (m.Sign != 1 && m.Sign != -1) || m.Turns < 1 || m.Turns > 3 {
		return nil, fmt.Errorf("invalid move")
	}
	perm := make([]int, len(p.Slots))
	for i, s := range p.Slots {
		perm[i] = i
		if s.Position[m.Axis] == m.Sign*(p.Size-1) {
			perm[i] = p.addresses[key(rotate(s.Position, m), rotate(s.Normal, m))]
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
	parts := strings.Split(source, "|")
	if len(parts) != 3 || parts[0] != "H4" || len(source) > 4808 {
		return nil, fmt.Errorf("invalid 4D state")
	}
	n, err := strconv.Atoi(parts[1])
	if err != nil {
		return nil, err
	}
	p, err := New(n)
	if err != nil {
		return nil, err
	}
	ids := strings.Split(parts[2], ".")
	if len(ids) != len(p.IDs) {
		return nil, fmt.Errorf("incorrect sticker count")
	}
	seen := make(map[int]bool)
	pieceDest := make(map[Vec]Vec)
	destPiece := make(map[Vec]Vec)
	for i, t := range ids {
		id, e := strconv.ParseInt(t, 36, 32)
		if e != nil || id < 0 || int(id) >= len(ids) || seen[int(id)] {
			return nil, fmt.Errorf("invalid sticker bijection")
		}
		seen[int(id)] = true
		p.IDs[i] = int(id)
		home, dest := p.Slots[id].Position, p.Slots[i].Position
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
		return nil, fmt.Errorf("noncanonical 4D state")
	}
	return p, nil
}
func (p *Puzzle) Snapshot() State {
	ids := make([]string, len(p.IDs))
	solved := true
	pieces := make(map[Vec]bool)
	for i, id := range p.IDs {
		ids[i] = strconv.FormatInt(int64(id), 36)
		solved = solved && id == i
		pieces[p.Slots[i].Position] = true
	}
	cfen := "H4|" + strconv.Itoa(p.Size) + "|" + strings.Join(ids, ".")
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(cfen)))
	return State{p.Unverified, p.Size, 4, cfen, hash, solved, p.Slots, append([]int(nil), p.IDs...), len(pieces)}
}
func Dispatch(size int, source, moves string) (State, error) {
	var p *Puzzle
	var err error
	if source != "" {
		p, err = Parse(source)
		if err == nil && size != 0 && size != p.Size {
			return State{}, fmt.Errorf("4D size mismatch")
		}
	} else {
		p, err = New(size)
	}
	if err != nil {
		return State{}, err
	}
	if err = p.ApplyText(moves); err != nil {
		return State{}, err
	}
	return p.Snapshot(), nil
}
