package cube

// A cycle's setup need not use the seed algorithm's original spatial frame.
// Conjugating the complete algorithm by a rigid rotation only renames faces:
// it costs no playback rotations. Reuse the verified setup tree in all 24
// frames, choosing the shortest available realization of each center cycle.
// Wings remain free until pairing; every other center orbit stays fixed.
type centerCycleFrames struct {
	key   []uint16
	frame []uint8
	cost  []uint8
	faces [][6]Face
}

func nxnCenterCycleFrames(n int, o *reductionOrbit) *centerCycleFrames {
	type frame struct {
		moves []Move
		faces [6]Face
	}
	var identity [6]Face
	for f := range identity {
		identity[f] = Face(f)
	}
	frames := []frame{{faces: identity}}
	seen := map[[6]Face]bool{identity: true}
	for head := 0; head < len(frames); head++ {
		for _, rotation := range []RotationType{X_Rotation, Y_Rotation, Z_Rotation} {
			moves := append(append([]Move(nil), frames[head].moves...), Move{Rotation: rotation, Clockwise: true})
			p := nxnPermutation(n, moves)
			var faces [6]Face
			for f := range faces {
				faces[f] = Face(p[f*n*n] / (n * n))
			}
			if !seen[faces] {
				seen[faces] = true
				frames = append(frames, frame{moves, faces})
			}
		}
	}
	out := &centerCycleFrames{key: make([]uint16, len(o.parent)), frame: make([]uint8, len(o.parent)),
		cost: append([]uint8(nil), o.costs...)}
	for key := range out.key {
		out.key[key] = uint16(key)
	}
	var local [6 * 7 * 7]int
	for i, pos := range o.positions {
		local[pos] = i
	}
	for id, frame := range frames {
		out.faces = append(out.faces, frame.faces)
		p := nxnPermutation(n, frame.moves)
		var inverse [24]int
		for i, pos := range o.positions {
			inverse[local[p[pos]]] = i
		}
		for key, parent := range o.parent {
			if parent < 0 {
				continue
			}
			a, b, c := key/576, key/24%24, key%24
			source := tripleKey(inverse[a], inverse[b], inverse[c])
			if o.costs[source] < out.cost[key] {
				out.key[key], out.frame[key], out.cost[key] = uint16(source), uint8(id), o.costs[source]
			}
		}
	}
	return out
}

func nxnMoveInFrame(m Move, frame [6]Face) Move {
	if m.Rotation != NoRotation {
		face := frame[[]Face{Right, Up, Front}[int(m.Rotation)-1]]
		m.Rotation = []RotationType{X_Rotation, Y_Rotation, Z_Rotation}[nxnAxis(face)]
		if face == Left || face == Down || face == Back {
			m.Clockwise = !m.Clockwise
		}
	} else {
		m.Face = frame[m.Face]
	}
	return m
}
