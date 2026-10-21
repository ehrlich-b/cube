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
	digits := 0
	for digits < len(token) && token[digits] >= '0' && token[digits] <= '9' {
		digits++
	}
	if digits > 0 {
		n, err := strconv.Atoi(token[:digits])
		if err != nil || token[0] == '0' || n < 1 || n > 20 {
			return false
		}
		token = token[digits:]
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
		if i < len(face) && face[i] >= '1' && face[i] <= '9' {
			n = int(face[i] - '0')
			i++
			for digits := 1; digits < 3 && i < len(face) && face[i] >= '0' && face[i] <= '9'; digits++ {
				n = n*10 + int(face[i]-'0')
				i++
			}
		}
		count += n
	}
	return count, len(face) > 0
}
