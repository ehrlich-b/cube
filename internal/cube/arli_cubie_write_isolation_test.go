package cube

import "testing"

func TestSetCubieColorSingleStickerIsolation(t *testing.T) {
	colors := []Color{Blue, Green, Orange, Red, Yellow, White}
	for _, size := range []int{2, 3, 4, 7} {
		for address := 1; address <= 6*size*size; address++ {
			c := NewCube(size)
			index := address - 1
			face, row, col := index/(size*size), (index%(size*size))/size, index%size
			c.SetCubieColor(CubieAddress(address), Grey)
			if c.Size != size {
				t.Fatal("write changed cube dimension")
			}
			for f := 0; f < 6; f++ {
				for r := 0; r < size; r++ {
					for k := 0; k < size; k++ {
						want := colors[f]
						if f == face && r == row && k == col {
							want = Grey
						}
						if c.Faces[f][r][k] != want {
							t.Fatalf("size %d address %d changed wrong cell %d,%d,%d", size, address, f, r, k)
						}
					}
				}
			}
		}
	}
}
