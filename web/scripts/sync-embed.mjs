import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const webDir = resolve(__dirname, "..")
const repoDir = resolve(webDir, "..")

const distHtml = resolve(webDir, "dist", "index.html")
const embedHtml = resolve(repoDir, "internal", "sentinel", "index.html")
const licenseOut = resolve(repoDir, "internal", "sentinel", "licenses", "Frontend.txt")

if (!existsSync(distHtml)) {
  console.error(`Missing built bundle: ${distHtml}`)
  process.exit(1)
}

mkdirSync(dirname(embedHtml), { recursive: true })
copyFileSync(distHtml, embedHtml)

const RUNTIME_PACKAGES = [
  "react",
  "react-dom",
  "radix-ui",
  "lucide-react",
  "sonner",
  "class-variance-authority",
  "cn",
  "tailwindcss",
  "tw-animate-css",
]

const LICENSE_FILENAMES = ["LICENSE", "LICENSE.md", "LICENSE.txt", "license", "license.md"]

const sections = [
  "Frontend runtime dependencies bundled into internal/sentinel/index.html",
  "========================================================================",
]

for (const pkgName of RUNTIME_PACKAGES) {
  const pkgDir = resolve(webDir, "node_modules", ...pkgName.split("/"))
  const pkgJsonPath = resolve(pkgDir, "package.json")
  if (!existsSync(pkgJsonPath)) continue
  const meta = JSON.parse(readFileSync(pkgJsonPath, "utf8"))
  let licenseText = ""
  for (const candidate of LICENSE_FILENAMES) {
    const filePath = resolve(pkgDir, candidate)
    if (existsSync(filePath)) {
      licenseText = readFileSync(filePath, "utf8").trim()
      break
    }
  }
  const header = `${meta.name || pkgName}@${meta.version || ""} (${meta.license || "see notice"})`
  sections.push("", header, "-".repeat(header.length))
  if (licenseText) {
    sections.push(licenseText)
  } else {
    sections.push(`License: ${meta.license || "MIT"}`)
  }
}

mkdirSync(dirname(licenseOut), { recursive: true })
writeFileSync(licenseOut, sections.join("\n") + "\n", "utf8")

const bytes = readFileSync(embedHtml).byteLength
console.log(
  `Synced ${embedHtml} (${(bytes / 1024).toFixed(1)} KiB) and updated Frontend.txt notices.`
)
