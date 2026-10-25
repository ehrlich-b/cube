package cube

import "testing"

func TestReductionAssetWordTruncation(t *testing.T) {
	t.Run("reads word then reports truncation", func(t *testing.T) {
		r := &nxnAssetReader{data: []byte{0x34, 0x12, 0xab}}
		if got := r.word(); got != 0x1234 {
			t.Fatalf("word() = %#x, want 0x1234", got)
		}
		if r.pos != 2 {
			t.Fatalf("pos = %d, want 2", r.pos)
		}
		if r.err != nil {
			t.Fatalf("err = %v, want nil", r.err)
		}
		if got := r.word(); got != 0 {
			t.Fatalf("word() = %#x, want 0", got)
		}
		if r.pos != 2 {
			t.Fatalf("pos = %d, want 2", r.pos)
		}
		if r.err == nil || r.err.Error() != "truncated reduction asset at byte 2" {
			t.Fatalf("err = %v, want truncation at byte 2", r.err)
		}
		err := r.err
		if got := r.word(); got != 0 {
			t.Fatalf("word() = %#x, want 0", got)
		}
		if r.pos != 2 {
			t.Fatalf("pos = %d, want 2", r.pos)
		}
		if r.err != err {
			t.Fatalf("err = %v, want same error %v", r.err, err)
		}
	})

	tests := []struct {
		name    string
		data    []byte
		want    int
		wantPos int
		wantErr bool
	}{
		{name: "empty", data: []byte{}, want: 0, wantPos: 0, wantErr: true},
		{name: "single byte", data: []byte{0x34}, want: 0, wantPos: 0, wantErr: true},
		{name: "unsigned little endian", data: []byte{0xff, 0xff}, want: 65535, wantPos: 2, wantErr: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := &nxnAssetReader{data: tt.data}
			if got := r.word(); got != tt.want {
				t.Fatalf("word() = %d, want %d", got, tt.want)
			}
			if r.pos != tt.wantPos {
				t.Fatalf("pos = %d, want %d", r.pos, tt.wantPos)
			}
			if tt.wantErr {
				if r.err == nil || r.err.Error() != "truncated reduction asset at byte 0" {
					t.Fatalf("err = %v, want truncation at byte 0", r.err)
				}
			} else if r.err != nil {
				t.Fatalf("err = %v, want nil", r.err)
			}
		})
	}
}
