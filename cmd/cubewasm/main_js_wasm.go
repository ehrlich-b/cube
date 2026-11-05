//go:build js && wasm

// Command cubewasm exposes the same cube engine used by the CLI as a JSON API.
package main

import (
	"context"
	"fmt"
	"runtime"
	"strconv"
	"strings"
	"syscall/js"
	"time"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
	"github.com/ehrlich-b/cube/internal/hypercube"
	"github.com/ehrlich-b/cube/internal/webapi"
)

type request struct {
	KeepSearching bool `json:"keepSearching"`
	onIncumbent   func(any)
	Op            string `json:"op"`
	Dimension     int    `json:"dimension"`
	CFEN          string `json:"cfen"`
	Moves         string `json:"moves"`
	Method        string `json:"method"`
	Target        string `json:"target"`
	MaxDepth      int    `json:"maxDepth"`
	Size          int    `json:"size"`
	Profile       bool   `json:"profile"`
	Revision      string `json:"revision"`
	Unverified    bool   `json:"unverified"`
}

type snapshot struct {
	Size   int                 `json:"size"`
	CFEN   string              `json:"cfen"`
	Solved bool                `json:"solved"`
	Faces  map[string][]string `json:"faces"`
}

func copyCube(c *cube.Cube) *cube.Cube {
	result := cube.NewCube(c.Size)
	for f := range c.Faces {
		for r := range c.Faces[f] {
			copy(result.Faces[f][r], c.Faces[f][r])
		}
	}
	return result
}

func parseMoves(text string) ([]cube.Move, error) {
	return webapi.ParseMoves(text)
}

// Bound numeric runs before using the general NxN parser, just like cube learn.
func parseCFEN(text string, pattern bool) (*cfen.CFENState, error) {
	if len(text) > 4808 || !strings.HasPrefix(text, "YB|") {
		return nil, fmt.Errorf("use 2x2 through 20x20 CFEN in YB storage order: U/R/F/D/L/B")
	}
	faces := strings.Split(strings.TrimPrefix(text, "YB|"), "/")
	if len(faces) != 6 {
		return nil, fmt.Errorf("CFEN needs six faces in U/R/F/D/L/B order")
	}
	for _, face := range faces {
		count, valid := webapi.FaceStickerCount(face)
		if !valid || (!pattern && strings.Contains(face, "?")) {
			return nil, fmt.Errorf("use colors W Y R O G B and runs 1–400; ? is only allowed in search targets")
		}
		if count > 400 {
			return nil, fmt.Errorf("CFEN runs must total at most 400 stickers per face")
		}
	}
	state, err := cfen.ParseCFEN(text)
	if err != nil {
		return nil, err
	}
	if state.Dimension < 2 || state.Dimension > 20 {
		return nil, fmt.Errorf("the website supports 2x2 through 20x20 cubes")
	}
	return state, nil
}

func view(c *cube.Cube) snapshot {
	text, _ := cfen.GenerateCFEN(c)
	faces := make(map[string][]string, 6)
	for f := cube.Front; f <= cube.Down; f++ {
		stickers := make([]string, 0, c.Size*c.Size)
		for _, row := range c.Faces[f] {
			for _, color := range row {
				stickers = append(stickers, color.String())
			}
		}
		faces[f.String()] = stickers
	}
	return snapshot{c.Size, text, c.IsSolved(), faces}
}

func tokens(moves []cube.Move) []string {
	result := make([]string, len(moves))
	for i, move := range moves {
		result[i] = move.String()
	}
	return result
}

