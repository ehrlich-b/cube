package cube

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/binary"
	"io"
	"testing"
	"time"
)

// dsCoordinateCap bounds browser-table decoder input. The complete valid export
// from the embedded native asset fits below this limit.
const dsCoordinateCap = 4_194_304

func dsBrowserPayload(tb testing.TB, data []byte) []byte {
	tb.Helper()
	z, err := gzip.NewReader(bytes.NewReader(data[64:]))
	if err != nil {
		tb.Fatal(err)
	}
	payload, err := io.ReadAll(z)
	if err != nil {
		z.Close()
		tb.Fatal(err)
	}
	if err := z.Close(); err != nil {
		tb.Fatal(err)
	}
	return payload
}

// dsBrowserResigned reuses the asset's move fingerprint and recomputes the
// checksum, so mutations reach the framing parser instead of the hash gate.
func dsBrowserResigned(tb testing.TB, data, payload []byte) []byte {
	tb.Helper()
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	if _, err := z.Write(payload); err != nil {
		tb.Fatal(err)
	}
	if err := z.Close(); err != nil {
		tb.Fatal(err)
	}
	body := append(append([]byte(nil), data[32:64]...), b.Bytes()...)
	sum := sha256.Sum256(body)
	return append(sum[:], body...)
}

// dsCountOffsets locates a length word from each payload section. Mutating them
// exercises word, byte and key framing independently.
func dsCountOffsets(payload []byte) (word, byteField, keys int) {
	pos := 4
	for i := range coordinateWordFields(&coordinateTables{}) {
		if i == 0 {
			word = pos
		}
		count := int(binary.LittleEndian.Uint32(payload[pos:]))
		pos += 4 + count*2
	}
	for i := range coordinateByteFields(&coordinateTables{}) {
		if i == 0 {
			byteField = pos
		}
		count := int(binary.LittleEndian.Uint32(payload[pos:]))
		pos += 4 + count
	}
	return word, byteField, pos
}

