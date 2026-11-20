package cube

import (
	"encoding/binary"
	"time"
)

// Browser assets are a few megabytes; reject oversized input before hashing or inflating.
const maxBrowserCoordinateBytes = 4 << 20

// The flat native and browser payloads store fields in this fixed order.
type coordinateWordField struct {
	values *[]uint16
	limit  uint16 // Exclusive upper bound for a coordinate or symmetry code.
}

func coordinateWordFields(t *coordinateTables) []coordinateWordField {
	return []coordinateWordField{
		{&t.TwistRepresentatives, 2187}, {&t.Twist, 2187}, {&t.Flip, 2048}, {&t.Slice, 495},
		{&t.Corner, 40320}, {&t.Edge2, 40320}, {&t.Slice2, 24}, {&t.PermInverse, 40320}, {&t.SliceInverse, 24},
		{&t.PermSymCorner, 2768 * 16}, {&t.PermSymEdge, 2768 * 16}, {&t.SymSlice2, 24},
		{&t.SymCornerComb, 140}, {&t.SymEdgeComb, 140}, {&t.TwistSym, 168 * 16}, {&t.SliceSym, 45 * 16},
		{&t.TwistFlipSym, 324 * 16}, {&t.SymTwist, 2187}, {&t.SymFlip, 2048}, {&t.SymFlipDelta, 2048}, {&t.SymSlice, 495},
	}
}

func coordinateByteFields(t *coordinateTables) []*[]uint8 {
	return []*[]uint8{&t.NearPhase1Distances, &t.TwistSlice, &t.FlipSlice, &t.TwistFlip, &t.CornerSlice,
		&t.EdgeSlice, &t.CornerDistance, &t.CornerComb, &t.EdgeComb, &t.CornerEdgeComb}
}

func decodeBrowserCoordinates(data []byte, deadline time.Time) *coordinateTables {
	if len(data) > maxBrowserCoordinateBytes {
		return nil
	}
	return decodeFlatCoordinates(coordinatePayload(data, deadline), "CWB1", deadline)
}

func decodeFlatCoordinates(payload []byte, version string, deadline time.Time) *coordinateTables {
	if len(payload) < len(version) || string(payload[:len(version)]) != version {
		return nil
	}
	payload = payload[len(version):]
	take := func(width int) []byte {
		if len(payload) < 4 {
			return nil
		}
		count := uint64(binary.LittleEndian.Uint32(payload))
		payload = payload[4:]
		length := count * uint64(width)
		if length > uint64(len(payload)) {
			return nil
		}
		data := payload[:int(length)]
		payload = payload[int(length):]
		return data
	}
	var t coordinateTables
	for _, field := range coordinateWordFields(&t) {
		data := take(2)
		if data == nil || tableDeadlineExceeded(deadline) {
			return nil
		}
		values := make([]uint16, len(data)/2)
		for i := range values {
			v := binary.LittleEndian.Uint16(data[2*i:])
			if v >= field.limit {
				return nil
			}
			values[i] = v
		}
		*field.values = values
	}
	for _, field := range coordinateByteFields(&t) {
		data := take(1)
		if data == nil {
			return nil
		}
		*field = append([]uint8(nil), data...)
	}
	keys := take(4)
	if len(keys) != 4*len(t.NearPhase1Distances) || len(payload) != 0 || tableDeadlineExceeded(deadline) {
		return nil
	}
	for _, comb := range t.CornerComb {
		if comb >= 140 {
			return nil
		}
	}
	t.NearPhase1Keys = make([]uint32, len(keys)/4)
	for i := range t.NearPhase1Keys {
		t.NearPhase1Keys[i] = binary.LittleEndian.Uint32(keys[4*i:])
	}
	return validateCoordinateTables(&t, deadline)
}

func appendFlatCoordinates(payload []byte, t *coordinateTables) []byte {
	for _, field := range coordinateWordFields(t) {
		payload = binary.LittleEndian.AppendUint32(payload, uint32(len(*field.values)))
		for _, v := range *field.values {
			payload = binary.LittleEndian.AppendUint16(payload, v)
		}
	}
	for _, field := range coordinateByteFields(t) {
		payload = binary.LittleEndian.AppendUint32(payload, uint32(len(*field)))
		payload = append(payload, (*field)...)
	}
	payload = binary.LittleEndian.AppendUint32(payload, uint32(len(t.NearPhase1Keys)))
	for _, v := range t.NearPhase1Keys {
		payload = binary.LittleEndian.AppendUint32(payload, v)
	}
	return payload
}