func dispatch(req request) (any, error) {
	if req.Dimension != 0 && req.Dimension != 3 && req.Dimension != 4 && req.Dimension != 5 && req.Dimension != 6 && req.Dimension != 7 {
		return nil, fmt.Errorf("dimension must be 3 through 7")
	}
	if req.Dimension >= 4 || strings.HasPrefix(req.CFEN, "H4|") || strings.HasPrefix(req.CFEN, "H5|") || strings.HasPrefix(req.CFEN, "H6|") || strings.HasPrefix(req.CFEN, "H7|") {
		switch req.Op {
		case "state", "twist":
			state, err := hypercube.DispatchND(req.Dimension, req.Size, req.CFEN, req.Moves)
			return map[string]any{"state": state, "moves": strings.Fields(req.Moves)}, err
		case "solve", "sequence":
			if req.Dimension >= 5 || strings.HasPrefix(req.CFEN, "H5|") || strings.HasPrefix(req.CFEN, "H6|") || strings.HasPrefix(req.CFEN, "H7|") {
				return nil, fmt.Errorf("hypercubes support explicit twists; no solver is available")
			}
			var p *hypercube.Puzzle
			var err error
			if req.CFEN != "" {
				p, err = hypercube.Parse(req.CFEN)
			} else {
				p, err = hypercube.New(req.Size)
			}
			if err != nil {
				return nil, err
			}
			if req.Size != 0 && req.Size != p.Size {
				return nil, fmt.Errorf("4D size mismatch")
			}
			if req.Op == "sequence" {
				tokens := strings.Fields(req.Moves)
				if len(tokens) > 4096 {
					return nil, fmt.Errorf("at most 4096 twists")
				}
				frames := make([]any, 0, len(tokens))
				for _, token := range tokens {
					if err = p.ApplyText(token); err != nil {
						return nil, err
					}
					frames = append(frames, p.Snapshot())
				}
				return map[string]any{"state": p.Snapshot(), "moves": tokens, "frames": frames}, nil
			}
			if err = p.ApplyText(req.Moves); err != nil {
				return nil, err
			}
			p.Unverified = req.Unverified
			result, err := hypercube.Solve(context.Background(), p)
			if err != nil {
				return nil, err
			}
			stages := make([]any, 0, len(result.Stages))
			for _, s := range result.Stages {
				stages = append(stages, map[string]any{"name": s.Name, "moves": s.Moves, "turns": s.Turns, "cases": s.Cases, "after": s.After})
			}
			return map[string]any{"state": result.State, "moves": result.Moves, "stages": stages, "method": result.Method, "solveMs": result.SolveMS}, nil
		default:
			return nil, fmt.Errorf("unsupported 4D operation")
		}
	}
	if req.Op == "permutation" {
		return webapi.PermutationReceipt(req.Moves), nil
	}
	size := req.Size
	if size == 0 {
		size = 3
	}
	if size < 2 || size > 20 {
		return nil, fmt.Errorf("cube size must be between 2 and 20")
	}
	c := cube.NewCube(size)
	if req.CFEN != "" {
		state, err := parseCFEN(req.CFEN, false)
		if err != nil {
			return nil, err
		}
		c, err = state.ToCube()
		if err != nil {
			return nil, err
		}
		if req.Size != 0 && req.Size != c.Size {
			return nil, fmt.Errorf("CFEN size does not match requested size")
		}
		if c.Size == 3 {
			if err := cube.Validate3x3(c); err != nil {
				return nil, err
			}
		} else {
			counts := make(map[cube.Color]int)
			for _, face := range c.Faces {
				for _, row := range face {
					for _, color := range row {
						counts[color]++
					}
				}
			}
			for color := cube.White; color <= cube.Green; color++ {
				if counts[color] != c.Size*c.Size {
					return nil, fmt.Errorf("color %s has %d stickers; expected %d", color, counts[color], c.Size*c.Size)
				}
			}
		}
	}
	moves, err := parseMoves(req.Moves)
	if err != nil {
		return nil, err
	}
	// Validate the complete batch before producing any frames.
	if err := cube.ValidateMoves(moves, c.Size); err != nil {
		return nil, err
	}
	if req.Op == "sequence" {
		// Worker playback preparation crosses the WASM/JSON boundary once per
		// batch, rather than once per move on the UI thread.
		if len(moves) > 32 {
			return nil, fmt.Errorf("sequence batches allow at most 32 moves")
		}
		frames := make([]snapshot, 0, len(moves))
		for _, move := range moves {
			if err := c.ApplyMoves([]cube.Move{move}); err != nil {
				return nil, err
			}
			frames = append(frames, view(c))
		}
		return map[string]any{"frames": frames}, nil
	}
	if err := c.ApplyMoves(moves); err != nil {
		return nil, err
	}
	switch req.Op {
	case "state", "twist":
		return map[string]any{"state": view(c), "moves": tokens(moves)}, nil
	case "solve":
		if c.Size > 7 {
			return nil, fmt.Errorf("solving supports 2x2 through 7x7 cubes")
		}
		method := req.Method
		if c.Size != 3 {
			if method != "" && method != "auto" && method != "reduction" {
				return nil, fmt.Errorf("%s is 3x3-only; use reduction for this size", method)
			}
			method = "reduction"
		} else if method == "" || method == "auto" {
			method = "kociemba"
		}
		var solver cube.Solver
		if method == "reduction" && c.Size != 3 {
			solver = &cube.ReductionSolver{}
		} else if method == "beginner" {
			solver = &cube.BeginnerSolver{PreserveCheckpoints: true}
		} else {
			solver, err = cube.GetSolver(method)
			if err != nil {
				return nil, err
			}
		}
		if !c.IsSolved() {
			if (c.Size != 3 || method == "kociemba") && !cube.BrowserSolverAssetLoaded("coordinates") {
				return nil, fmt.Errorf("load the coordinate solver asset before solving")
			}
			if c.Size > 3 && !cube.BrowserSolverAssetLoaded(fmt.Sprintf("nxn-%d", c.Size)) {
				return nil, fmt.Errorf("load the %dx%d solver asset before solving", c.Size, c.Size)
			}
		}
		var result *cube.SolverResult
		if req.KeepSearching {
			if c.Size != 3 || method != "kociemba" {
				return nil, fmt.Errorf("Keep searching is available for 3x3 Kociemba")
			}
			result, err = cube.SolveKociembaProgressive(c, 5*time.Second, func(moves []cube.Move, elapsed time.Duration) {
				if req.onIncumbent != nil {
					check := cube.NewCube(3)
					// Reconstruct the same input, including any requested moves.
					if req.CFEN != "" {
						parsed, _ := parseCFEN(req.CFEN, false)
						check, _ = parsed.ToCube()
					}
					inputMoves, _ := parseMoves(req.Moves)
					check.ApplyMoves(inputMoves)
					check.ApplyMoves(moves)
					req.onIncumbent(map[string]any{"state": view(check), "moves": tokens(moves), "method": method,
						"stages": []any{}, "solveMs": float64(elapsed.Microseconds()) / 1000, "proof": "not proven shortest"})
				}
			})
		} else {
			result, err = solver.Solve(c)
		}
		if err != nil {
			return nil, err
		}
		stageStart := copyCube(c)
		if err := c.ApplyMoves(result.Solution); err != nil {
			return nil, err
		}
		if !c.IsSolved() {
			return nil, fmt.Errorf("%s returned a solution that does not solve all six faces", method)
		}
		stages := make([]any, 0, len(result.Stages))
		offset := 0
		for _, stage := range result.Stages {
			actions := make([]any, 0, len(stage.Actions))
			cursor := copyCube(stageStart)
			for _, action := range stage.Actions {
				actions = append(actions, map[string]any{"name": action.Name, "moves": tokens(action.Moves), "before": view(cursor)})
				if err := cursor.ApplyMoves(action.Moves); err != nil {
					return nil, err
				}
			}
			if err := stageStart.ApplyMoves(stage.Moves); err != nil {
				return nil, err
			}
			stages = append(stages, map[string]any{"explanation": stage.Explanation, "actions": actions, "name": stage.Name, "cases": stage.Cases, "moves": tokens(stage.Moves), "turns": cube.TurnCount(stage.Moves), "after": view(stage.After), "start": offset, "end": offset + len(stage.Moves), "receipt": stage.Reduction})
			offset += len(stage.Moves)
		}
		return map[string]any{"state": view(c), "moves": tokens(result.Solution), "method": method, "stages": stages, "solveMs": float64(result.Duration.Microseconds()) / 1000}, nil
	case "learn":
		if c.Size != 3 {
			result, err := dispatch(request{Op: "solve", CFEN: view(c).CFEN, Method: "reduction"})
			if err != nil {
				return nil, err
			}
			data := result.(map[string]any)
			steps := make([]any, 0)
			for _, value := range data["stages"].([]any) {
				stage := value.(map[string]any)
				steps = append(steps, map[string]any{"title": stage["name"], "moves": stage["moves"], "after": stage["after"], "check": strings.Join(stage["cases"].([]string), " · "), "actions": []any{map[string]any{"instruction": strings.Join(stage["cases"].([]string), " · "), "moves": stage["moves"]}}})
			}
			data["steps"] = steps
			return data, nil
		}
		lesson, err := cube.PlanBeginner(c)
		if err != nil {
			return nil, err
		}
		steps := make([]any, 0, len(lesson.Steps))
		for _, step := range lesson.Steps {
			actions := make([]any, 0, len(step.Actions))
			for _, action := range step.Actions {
				actions = append(actions, map[string]any{"instruction": action.Instruction, "moves": tokens(action.Moves)})
			}
			steps = append(steps, map[string]any{"title": step.Title, "check": step.Check, "actions": actions, "moves": tokens(step.Moves()), "after": view(step.After)})
		}
		return map[string]any{"steps": steps, "moves": tokens(lesson.Moves()), "state": view(lesson.Final)}, nil
	case "find":
		if c.Size != 3 {
			return nil, fmt.Errorf("search is 3x3-only")
		}
		if req.MaxDepth < 0 || req.MaxDepth > 10 {
			return nil, fmt.Errorf("search depth must be between 0 and 10")
		}
		target, err := parseCFEN(req.Target, true)
		if err != nil {
			return nil, err
		}
		if target.Dimension != 3 {
			return nil, fmt.Errorf("search targets must be 3x3")
		}
		goal, err := target.ToCube()
		if err != nil {
			return nil, err
		}
		if req.MaxDepth > 0 && !cube.BrowserSolverAssetLoaded("coordinates") {
			return nil, fmt.Errorf("load the coordinate solver asset before searching")
		}
		moves, found := cube.FindPattern(c, goal, nil, req.MaxDepth)
		c.ApplyMoves(moves)
		return map[string]any{"found": found, "moves": tokens(moves), "state": view(c)}, nil
	default:
		return nil, fmt.Errorf("unknown operation %q", req.Op)
	}
}

