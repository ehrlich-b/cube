//go:build js && wasm

package cube

import "syscall/js"

// Use the browser's JSON parser for the same embedded database. Keeping a
// second general JSON implementation in Wasm duplicates runtime code.
func loadAlgorithmDatabase() []Algorithm {
	rows := js.Global().Get("JSON").Call("parse", string(algorithmData))
	db := make([]Algorithm, rows.Length())
	for i := range db {
		row := rows.Index(i)
		text := func(key string) string {
			v := row.Get(key)
			if v.IsUndefined() || v.IsNull() {
				return ""
			}
			return v.String()
		}
		list := func(key string) []string {
			v := row.Get(key)
			if v.IsUndefined() || v.IsNull() {
				return nil
			}
			out := make([]string, v.Length())
			for j := range out {
				out[j] = v.Index(j).String()
			}
			return out
		}
		number := func(key string) float64 {
			v := row.Get(key)
			if v.IsUndefined() || v.IsNull() {
				return 0
			}
			return v.Float()
		}
		db[i] = Algorithm{
			Name:        text("Name"),
			CaseID:      text("CaseID"),
			Category:    text("Category"),
			InverseID:   text("InverseID"),
			Moves:       text("Moves"),
			Pattern:     text("Pattern"),
			Description: text("Description"),
			Recognition: text("Recognition"),
			Inverse:     text("Inverse"),
			Mirror:      text("Mirror"),
			Categories:  list("Categories"),
			Sources:     list("Sources"),
			References:  list("References"),
			Aliases:     list("Aliases"),
			Variants:    list("Variants"),
			Related:     list("Related"),
			Dimension:   int(number("Dimension")), MoveCount: int(number("MoveCount")), Probability: number("Probability"),
		}
	}
	return db
}
