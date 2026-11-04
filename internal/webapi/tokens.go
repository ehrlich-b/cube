package webapi

import (
	"strconv"
	"strings"
)

func ValidMoveToken(token string) bool {
	if len(token) == 0 {
		return false
	}
	if last := token[len(token)-1]; last == '\'' || last == '2' {
		token = token[:len(token)-1]
	}
	if len(token) == 1 && strings.ContainsRune("MESxyz", rune(token[0])) {
		return true
	}
	if strings.HasSuffix(token, "w") {
		token = token[:len(token)-1]
	}
	i := 0
	for i < len(token) && token[i] >= '0' && token[i] <= '9' {
		i++
	}
	if i > 0 {
		depth, err := strconv.Atoi(token[:i])
		if token[0] == '0' || err != nil || depth < 1 || depth > 20 {
			return false
		}
		token = token[i:]
	}
	return len(token) == 1 && strings.ContainsRune("URFDLB", rune(token[0]))
}

func FaceStickerCount(face string) (int, bool) {
	count := 0
	for i := 0; i < len(face); {
		if !strings.ContainsRune("WYROGB?", rune(face[i])) {
			return 0, false
		}
		i++
		n := 1
		if i < len(face) && face[i] >= '0' && face[i] <= '9' {
			if face[i] == '0' {
				return 0, false
			}
			start := i
			for i < len(face) && face[i] >= '0' && face[i] <= '9' {
				// Bound before arithmetic or allocation, including hostile numeric runs.
				if i-start >= 3 {
					return 0, false
				}
				i++
			}
			n, _ = strconv.Atoi(face[start:i])
			if n > 400 {
				return 0, false
			}
		}
		count += n
	}
	return count, len(face) > 0
}
