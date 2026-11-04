package cube

// Fixed color labels permit odd edge permutations after slice turns. Centers
// are tracked separately instead of relabeling pieces after every move.
const tripleSize = 24 * 24 * 24
const centerUnreachable = 65535

type centerProjection struct {
	corner bool
	ids    [3]int
	next   []uint16
	dist   []uint16
}

type centerSearch struct {
	moves       []Move
	projections [7]centerProjection
	centerNext  []uint16
	centerDist  [720]uint16
	goalPieces  [][7]int
	goalCenters []int
	path        []Move
	skip        [][]bool
}

// FindSolved searches all rigid solved orientations together, since slice and
// wide turns may change the centers of the shortest solved endpoint.
func FindSolved(start *Cube, moves []Move, maxDepth int) ([]Move, bool) {
	if !searchCubeShape(start) {
		return nil, false
	}
	if start.IsSolved() {
		return []Move{}, true
	}
	if start.Size != 3 || Validate3x3(start) != nil || ValidateMoves(moves, 3) != nil {
		return nil, false
	}
	goals := []*Cube{NewCube(3)}
	seen := map[[6]Color]bool{centerKey(goals[0]): true}
	for head := 0; head < len(goals); head++ {
		for _, axis := range []RotationType{X_Rotation, Y_Rotation, Z_Rotation} {
			goal := goals[head].clone()
			goal.ApplyMove(Move{Rotation: axis, Clockwise: true})
			if key := centerKey(goal); !seen[key] {
				seen[key] = true
				goals = append(goals, goal)
			}
		}
	}
	if moves == nil {
		moves = coordinateMoves[:]
	}
	return centerCoordinateSearch(start, goals, moves, maxDepth)
}

func centerPermutation(c *Cube) [6]uint8 {
	home := centerKey(NewCube(3))
	var p [6]uint8
	for slot, color := range centerKey(c) {
		for id, want := range home {
			if color == want {
				p[slot] = uint8(id)
			}
		}
	}
	return p
}

func tripleIndex(a, b, c int) int { return (a*24+b)*24 + c }

func pieceSlots(s cubie, corner bool) [12]int {
	var slots [12]int
	if corner {
		for pos, id := range s.cp {
			slots[id] = pos*3 + int(s.co[pos])
		}
	} else {
		for pos, id := range s.ep {
			slots[id] = pos*2 + int(s.eo[pos])
		}
	}
	return slots
}

func (p *centerProjection) coordinate(state cubie) int {
	slots := pieceSlots(state, p.corner)
	return tripleIndex(slots[p.ids[0]], slots[p.ids[1]], slots[p.ids[2]])
}

