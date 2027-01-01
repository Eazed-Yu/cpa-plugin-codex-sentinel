package sentinel

import (
	"bytes"
	_ "embed"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"math/rand/v2"
	"regexp"
	"strings"
	"unicode"
)

const audioPrompt = "音频里用英语逐个读出四个数字。请按顺序只写四位阿拉伯数字，保留开头的零和重复的数字。未收到音频只回复 NO_AUDIO，不要猜。"

func audioChallenge() string {
	return fmt.Sprintf("%04d", rand.IntN(10000))
}

// Ten one-second clips in digit order, including silence between words.
// Generated offline by scripts/make-audio.mjs. No speech engine at runtime.
//
//go:embed digits.pcm
var digitPCM []byte

func wav(seq string) string {
	const rate = 16000
	const clipSize = rate * 2 // mono PCM16
	size := uint32(len(seq) * clipSize)
	var buf bytes.Buffer
	buf.Grow(44 + int(size))
	le := binary.LittleEndian
	buf.WriteString("RIFF")
	binary.Write(&buf, le, size+36)
	buf.WriteString("WAVEfmt ")
	binary.Write(&buf, le, uint32(16))
	binary.Write(&buf, le, []uint16{1, 1}) // PCM, mono
	binary.Write(&buf, le, []uint32{rate, rate * 2})
	binary.Write(&buf, le, []uint16{2, 16})
	buf.WriteString("data")
	binary.Write(&buf, le, size)
	for _, d := range seq {
		start := int(d-'0') * clipSize
		buf.Write(digitPCM[start : start+clipSize])
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

var audioLabel = regexp.MustCompile(`^(?:(?:答案|数字|我听到的数字|我听到的)(?:是|为)?|(?:the )?(?:answer|digits)(?: is| are)?)[\s:：]*`)
var audioWords = strings.NewReplacer(
	"zero", "0", "one", "1", "two", "2", "three", "3", "four", "4",
	"five", "5", "six", "6", "seven", "7", "eight", "8", "nine", "9",
	"零", "0", "〇", "0", "一", "1", "二", "2", "三", "3", "四", "4",
	"五", "5", "六", "6", "七", "7", "八", "8", "九", "9",
)

// Accept a single transcription, never fish digits out of explanations or
// save free-form upstream text. Only an explicit NO_AUDIO means unheard.
func audioOutcome(want, answer string) (string, string) {
	if len(answer) > 256 {
		return "unknown", ""
	}
	const wrap = " \t\r\n`*\"'“”[]【】.。"
	x := strings.Trim(strings.ToLower(answer), wrap)
	x = strings.Trim(audioLabel.ReplaceAllString(x, ""), wrap)
	switch x {
	case "no_audio", "no audio", "no-audio":
		return "unheard", "NO_AUDIO"
	}
	x = strings.Map(func(r rune) rune {
		switch {
		case r >= '０' && r <= '９':
			return r - '０' + '0'
		case unicode.IsSpace(r) || strings.ContainsRune(",，、-", r):
			return -1
		}
		return r
	}, audioWords.Replace(x))
	if len(x) != 4 || len(want) != 4 || strings.Trim(x, "0123456789") != "" {
		return "unknown", ""
	}
	different := 0
	for i := range len(want) {
		if x[i] != want[i] {
			different++
		}
	}
	switch different {
	case 0:
		return "correct", x
	case 1:
		// A blind four-digit guess passes in only 37 of 10,000 cases.
		return "near", x
	default:
		return "partial", x
	}
}

// Each completed slot gets one vote. Unknown replies count toward the
// quorum but not for either side. A failed attempt before a retry has no vote.
func audioVerdict(samples []Sample) (string, string) {
	var total, passed, wrong, unheard int
	for _, s := range samples {
		if s.Kind != "audio" || s.Error != "" {
			continue
		}
		total++
		switch s.Outcome {
		case "unsupported":
			return "unsupported", "audio_unsupported"
		case "correct", "near":
			passed++
		case "partial":
			wrong++
		case "unheard":
			unheard++
		}
	}
	switch {
	case passed > total/2:
		return "correct", "screened"
	case unheard > total/2:
		return "unheard", "audio_mismatch"
	case wrong+unheard > total/2:
		return "partial", "audio_mismatch"
	default:
		return "unknown", "inconclusive"
	}
}
