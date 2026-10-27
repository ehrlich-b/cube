package cube

import (
	"reflect"
	"testing"
)

func TestSearchCubeShapeRaggedInputs(t *testing.T) {
	if searchCubeShape(nil) || searchCubeShape(&Cube{Size: 0}) || searchCubeShape(&Cube{Size: -1}) {
		t.Fatal("invalid root shape accepted")
	}
	for _, size := range []int{2, 3, 7} {
		if !searchCubeShape(NewCube(size)) {
			t.Fatalf("valid size %d rejected", size)
		}
	}
	for f := 0; f < 6; f++ {
		for _, n := range []int{0, 2, 4} {
			c := NewCube(3)
			c.Faces[f] = make([][]Color, n)
			for r := range c.Faces[f] {
				c.Faces[f][r] = make([]Color, 3)
			}
			before := append([][]Color(nil), c.Faces[f]...)
			if searchCubeShape(c) {
				t.Fatalf("face %d with %d rows accepted", f, n)
			}
			if n > 0 && !reflect.DeepEqual(c.Faces[f], before) {
				t.Fatal("shape validation mutated face")
			}
		}
		for r := 0; r < 3; r++ {
			for _, n := range []int{0, 2, 4} {
				c := NewCube(3)
				c.Faces[f][r] = make([]Color, n)
				before := make([]Color, n)
				copy(before, c.Faces[f][r])
				if searchCubeShape(c) {
					t.Fatalf("face %d row %d with %d cells accepted", f, r, n)
				}
				if !reflect.DeepEqual(c.Faces[f][r], before) {
					t.Fatal("shape validation mutated row")
				}
			}
		}
	}
}