// Reverse BFS over just the supplied alphabet is admissible even for alphabets
// lacking inverses. The seven three-piece projections need no solver assets.
func centerCoordinateSearch(start *Cube, goals []*Cube, moves []Move, maxDepth int) ([]Move, bool) {
	for _, goal := range goals {
		for _, face := range goal.Faces {
			for _, row := range face {
				for _, color := range row {
					if color < White || color > Grey {
						return nil, false
					}
				}
			}
		}
	}
	s := centerSearch{moves: moves}
	transforms := make([]cubie, len(moves))
	centers := make([][6]uint8, len(moves))
	for i, move := range moves {
		c := NewCube(3)
		c.ApplyMove(move)
		transforms[i], centers[i] = readCubie(c), centerPermutation(c)
	}
	// Prune only pairs whose complete transformation is identity or an allowed
	// single move. No assumption about inverse or half-turn availability is made.
	s.skip = make([][]bool, len(moves))
	for a, first := range transforms {
		s.skip[a] = make([]bool, len(moves))
		for b, second := range transforms {
			pair := first.mul(second)
			var cp [6]uint8
			for i, source := range centers[b] {
				cp[i] = centers[a][source]
			}
			s.skip[a][b] = pair == identityCubie() && cp == [6]uint8{0, 1, 2, 3, 4, 5}
			for c, single := range transforms {
				if pair == single && cp == centers[c] {
					s.skip[a][b] = true
				}
			}
		}
	}
	var tables, reverse [2][]uint16
	for kind := 0; kind < 2; kind++ {
		var forwardPiece, reversePiece [][24]int
		for _, transform := range transforms {
			var f, r [24]int
			orientations := 2 + kind
			for source := 0; source < 24; source++ {
				pos, ori := source/orientations, source%orientations
				if kind == 1 {
					for dest, from := range transform.cp {
						if int(from) == pos {
							f[source] = dest*3 + (ori+int(transform.co[dest]))%3
						}
					}
				} else {
					for dest, from := range transform.ep {
						if int(from) == pos {
							f[source] = dest*2 + (ori ^ int(transform.eo[dest]))
						}
					}
				}
				r[f[source]] = source
			}
			forwardPiece = append(forwardPiece, f)
			reversePiece = append(reversePiece, r)
		}
		tables[kind] = make([]uint16, tripleSize*len(moves))
		reverse[kind] = make([]uint16, tripleSize*len(moves))
		for x := 0; x < tripleSize; x++ {
			a, b, c := x/576, x/24%24, x%24
			for m, f := range forwardPiece {
				r := reversePiece[m]
				tables[kind][x*len(moves)+m] = uint16(tripleIndex(f[a], f[b], f[c]))
				reverse[kind][x*len(moves)+m] = uint16(tripleIndex(r[a], r[b], r[c]))
			}
		}
	}
	patterns := make([]cubiePattern, len(goals))
	for i, goal := range goals {
		patterns[i] = compileCubiePattern(goal)
	}
	var coordinates [7]int
	for g := range s.projections {
		p := &s.projections[g]
		kind, first := 0, g*3
		if g >= 4 {
			kind, first = 1, (g-4)*3
		}
		p.corner, p.ids, p.next = kind == 1, [3]int{first, first + 1, first + 2}, tables[kind]
		if g == 6 {
			// Repeat one of the last two corners.
			p.ids[2] = first
		}
		p.dist = make([]uint16, tripleSize)
		queue := make([]uint16, 0, tripleSize)
		for x := range p.dist {
			p.dist[x] = centerUnreachable
			a := [3]int{x / 576, x / 24 % 24, x % 24}
			for _, pattern := range patterns {
				ok := true
				for i, id := range p.ids {
					if p.corner {
						ok = ok && pattern.corners[id][a[i]] == 0
					} else {
						ok = ok && pattern.edges[id][a[i]] == 0
					}
				}
				if ok {
					p.dist[x] = 0
					queue = append(queue, uint16(x))
					break
				}
			}
		}
		for head := 0; head < len(queue); head++ {
			x := int(queue[head])
			for _, y := range reverse[kind][x*len(moves) : (x+1)*len(moves)] {
				if p.dist[y] == centerUnreachable {
					p.dist[y] = p.dist[x] + 1
					queue = append(queue, y)
				}
			}
		}
		coordinates[g] = p.coordinate(readCubie(start))
	}
	// Centers have 24 physical frames, embedded in the 720 permutations.
	// Wildcard center goals seed every compatible frame.
	s.centerNext = make([]uint16, 720*len(moves))
	centerReverse := make([]uint16, 720*len(moves))
	queue := make([]int, 0, 720)
	home := centerKey(NewCube(3))
	for x := range s.centerDist {
		var p [6]uint8
		setPermutation(p[:], x)
		s.centerDist[x] = centerUnreachable
		for _, goal := range goals {
			ok := true
			for slot, id := range p {
				want := goal.Faces[slot][1][1]
				ok = ok && (want == Grey || want == home[id])
			}
			if ok {
				s.centerDist[x] = 0
				queue = append(queue, x)
				break
			}
		}
		for m, move := range centers {
			var next [6]uint8
			for slot, source := range move {
				next[slot] = p[source]
			}
			y := permutationRank(next[:])
			s.centerNext[x*len(moves)+m] = uint16(y)
			centerReverse[y*len(moves)+m] = uint16(x)
		}
	}
	for head := 0; head < len(queue); head++ {
		x := queue[head]
		for _, y := range centerReverse[x*len(moves) : (x+1)*len(moves)] {
			if s.centerDist[y] == centerUnreachable {
				s.centerDist[y] = s.centerDist[x] + 1
				queue = append(queue, int(y))
			}
		}
	}
	// Multi-goal projections relax the grip independently. Store complete
	// endpoints as well, so a zero bound alone cannot accept a mixed grip.
	if len(goals) > 1 {
		for _, goal := range goals {
			cp := centerPermutation(goal)
			s.goalCenters = append(s.goalCenters, permutationRank(cp[:]))
			var pieces [7]int
			for g, p := range s.projections {
				pieces[g] = p.coordinate(readCubie(goal))
			}
			s.goalPieces = append(s.goalPieces, pieces)
		}
	}
	cp := centerPermutation(start)
	center := permutationRank(cp[:])
	lower := s.bound(coordinates, center)
	if lower == centerUnreachable {
		return nil, false
	}
	for depth := lower; depth <= maxDepth; depth++ {
		s.path = make([]Move, depth)
		if s.dfs(coordinates, center, depth, 0, -1) {
			return s.path, true
		}
	}
	return nil, false
}

func (s *centerSearch) bound(pieces [7]int, center int) int {
	h := int(s.centerDist[center])
	for g, x := range pieces {
		h = max(h, int(s.projections[g].dist[x]))
	}
	return h
}

func (s *centerSearch) dfs(pieces [7]int, center, left, level, prev int) bool {
	h := s.bound(pieces, center)
	if h == centerUnreachable || h > left {
		return false
	}
	if left == 0 {
		if len(s.goalPieces) == 0 {
			return true
		}
		for i, goal := range s.goalPieces {
			if pieces == goal && center == s.goalCenters[i] {
				return true
			}
		}
		return false
	}
	for m, move := range s.moves {
		if prev >= 0 && s.skip[prev][m] {
			continue
		}
		var next [7]int
		for g, x := range pieces {
			next[g] = int(s.projections[g].next[x*len(s.moves)+m])
		}
		s.path[level] = move
		if s.dfs(next, int(s.centerNext[center*len(s.moves)+m]), left-1, level+1, m) {
			return true
		}
	}
	return false
}
