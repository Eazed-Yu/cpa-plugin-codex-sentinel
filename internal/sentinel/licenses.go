package sentinel

import (
	"embed"
	"strings"

	"cpa-plugin-codex-sentinel/internal/fingerprint"
)

//go:embed licenses/*.txt
var licenses embed.FS

func notices() string {
	var b strings.Builder
	entries, _ := licenses.ReadDir("licenses")
	for _, item := range entries {
		data, _ := licenses.ReadFile("licenses/" + item.Name())
		b.WriteString(item.Name() + "\n")
		b.Write(data)
		b.WriteString("\n\n")
	}
	b.WriteString("Dubias / lmfpd\n" + fingerprint.License + "\n\ngithub.com/klauspost/compress\n" + fingerprint.CompressLicense)
	return b.String()
}
