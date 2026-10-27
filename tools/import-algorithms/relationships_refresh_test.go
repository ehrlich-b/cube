package main

import (
	"reflect"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// stickerEffect builds a labelled cube independently of the importer's signature.
func stickerEffect(t *testing.T, dimension int, notation string) cube.Cube {
	t.Helper()
	c := cube.NewCube(dimension)
	label := 0
	for f := range c.Faces {
		for r := range c.Faces[f] {
			for col := range c.Faces[f][r] {
				c.Faces[f][r][col] = cube.Color(label)
				label++
			}
		}
	}
	moves, err := cube.ParseMoves(notation)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.ApplyMoves(moves); err != nil {
		t.Fatal(err)
	}
	return *c
}

func assertLinks(t *testing.T, db []cube.Algorithm, want [][2]string, inverses, mirrors int) {
	t.Helper()
	i, m := relationships(db)
	if i != inverses || m != mirrors {
		t.Errorf("counts = (%d, %d), want (%d, %d)", i, m, inverses, mirrors)
	}
	for n, a := range db {
		if got := [2]string{a.InverseID, a.Mirror}; got != want[n] {
			t.Errorf("%s links = %q, want %q", a.CaseID, got, want[n])
		}
	}
}

func TestRelationshipsRefresh(t *testing.T) {
	// Explicit transformations establish the fixture's full labelled permutations.
	for _, pair := range [][2]string{{"R'", "R R R"}, {"L'", "L L L"}, {"R2", "R R"}} {
		if !reflect.DeepEqual(stickerEffect(t, 3, pair[0]).Faces, stickerEffect(t, 3, pair[1]).Faces) {
			t.Fatalf("fixture permutations differ: %v", pair)
		}
	}
	if reflect.DeepEqual(stickerEffect(t, 3, "R").Faces, stickerEffect(t, 3, "R'").Faces) {
		t.Fatal("fixture does not distinguish inverse permutations")
	}
	db := []cube.Algorithm{
		{CaseID: "right", Dimension: 3, Moves: "R"},
		{CaseID: "inverse", Dimension: 3, Moves: "R'"},
		{CaseID: "mirror", Dimension: 3, Moves: "L'"},
		{CaseID: "half", Dimension: 3, Moves: "R2"},
	}
	assertLinks(t, db, [][2]string{{"inverse", "mirror"}, {"right", ""}, {"", "right"}, {"half", ""}}, 2, 1)
	// Keep the same records, including their previously populated derived fields.
	db = []cube.Algorithm{db[0], db[3]}
	want := [][2]string{{"", ""}, {"half", ""}}
	assertLinks(t, db, want, 1, 0)
	snapshot := append([]cube.Algorithm(nil), db...)
	assertLinks(t, db, want, 1, 0)
	if !reflect.DeepEqual(db, snapshot) {
		t.Fatal("repeated recomputation changed records")
	}
}

func TestRelationshipsFirstMatchAndDimensions(t *testing.T) {
	db := []cube.Algorithm{
		{CaseID: "r3", Dimension: 3, Moves: "R", InverseID: "missing", Mirror: "missing"},
		{CaseID: "first3", Dimension: 3, Moves: "R'"},
		{CaseID: "second3", Dimension: 3, Moves: "R'"},
		{CaseID: "r4", Dimension: 4, Moves: "R", InverseID: "first3"},
		{CaseID: "mirror4", Dimension: 4, Moves: "L'"},
		{CaseID: "half4", Dimension: 4, Moves: "R2"},
		{CaseID: "selfmirror4", Dimension: 4, Moves: "U2"},
	}
	assertLinks(t, db, [][2]string{{"first3", ""}, {"r3", ""}, {"r3", ""}, {"", "mirror4"}, {"", "r4"}, {"half4", ""}, {"selfmirror4", "selfmirror4"}}, 4, 2)
}