func TestDsCoordinateDecoder(t *testing.T) {
	data, err := ExportBrowserCoordinates()
	if err != nil {
		t.Fatal(err)
	}
	if len(data) != 3_009_441 {
		t.Fatalf("browser export = %d bytes, want the verified 3,009,441", len(data))
	}
	if len(data) > dsCoordinateCap {
		t.Fatalf("browser export = %d bytes exceeds decoder cap %d", len(data), dsCoordinateCap)
	}
	if maxBrowserCoordinateBytes != dsCoordinateCap {
		t.Fatalf("decoder cap = %d, want %d", maxBrowserCoordinateBytes, dsCoordinateCap)
	}

	original := append([]byte(nil), data...)
	got := decodeBrowserCoordinates(data, time.Time{})
	if got == nil {
		t.Fatal("full valid browser export rejected")
	}
	if !bytes.Equal(data, original) {
		t.Fatal("decoder mutated its input")
	}
	if validateCoordinateTables(got, time.Time{}) == nil {
		t.Fatal("accepted browser tables fail the existing validator")
	}
	for _, field := range []struct {
		name string
		got  int
		want int
	}{
		{"TwistRepresentatives", len(got.TwistRepresentatives), 168},
		{"Twist", len(got.Twist), 39_366},
		{"Flip", len(got.Flip), 36_864},
		{"Slice", len(got.Slice), 8_910},
		{"Corner", len(got.Corner), 725_760},
		{"Edge2", len(got.Edge2), 725_760},
		{"Slice2", len(got.Slice2), 432},
		{"TwistFlip", len(got.TwistFlip), 331_776},
		{"CornerDistance", len(got.CornerDistance), 40_320},
		{"CornerComb", len(got.CornerComb), 40_320},
		{"PermInverse", len(got.PermInverse), 40_320},
		{"SliceInverse", len(got.SliceInverse), 24},
		{"TwistSym", len(got.TwistSym), 2_187},
		{"TwistFlipSym", len(got.TwistFlipSym), 2_187},
		{"SliceSym", len(got.SliceSym), 495},
		{"SymTwist", len(got.SymTwist), 34_992},
		{"SymFlip", len(got.SymFlip), 32_768},
		{"SymFlipDelta", len(got.SymFlipDelta), 7_920},
		{"SymSlice", len(got.SymSlice), 7_920},
		{"PermSymCorner", len(got.PermSymCorner), 40_320},
		{"PermSymEdge", len(got.PermSymEdge), 40_320},
		{"SymSlice2", len(got.SymSlice2), 384},
		{"SymCornerComb", len(got.SymCornerComb), 2_240},
		{"SymEdgeComb", len(got.SymEdgeComb), 2_240},
	} {
		if field.got != field.want {
			t.Fatalf("%s = %d, want %d", field.name, field.got, field.want)
		}
	}
	if len(got.NearPhase1Keys) == 0 || len(got.NearPhase1Keys) != len(got.NearPhase1Distances) {
		t.Fatalf("near-phase-one frontier = %d keys/%d distances", len(got.NearPhase1Keys), len(got.NearPhase1Distances))
	}

	if decodeBrowserCoordinates(data, time.Now().Add(-time.Second)) != nil {
		t.Fatal("expired deadline accepted")
	}

	// Raw framing damage: truncated compression/header, checksum, trailing byte.
	for _, kept := range []int{0, 1, 32, 63, 64, len(data) / 2, len(data) - 1} {
		if decodeBrowserCoordinates(data[:kept], time.Time{}) != nil {
			t.Fatalf("accepted %d-byte truncation", kept)
		}
	}
	withTrailing := append(append([]byte(nil), data...), 0)
	if decodeBrowserCoordinates(withTrailing, time.Time{}) != nil {
		t.Fatal("accepted trailing compressed byte")
	}
	// Inputs above the cap are rejected without hashing or inflating them.
	oversized := make([]byte, dsCoordinateCap+1)
	copy(oversized, data)
	if decodeBrowserCoordinates(oversized, time.Time{}) != nil {
		t.Fatal("accepted input above decoder cap")
	}

	payload := dsBrowserPayload(t, data)
	word, byteField, keys := dsCountOffsets(payload)
	for _, mutate := range []struct {
		name string
		fn   func([]byte) []byte
	}{
		{"wrong schema magic", func(p []byte) []byte { p[0] ^= 1; return p }},
		{"truncated schema header", func(p []byte) []byte { return p[:3] }},
		{"truncated schema length", func(p []byte) []byte { return p[:4] }},
		{"exaggerated word length", func(p []byte) []byte { binary.LittleEndian.PutUint32(p[word:], ^uint32(0)); return p }},
		{"exaggerated byte length", func(p []byte) []byte { binary.LittleEndian.PutUint32(p[byteField:], ^uint32(0)); return p }},
		{"exaggerated key length", func(p []byte) []byte { binary.LittleEndian.PutUint32(p[keys:], ^uint32(0)); return p }},
		{"trailing payload bytes", func(p []byte) []byte { return append(p, 0) }},
	} {
		t.Run(mutate.name, func(t *testing.T) {
			broken := mutate.fn(append([]byte(nil), payload...))
			if decodeBrowserCoordinates(dsBrowserResigned(t, data, broken), time.Time{}) != nil {
				t.Fatal("accepted re-signed invalid browser framing")
			}
		})
	}
}

func FuzzDsCoordinateDecoder(f *testing.F) {
	data, err := ExportBrowserCoordinates()
	if err != nil {
		f.Fatal(err)
	}
	if len(data) > dsCoordinateCap {
		f.Fatalf("browser export = %d bytes exceeds decoder cap %d", len(data), dsCoordinateCap)
	}
	payload := dsBrowserPayload(f, data)
	f.Add(data)
	for _, mutate := range []func([]byte) []byte{
		func(p []byte) []byte { p[0] ^= 1; return p },
		func(p []byte) []byte { return p[:4] },
		func(p []byte) []byte { binary.LittleEndian.PutUint32(p[4:], ^uint32(0)); return p },
		func(p []byte) []byte { return append(p, 0) },
	} {
		f.Add(dsBrowserResigned(f, data, mutate(append([]byte(nil), payload...))))
	}

	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > dsCoordinateCap {
			t.Skipf("input = %d bytes exceeds decoder cap %d", len(data), dsCoordinateCap)
		}
		original := append([]byte(nil), data...)
		got := decodeBrowserCoordinates(data, time.Time{})
		if !bytes.Equal(data, original) {
			t.Fatal("decoder mutated its input")
		}
		if decodeBrowserCoordinates(data, time.Now().Add(-time.Second)) != nil {
			t.Fatal("expired deadline accepted")
		}
		if got != nil && validateCoordinateTables(got, time.Time{}) == nil {
			t.Fatal("accepted browser tables fail the existing validator")
		}
	})
}
