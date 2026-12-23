package recon

// pairAlgorithms fixes the standard F2L numbers 1-41 by the state each one
// solves, in the front-right slot. They were found by a search over short
// triggers and are here to define states, not to be recommended.
// TestPairNumbers checks every one against the engine's independent fixtures.
var pairAlgorithms = [41]string{
	"R U2 R'", // 1
	"F' U F",
	"F' U' F",
	"R U R'",
	"R U R' U R' F R F'", // 5
	"F' U' F U F' U2 F",
	"R U R' U R U' R' U R U' R'",
	"F' U2 F U F' U2 F",
	"R U R' U2 F' U' F",
	"R U R' U R U R'", // 10
	"R U2 R' U F' U' F",
	"R U2 R' U' R U R' U' R U R'",
	"F' U F U' F' U' F",
	"R U' R' U R U R'",
	"R U R' U2 R U' R' U R U' R'", // 15
	"R U' R' U2 F' U' F",
	"R U R' R U R' U' R U R'",
	"F' U2 F U F' U' F",
	"F' U F U R U R' U' R U R'",
	"F' U2 F F R' F' R", // 20
	"R U R' R' F R F'",
	"R U R' F' U' F",
	"R U R' U2 R U R' U' R U R'",
	"R' F R F' U' F' U' F",
	"F' U F R' F R F'", // 25
	"R U R' U' F' U' F",
	"R U' R' U R U' R'",
	"R U R' U F' U2 F",
	"F' U2 F U2 F' U' F",
	"R U R' U' R U R'", // 30
	"F' U F R U2 R'",
	"R U R' U' R U R' U' R U R'",
	"R U R' U' R U' R' U R U' R'",
	"R U R' U2 R U R'",
	"R U R' F R' F' R", // 35
	"F' U F U R U R'",
	"R U R' U2 R U2 R' U F' U' F",
	"R U R' U' R U R' R U R' U' R U R'",
	"R U' R' U R U' R' R U' R' U R U' R'",
	"R U R' U2 R' F R F' U' F' U' F", // 40
	"R U R' U2 F R' F' R U' F' U' F",
}