// browserRequest validates syntax with the browser parser, then visits each raw
// member in order so duplicates and the original integer spelling survive.
func browserRequest(text string) (request, error) {
	var req request
	value := js.Global().Get("JSON").Call("parse", text)
	if value.IsNull() {
		return req, nil
	}
	if value.Type() != js.TypeObject || js.Global().Get("Array").Call("isArray", value).Bool() {
		return req, fmt.Errorf("pass a JSON request object")
	}
	text = strings.TrimSpace(text)
	// JSON.parse has already validated the grammar. Split only at delimiters
	// outside strings and nested containers; keys and values remain valid JSON.
	i := 1
	skip := func() {
		for i < len(text) && (text[i] == ' ' || text[i] == '\n' || text[i] == '\r' || text[i] == '\t') {
			i++
		}
	}
	stringEnd := func() {
		i++
		for i < len(text) {
			if text[i] == '\\' {
				i += 2
				continue
			}
			if text[i] == '"' {
				i++
				return
			}
			i++
		}
	}
	for {
		skip()
		if text[i] == '}' {
			break
		}
		start := i
		stringEnd()
		key := js.Global().Get("JSON").Call("parse", text[start:i]).String()
		skip()
		i++
		skip()
		start = i
		depth := 0
		for i < len(text) {
			c := text[i]
			if c == '"' {
				stringEnd()
				continue
			}
			if c == '{' || c == '[' {
				depth++
			}
			if c == '}' || c == ']' {
				if depth == 0 {
					break
				}
				depth--
			}
			if c == ',' && depth == 0 {
				break
			}
			i++
		}
		raw := strings.TrimSpace(text[start:i])
		v := js.Global().Get("JSON").Call("parse", raw)
		if !v.IsNull() {
			var target *string
			switch {
			case strings.EqualFold(key, "op"):
				target = &req.Op
			case strings.EqualFold(key, "cfen"):
				target = &req.CFEN
			case strings.EqualFold(key, "moves"):
				target = &req.Moves
			case strings.EqualFold(key, "method"):
				target = &req.Method
			case strings.EqualFold(key, "revision"):
				target = &req.Revision
			case strings.EqualFold(key, "target"):
				target = &req.Target
			case strings.EqualFold(key, "size"), strings.EqualFold(key, "maxdepth"), strings.EqualFold(key, "dimension"):
				n, err := strconv.ParseInt(raw, 10, strconv.IntSize)
				if v.Type() != js.TypeNumber || err != nil {
					return req, fmt.Errorf("%s must be an integer", key)
				}
				if strings.EqualFold(key, "dimension") {
					req.Dimension = int(n)
				} else if strings.EqualFold(key, "size") {
					req.Size = int(n)
				} else {
					req.MaxDepth = int(n)
				}
			case strings.EqualFold(key, "unverified"):
				if v.Type() != js.TypeBoolean {
					return req, fmt.Errorf("unverified must be a boolean")
				}
				req.Unverified = v.Bool()
			case strings.EqualFold(key, "profile"), strings.EqualFold(key, "keepSearching"):
				if v.Type() != js.TypeBoolean {
					return req, fmt.Errorf("%s must be a boolean", key)
				}
				if strings.EqualFold(key, "profile") {
					req.Profile = v.Bool()
				} else {
					req.KeepSearching = v.Bool()
				}
			}
			if target != nil {
				if v.Type() != js.TypeString {
					return req, fmt.Errorf("%s must be a string", key)
				}
				*target = v.String()
			}
		}
		if text[i] == ',' {
			i++
			continue
		}
		break
	}
	return req, nil
}

