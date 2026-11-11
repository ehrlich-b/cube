package cube

import (
	"fmt"
	"testing"
)

// Each byte selects a fixed operation. Keeping fixtures independent of Record's
// validation lets rejected batches be checked without duplicating its predicate.
func dsLessonBatches() ([][]Move, [][]Move) {
	valid := [][]Move{
		nil,
		{{Face: Right, Clockwise: true}},
		{{Face: Up, Double: true}, {Face: Front}, {Face: Left, Clockwise: true}},
		{{Slice: M_Slice, Clockwise: true}, {Slice: E_Slice}, {Slice: S_Slice, Double: true}},
		{{Rotation: X_Rotation, Clockwise: true}, {Rotation: Y_Rotation, Double: true}, {Rotation: Z_Rotation}},
		{{Face: Right, Wide: true, Clockwise: true}, {Face: Up, Wide: true, WideDepth: 3}, {Face: Back, Wide: true, WideDepth: 1}},
		{{Face: Right, Layer: 1, Clockwise: true}, {Face: Left, Layer: 2}, {Face: Down, Double: true}, {Face: Back, Clockwise: true}, {Face: Front}, {Face: Up}, {Face: Right}, {Face: Left}},
	}
	invalidMoves := []Move{
		{Face: Face(-1)}, {Face: Face(6)}, {Layer: -1}, {Layer: 3},
		{Wide: true, WideDepth: -1}, {Wide: true, WideDepth: 4},
		{Slice: SliceType(-1)}, {Slice: SliceType(4)},
		{Rotation: RotationType(-1)}, {Rotation: RotationType(4)},
		{Slice: M_Slice, Rotation: X_Rotation}, {Slice: M_Slice, Wide: true},
		{Rotation: X_Rotation, Layer: 1}, {Rotation: Y_Rotation, WideDepth: 1},
		{Wide: true, Layer: 1}, {WideDepth: 1},
	}
	invalid := make([][]Move, len(invalidMoves))
	for i, move := range invalidMoves {
		// A valid prefix makes partial application observable; a valid suffix also
		// ensures rejection cannot be mistaken for accepting the rest of the batch.
		invalid[i] = []Move{{Face: Right, Clockwise: true}, move, {Face: Up}}
	}
	return valid, invalid
}

func dsLessonEqual(t *testing.T, where string, got, want *Cube) {
	t.Helper()
	if got == nil || got.Size != 3 {
		t.Fatalf("%s: expected a 3x3 snapshot", where)
	}
	for face := 0; face < 6; face++ {
		if len(got.Faces[face]) != 3 {
			t.Fatalf("%s: face %d row count", where, face)
		}
		for row := 0; row < 3; row++ {
			if len(got.Faces[face][row]) != 3 {
				t.Fatalf("%s: face %d row %d width", where, face, row)
			}
			for col := 0; col < 3; col++ {
				if got.Faces[face][row][col] != want.Faces[face][row][col] {
					t.Fatalf("%s: sticker [%d][%d][%d]: got %d want %d", where, face, row, col, got.Faces[face][row][col], want.Faces[face][row][col])
				}
			}
		}
	}
}

