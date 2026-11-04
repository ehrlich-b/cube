package cube

import "fmt"

// FindBigPattern searches in increasing depth, matching forward sticker states
// against reverse wildcard patterns. The limit bounds search storage.
func FindBigPattern(start, target *Cube, moves []Move, maxDepth int) ([]Move, bool, error) {
	return findBigPatternLimit(start, target, moves, maxDepth, 4<<30)
}

// FindBigSolved searches for any state with uniform faces, as IsSolved does.
func FindBigSolved(start *Cube, moves []Move, maxDepth int) ([]Move, bool, error) {
	if !searchCubeShape(start) || (start.Size != 4 && start.Size != 5) {
		return nil, false, fmt.Errorf("big solved search requires a 4x4 or 5x5 state")
	}
	counts := map[Color]int{}
	for _, face := range start.Faces {
		for _, row := range face {
			for _, color := range row {
				counts[color]++
			}
		}
	}
	area := start.Size * start.Size
	for _, count := range counts {
		if count%area != 0 {
			return nil, false, nil
		}
	}
	var targets []*Cube
	var build func(int)
	target := NewCube(start.Size)
	build = func(face int) {
		if face == 6 {
			c := NewCube(start.Size)
			for f := range c.Faces {
				for r := range c.Faces[f] {
					copy(c.Faces[f][r], target.Faces[f][r])
				}
			}
			targets = append(targets, c)
			return
		}
		for color, count := range counts {
			if count < area {
				continue
			}
			counts[color] -= area
			for r := range target.Faces[face] {
				for col := range target.Faces[face][r] {
					target.Faces[face][r][col] = color
				}
			}
			build(face + 1)
			counts[color] += area
		}
	}
	build(0)
	return findBigPatternsLimit(start, targets, moves, maxDepth, 4<<30)
}

type bigNode struct {
	state  string
	parent int
	move   int
	depth  int
}

func findBigPatternLimit(start, target *Cube, moves []Move, maxDepth int, limit int64) ([]Move, bool, error) {
	return findBigPatternsLimit(start, []*Cube{target}, moves, maxDepth, limit)
}

func findBigPatternsLimit(start *Cube, targets []*Cube, moves []Move, maxDepth int, limit int64) ([]Move, bool, error) {
	if !searchCubeShape(start) || (start.Size != 4 && start.Size != 5) {
		return nil, false, fmt.Errorf("big pattern search requires matching 4x4 or 5x5 states")
	}
	for _, target := range targets {
		if !searchCubeShape(target) || start.Size != target.Size {
			return nil, false, fmt.Errorf("big pattern search requires matching 4x4 or 5x5 states")
		}
	}
	if moves == nil {
		moves = coordinateMoves[:]
	}
	if err := ValidateMoves(moves, start.Size); err != nil {
		return nil, false, err
	}
	flat := func(c *Cube) string {
		b := make([]byte, 0, 6*c.Size*c.Size)
		for _, face := range c.Faces {
			for _, row := range face {
				for _, v := range row {
					b = append(b, byte(v))
				}
			}
		}
		return string(b)
	}
	// Permutations are generated through the same sticker move machinery as replay.
	n := 6 * start.Size * start.Size
	perms := make([][]int, len(moves))
	inverse := make([][]int, len(moves))
	for i, m := range moves {
		c := NewCube(start.Size)
		for j := 0; j < n; j++ {
			c.Faces[j/(start.Size*start.Size)][j/start.Size%start.Size][j%start.Size] = Color(j)
		}
		c.applyMove(m)
		s := flat(c)
		perms[i] = make([]int, n)
		inverse[i] = make([]int, n)
		for j := 0; j < n; j++ {
			perms[i][j] = int(s[j])
			inverse[i][int(s[j])] = j
		}
	}
	apply := func(s string, p []int) string {
		b := make([]byte, n)
		for j, k := range p {
			b[j] = s[k]
		}
		return string(b)
	}
	match := func(a, b string) bool {
		for i := range a {
			if b[i] != byte(Grey) && a[i] != b[i] {
				return false
			}
		}
		return true
	}
	a := flat(start)
	var roots []string
	for _, target := range targets {
		b := flat(target)
		if match(a, b) {
			return []Move{}, true, nil
		}
		roots = append(roots, b)
	}
	if maxDepth <= 0 {
		return nil, false, nil
	}
	// Each node charge includes a generous allowance for strings, maps and slices.
	charge := int64(0)
	reserve := func() error {
		charge += int64(1024 + 8*n)
		if charge > limit {
			return fmt.Errorf("big pattern search exceeds 4 GB memory limit")
		}
		return nil
	}
	for depth := 1; depth <= maxDepth; depth++ {
		charge = 0
		left, right := depth/2, depth-depth/2
		var rev []bigNode
		seen := map[string]bool{}
		for _, b := range roots {
			if seen[b] {
				continue
			}
			if err := reserve(); err != nil {
				return nil, false, err
			}
			seen[b] = true
			rev = append(rev, bigNode{state: b, parent: -1})
		}
		for head := 0; head < len(rev); head++ {
			cur := rev[head]
			if cur.depth == right {
				continue
			}
			for i := range moves {
				s := apply(cur.state, inverse[i])
				if seen[s] {
					continue
				}
				if err := reserve(); err != nil {
					return nil, false, err
				}
				seen[s] = true
				rev = append(rev, bigNode{s, head, i, cur.depth + 1})
			}
		}
		// Patterns sharing a wildcard mask can be looked up by projecting a state.
		groups := map[string]map[string]int{}
		for i, node := range rev {
			mask := make([]byte, n)
			vals := make([]byte, 0, n)
			for j := 0; j < n; j++ {
				if node.state[j] != byte(Grey) {
					mask[j] = 1
					vals = append(vals, node.state[j])
				}
			}
			key := string(mask)
			if groups[key] == nil {
				groups[key] = map[string]int{}
			}
			v := string(vals)
			if _, ok := groups[key][v]; !ok {
				groups[key][v] = i
			}
		}
		forward := []bigNode{{state: a, parent: -1}}
		fseen := map[string]bool{a: true}
		if err := reserve(); err != nil {
			return nil, false, err
		}
		for head := 0; head < len(forward); head++ {
			cur := forward[head]
			for mask, table := range groups {
				vals := make([]byte, 0, n)
				for j := 0; j < n; j++ {
					if mask[j] != 0 {
						vals = append(vals, cur.state[j])
					}
				}
				if idx, ok := table[string(vals)]; ok {
					var path []Move
					for x := head; forward[x].parent >= 0; x = forward[x].parent {
						path = append(path, moves[forward[x].move])
					}
					for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
						path[i], path[j] = path[j], path[i]
					}
					for x := idx; rev[x].parent >= 0; x = rev[x].parent {
						path = append(path, moves[rev[x].move])
					}
					return path, true, nil
				}
			}
			if cur.depth == left {
				continue
			}
			for i := range moves {
				s := apply(cur.state, perms[i])
				if fseen[s] {
					continue
				}
				if err := reserve(); err != nil {
					return nil, false, err
				}
				fseen[s] = true
				forward = append(forward, bigNode{s, head, i, cur.depth + 1})
			}
		}
	}
	return nil, false, nil
}