// browserValue converts the API's finite set of response types to JavaScript
// values. The browser already supplies JSON serialization; linking a second
// JSON encoder into Wasm duplicates those bytes on every initial download.
func browserValue(value any) any {
	switch v := value.(type) {
	case nil, bool, string, int, float64:
		return v
	case uint64:
		return float64(v)
	case uint32:
		return float64(v)
	case map[string]any:
		if v == nil {
			return nil
		}
		out := make(map[string]any, len(v))
		for key, item := range v {
			out[key] = browserValue(item)
		}
		return out
	case map[string][]string:
		if v == nil {
			return nil
		}
		out := make(map[string]any, len(v))
		for key, item := range v {
			out[key] = browserValue(item)
		}
		return out
	case []any:
		if v == nil {
			return nil
		}
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = browserValue(item)
		}
		return out
	case []string:
		if v == nil {
			return nil
		}
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = item
		}
		return out
	case []int:
		if v == nil {
			return nil
		}
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = item
		}
		return out
	case []snapshot:
		if v == nil {
			return nil
		}
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = browserValue(item)
		}
		return out
	case hypercube.State:
		return browserValue(map[string]any{"size": v.Size, "dimension": v.Dimension, "cfen": v.CFEN, "hash": v.Hash, "solved": v.Solved, "slots": v.Slots, "ids": v.IDs, "pieces": v.Pieces, "unverified": v.Unverified})
	case []hypercube.Slot:
		out := make([]any, len(v))
		for i, slot := range v {
			out[i] = browserValue(map[string]any{"position": slot.Position, "normal": slot.Normal, "cell": slot.Cell})
		}
		return out
	case hypercube.Vec:
		out := make([]any, len(v))
		for i, coordinate := range v {
			out[i] = coordinate
		}
		return out
	case snapshot:
		return browserValue(map[string]any{"size": v.Size, "cfen": v.CFEN, "solved": v.Solved, "faces": v.Faces})
	case *cube.ReductionReceipt:
		if v == nil {
			return nil
		}
		return map[string]any{"centersSolved": v.CentersSolved, "edgesPaired": v.EdgesPaired, "ollParity": v.OLLParity, "pllParity": v.PLLParity, "reducedLegal": v.ReducedLegal}
	default:
		panic(fmt.Sprintf("unsupported browser response type %T", value))
	}
}