func dsLessonTrace(t *testing.T, trace []byte) {
	t.Helper()
	// Reserve three of the 64 selected operations for terminal history checks.
	// State observations in check are oracle assertions after each operation.
	if len(trace) > 61 {
		trace = trace[:61]
	}
	valid, invalid := dsLessonBatches()
	trace = append(append([]byte(nil), trace...),
		byte(len(valid)+len(invalid)+2), // Reset checks all remaining batches.
		byte(len(valid)+len(invalid)+1), // Undo must see empty history.
		byte(len(valid)+len(invalid)+2)) // Repeated Reset must be empty.
	constructors := []struct {
		name       string
		newSession func(*Cube) (*FirstLayerSession, error)
	}{{"first-layer", NewFirstLayerSession}, {"beginner", NewBeginnerSession}}
	for _, constructor := range constructors {
		t.Run(constructor.name, func(t *testing.T) {
			// Always rebuild from a fresh cube, never from session snapshots or history.
			initial := []Move{{Face: Front, Clockwise: true}, {Face: Up, Double: true}, {Face: Left}}
			replay := func(stack [][]Move) *Cube {
				c := NewCube(3)
				if err := c.ApplyMoves(initial); err != nil {
					t.Fatal(err)
				}
				for _, batch := range stack {
					if err := c.ApplyMoves(batch); err != nil {
						t.Fatal(err)
					}
				}
				return c
			}
			input := replay(nil)
			session, err := constructor.newSession(input)
			if err != nil {
				t.Fatal(err)
			}
			// The constructor must own its initial and current state too.
			input.Faces[Front][0][0] = Grey
			var stack [][]Move
			check := func(where string) {
				want := replay(stack)
				dsLessonEqual(t, where, session.State(), want)
				snapshot := session.State()
				for face := 0; face < 6; face++ {
					for row := 0; row < 3; row++ {
						for col := 0; col < 3; col++ {
							snapshot.Faces[face][row][col] = Grey
						}
					}
				}
				snapshot.Size = 2
				dsLessonEqual(t, where+" after snapshot mutation", session.State(), want)
			}
			// Physical replay plus the expected move count checks inverse batches
			// independently of inverseSequence, including batches with net identity.
			inverse := func(where string, before *Cube, moves []Move, count int) {
				if len(moves) != count {
					t.Fatalf("%s: inverse has %d moves, want %d", where, len(moves), count)
				}
				if err := before.ApplyMoves(moves); err != nil {
					t.Fatalf("%s: invalid inverse: %v", where, err)
				}
				dsLessonEqual(t, where+" physical inverse", before, replay(stack))
			}
			check("initial")
			for step, op := range trace {
				where := fmt.Sprintf("step %d op %d", step, op)
				choice := int(op) % (len(valid) + len(invalid) + 3)
				switch {
				case choice < len(valid):
					fixture := valid[choice]
					moves := append([]Move(nil), fixture...)
					if err := session.Record(moves); err != nil {
						t.Fatalf("%s: valid record: %v", where, err)
					}
					if len(fixture) != 0 {
						stack = append(stack, append([]Move(nil), fixture...))
					}
					for i := range moves {
						moves[i] = Move{Face: Face(99)}
					}
				case choice < len(valid)+len(invalid):
					moves := append([]Move(nil), invalid[choice-len(valid)]...)
					if err := session.Record(moves); err == nil {
						t.Fatalf("%s: invalid record accepted", where)
					}
					for i := range moves {
						moves[i] = Move{Face: Down, Clockwise: true}
					}
				case choice == len(valid)+len(invalid):
					// State ownership is exercised by check after every operation.
				case choice == len(valid)+len(invalid)+1:
					before := replay(stack)
					moves, ok := session.Undo()
					count := 0
					if ok != (len(stack) > 0) {
						t.Fatalf("%s: Undo presence %v, history depth %d", where, ok, len(stack))
					}
					if len(stack) > 0 {
						count = len(stack[len(stack)-1])
						stack = stack[:len(stack)-1]
					}
					inverse(where, before, moves, count)
				default:
					before := replay(stack)
					count := 0
					for _, batch := range stack {
						count += len(batch)
					}
					moves := session.Reset()
					stack = nil
					inverse(where, before, moves, count)
				}
				check(where)
			}
		})
	}
}

func TestDsLessonTrace(t *testing.T) {
	valid, invalid := dsLessonBatches()
	undo, reset := byte(len(valid)+len(invalid)+1), byte(len(valid)+len(invalid)+2)
	traces := [][]byte{nil, {undo, undo, reset, reset}, {1, 2, undo, 3, reset, undo, reset}, {1, 7, undo, undo}, {1, 2, 7, reset, undo}}
	// Cover every fixture with both existing history and subsequent recovery.
	for op := 0; op < len(valid)+len(invalid); op++ {
		traces = append(traces, []byte{1, byte(op), undo, reset, undo})
	}
	bounded := make([]byte, 64)
	for i := range bounded {
		bounded[i] = byte(i)
	}
	traces = append(traces, bounded)
	for i, trace := range traces {
		t.Run(fmt.Sprintf("trace-%d", i), func(t *testing.T) { dsLessonTrace(t, trace) })
	}
}

func FuzzDsLessonTrace(f *testing.F) {
	for _, seed := range [][]byte{nil, {24, 24, 25, 25}, {1, 7, 24, 24}, {1, 2, 7, 25, 24}, {3, 4, 5, 6, 24, 25}, {0, 23, 0, 24, 25}} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, trace []byte) { dsLessonTrace(t, trace) })
}
