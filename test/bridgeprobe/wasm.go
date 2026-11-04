//go:build js && wasm

package main

import "syscall/js"

func main() {
	callback := js.FuncOf(func(_ js.Value, args []js.Value) any { return string(execute([]byte(args[0].String()))) })
	js.Global().Set("bridgeProbe", callback)
	select {}
}
