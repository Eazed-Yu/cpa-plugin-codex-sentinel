// Optional asset regeneration only. The plugin and normal builds do not run FFmpeg.
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"

const words = "zero one two three four five six seven eight nine".split(" ")
const rate = 16000
const bytesPerDigit = rate * 2 // one second of mono signed 16-bit PCM, padded with silence
const digits = Buffer.alloc(words.length * bytesPerDigit)

for (const [i, word] of words.entries()) {
  const clip = execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", `flite=text=${word}:voice=slt`,
    "-af", "loudnorm=I=-18:TP=-2", "-ar", String(rate), "-ac", "1", "-f", "s16le", "-",
  ])
  if (!clip.length || clip.length > bytesPerDigit) {
    throw new Error(`Unexpected clip size for ${word}: ${clip.length}`)
  }
  clip.copy(digits, i * bytesPerDigit)
}

writeFileSync(new URL("../internal/sentinel/digits.pcm", import.meta.url), digits)