func invoke(_ js.Value, args []js.Value) (result any) {
	encode := func(value any) string {
		return js.Global().Get("JSON").Call("stringify", browserValue(value)).String()
	}
	defer func() {
		if recovered := recover(); recovered != nil {
			result = encode(map[string]any{"ok": false, "error": fmt.Sprint(recovered)})
		}
	}()
	if (len(args) != 1 && len(args) != 2) || args[0].Type() != js.TypeString || len(args[0].String()) > 131072 {
		return encode(map[string]any{"ok": false, "error": "pass one JSON request of at most 131072 characters"})
	}
	req, err := browserRequest(args[0].String())
	if err != nil {
		return encode(map[string]any{"ok": false, "error": err.Error()})
	}
	if len(args) == 2 && args[1].Type() == js.TypeFunction {
		req.onIncumbent = func(data any) { args[1].Invoke(browserValue(data)) }
	}
	var before, after runtime.MemStats
	if req.Profile {
		runtime.ReadMemStats(&before)
	}
	data, err := dispatch(req)
	if err != nil {
		return encode(map[string]any{"ok": false, "error": err.Error(), "revision": req.Revision})
	}
	if req.Profile {
		runtime.ReadMemStats(&after)
		data.(map[string]any)["runtime"] = map[string]any{
			"heapBytes": after.HeapAlloc, "heapSystemBytes": after.HeapSys,
			"allocatedBytes": after.TotalAlloc - before.TotalAlloc, "collections": after.NumGC - before.NumGC,
		}
	}
	return encode(map[string]any{"ok": true, "data": data, "revision": req.Revision})
}

func main() {
	callback := js.FuncOf(invoke)
	js.Global().Set("cubeAPI", callback)
	install := js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) != 3 || args[0].Type() != js.TypeString || args[1].Type() != js.TypeObject || args[2].Type() != js.TypeString || !args[1].InstanceOf(js.Global().Get("Uint8Array")) {
			return "pass a solver asset name, Uint8Array and SHA-256 digest"
		}
		length := args[1].Get("byteLength").Int()
		if length == 0 || length > 10<<20 {
			return "invalid solver asset length"
		}
		data := make([]byte, length)
		js.CopyBytesToGo(data, args[1])
		if err := cube.InstallBrowserSolverAsset(args[0].String(), data, args[2].String()); err != nil {
			return err.Error()
		}
		return ""
	})
	js.Global().Set("cubeLoadSolverAsset", install)
	select {}
}
