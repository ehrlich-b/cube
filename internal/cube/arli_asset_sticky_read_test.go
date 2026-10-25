package cube

import "testing"

func TestReductionAssetTakeStickyError(t *testing.T) {
	r := nxnAssetReader{data: []byte{10, 20, 30}}

	got := r.take(2)
	if len(got) != 2 || got[0] != 10 || got[1] != 20 {
		t.Fatalf("take(2) = %v, want [10 20]", got)
	}
	if r.pos != 2 || r.err != nil {
		t.Fatalf("after take(2): pos = %d, err = %v; want pos 2, err nil", r.pos, r.err)
	}

	if got := r.take(2); got != nil {
		t.Fatalf("truncated take(2) = %v, want nil", got)
	}
	if r.pos != 2 {
		t.Fatalf("truncated take(2) advanced pos to %d, want 2", r.pos)
	}
	if r.err == nil || r.err.Error() != "truncated reduction asset at byte 2" {
		t.Fatalf("truncated take(2) err = %v, want truncated reduction asset at byte 2", r.err)
	}
	sticky := r.err

	for _, n := range []int{1, 0} {
		if got := r.take(n); got != nil {
			t.Fatalf("take(%d) after error = %v, want nil", n, got)
		}
		if r.pos != 2 {
			t.Fatalf("take(%d) after error advanced pos to %d, want 2", n, r.pos)
		}
		if r.err != sticky {
			t.Fatalf("take(%d) after error replaced error: got %v, want %v", n, r.err, sticky)
		}
	}

	full := nxnAssetReader{data: []byte{10, 20, 30}}
	if got := full.take(3); len(got) != 3 || got[0] != 10 || got[1] != 20 || got[2] != 30 {
		t.Fatalf("take(3) = %v, want [10 20 30]", got)
	}
	if full.pos != 3 || full.err != nil {
		t.Fatalf("after take(3): pos = %d, err = %v; want pos 3, err nil", full.pos, full.err)
	}

	if got := full.take(0); len(got) != 0 {
		t.Fatalf("take(0) at EOF returned %d bytes, want 0", len(got))
	}
	if full.pos != 3 || full.err != nil {
		t.Fatalf("take(0) at EOF: pos = %d, err = %v; want pos 3, err nil", full.pos, full.err)
	}

	if got := full.take(1); got != nil {
		t.Fatalf("take(1) at EOF = %v, want nil", got)
	}
	if full.pos != 3 {
		t.Fatalf("take(1) at EOF advanced pos to %d, want 3", full.pos)
	}
	if full.err == nil || full.err.Error() != "truncated reduction asset at byte 3" {
		t.Fatalf("take(1) at EOF err = %v, want truncated reduction asset at byte 3", full.err)
	}
}
