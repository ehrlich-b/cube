package cube

import (
	"strings"
	"testing"
)

func readReductionAssetMoves(t *testing.T, data []byte) (*nxnAssetReader, []Move) {
	t.Helper()
	r := &nxnAssetReader{data: data}
	defer func() {
		if v := recover(); v != nil {
			t.Fatalf("moves panicked on %v: %v", data, v)
		}
	}()
	return r, r.moves(3)
}

func TestReductionAssetMoveErrors(t *testing.T) {
	t.Run("empty action", func(t *testing.T) {
		r, _ := readReductionAssetMoves(t, []byte{0})
		if r.err == nil || !strings.Contains(r.err.Error(), "empty reduction asset action") {
			t.Fatalf("wanted empty reduction asset action error, got %v", r.err)
		}
	})

	t.Run("invalid face", func(t *testing.T) {
		r, _ := readReductionAssetMoves(t, []byte{1, 7, 0})
		if r.err == nil || !strings.Contains(r.err.Error(), "invalid reduction asset move") {
			t.Fatalf("wanted invalid reduction asset move error, got %v", r.err)
		}
	})

	t.Run("truncated word", func(t *testing.T) {
		r, _ := readReductionAssetMoves(t, []byte{1, 0})
		if r.err == nil || !strings.Contains(r.err.Error(), "truncated reduction asset at byte 1") {
			t.Fatalf("wanted truncated reduction asset at byte 1 error, got %v", r.err)
		}
	})

	t.Run("valid move", func(t *testing.T) {
		r, moves := readReductionAssetMoves(t, []byte{1, 11, 0})
		if r.err != nil {
			t.Fatalf("valid move rejected: %v", r.err)
		}
		if r.pos != 3 {
			t.Fatalf("wanted reader position 3, got %d", r.pos)
		}
		if len(moves) != 1 {
			t.Fatalf("wanted one move, got %d", len(moves))
		}
		want := Move{Face: Right, Clockwise: true}
		if moves[0] != want {
			t.Fatalf("wanted %+v, got %+v", want, moves[0])
		}
		if moves[0].Double || moves[0].Wide || moves[0].WideDepth != 0 ||
			moves[0].Layer != 0 || moves[0].Slice != NoSlice || moves[0].Rotation != NoRotation {
			t.Fatalf("wanted zero-valued remaining fields, got %+v", moves[0])
		}
	})
}
