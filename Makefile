# Build and package cpa-codex-sentinel as a CLIProxyAPI plugin store release.
#
# Store rules (CLIProxyAPI-Plugins-Store): a release carries
# <id>_<version>_<goos>_<goarch>.zip with the shared library at the zip root
# plus a sha256sum-format checksums.txt.
#
# CPA's Docker image runs debian:bookworm (glibc 2.36) and older hosts are
# common, so Linux artifacts are linked against a glibc 2.17 sysroot with the
# pinned Zig toolchain (`make tools`). Building with the host compiler instead
# leaks newer glibc symbols; scripts/package-release.py rejects such a library.

PLUGIN_ID ?= cpa-codex-sentinel
VERSION ?= 0.3.2
GOOS ?= linux
GOARCH ?= amd64
PLUGIN_PKG ?= ./cmd/plugin
BUILD_DIR ?= dist
GLIBC_BASELINE ?= 2.17

# Lowest CPU baseline so a runner-built library does not SIGILL on older CPUs.
GOAMD64 ?= v1
GOARM64 ?= v8.0
# Drop the debug sections Zig's glibc objects carry; this halves the artifact.
CGO_LDFLAGS ?= -Wl,--strip-debug
GO_TAGS ?=
# The release tag is reported by the plugin; override VERSION_SYMBOL when the
# version variable lives outside the plugin main package.
VERSION_SYMBOL ?= main.pluginVersion
GO_LDFLAGS ?= -s -w -X $(VERSION_SYMBOL)=$(VERSION)
ifneq ($(GITHUB_REPOSITORY),)
GO_LDFLAGS += -X main.pluginRepository=https://github.com/$(GITHUB_REPOSITORY) -X main.pluginAuthor=$(firstword $(subst /, ,$(GITHUB_REPOSITORY)))
endif

ZIG ?= $(shell command -v zig 2>/dev/null)
CC_amd64 ?= $(if $(ZIG),$(ZIG) cc -target x86_64-linux-gnu.$(GLIBC_BASELINE))
CC_arm64 ?= $(if $(ZIG),$(ZIG) cc -target aarch64-linux-gnu.$(GLIBC_BASELINE))
# Not named CC: make predefines CC=cc, so ?= would never apply.
PLUGIN_CC ?= $(CC_$(GOARCH))

# Native build for the current GOOS/GOARCH (default: linux/amd64 -> dist/<id>.so).
LIBRARY ?= $(BUILD_DIR)/$(PLUGIN_ID).so
# Cross builds stage per platform so they never overwrite the native library.
STAGE_DIR := $(BUILD_DIR)/stage/$(GOOS)_$(GOARCH)
STAGED_LIBRARY := $(STAGE_DIR)/$(PLUGIN_ID).so
CHECKSUMS_PATH ?= $(BUILD_DIR)/checksums.txt

.PHONY: web web-install build package dist checksums test race vet tools clean

# Install frontend dependencies cleanly from lockfile.
web-install:
	pnpm --dir web install --frozen-lockfile

# Build the React/Tailwind/shadcn management console into internal/sentinel/index.html.
web:
	pnpm --dir web build

# Build the plugin for GOOS/GOARCH at $(LIBRARY).
build:
	@if [ "$(GOOS)" != "linux" ]; then \
		echo "unsupported GOOS $(GOOS): release assets are linux/amd64 and linux/arm64" >&2; exit 1; \
	fi
	@case "$(GOARCH)" in amd64|arm64) ;; *) \
		echo "unsupported GOARCH $(GOARCH): release assets are linux/amd64 and linux/arm64" >&2; exit 1; \
	esac
	@if [ -z "$(strip $(PLUGIN_CC))" ]; then \
		echo "no C compiler for $(GOARCH): run 'make tools' to install the pinned Zig toolchain, or set CC_$(GOARCH)" >&2; exit 1; \
	fi
	@command -v $(firstword $(PLUGIN_CC)) >/dev/null 2>&1 || { \
		echo "$(firstword $(PLUGIN_CC)) not found: run 'make tools' to install the pinned Zig toolchain" >&2; exit 1; \
	}
	@mkdir -p $(dir $(LIBRARY))
	CGO_ENABLED=1 GOOS=$(GOOS) GOARCH=$(GOARCH) GOAMD64=$(GOAMD64) GOARM64=$(GOARM64) \
		CGO_LDFLAGS="$(CGO_LDFLAGS)" CC="$(PLUGIN_CC)" \
		go build -trimpath $(if $(GO_TAGS),-tags "$(GO_TAGS)") -buildmode=c-shared \
		-ldflags "$(GO_LDFLAGS)" -o $(LIBRARY) $(PLUGIN_PKG)
	@rm -f $(basename $(LIBRARY)).h

# Build one platform and write <id>_<version>_<goos>_<goarch>.zip plus its .sha256.
package:
	@$(MAKE) --no-print-directory build GOOS=$(GOOS) GOARCH=$(GOARCH) LIBRARY=$(STAGED_LIBRARY)
	python3 scripts/package-release.py \
		--library $(STAGED_LIBRARY) \
		--plugin-id $(PLUGIN_ID) \
		--version $(VERSION) \
		--goos $(GOOS) \
		--goarch $(GOARCH) \
		--glibc-max $(GLIBC_BASELINE) \
		--outdir $(BUILD_DIR)

# Every release asset for both supported Linux architectures plus checksums.txt.
dist: web
	@$(MAKE) --no-print-directory package GOOS=linux GOARCH=amd64
	@$(MAKE) --no-print-directory package GOOS=linux GOARCH=arm64
	@$(MAKE) --no-print-directory checksums
	@cp $(BUILD_DIR)/stage/linux_amd64/$(PLUGIN_ID).so $(BUILD_DIR)/$(PLUGIN_ID).so

# Aggregate the per-asset checksums into the store's checksums.txt.
checksums:
	@ls $(BUILD_DIR)/*.zip.sha256 >/dev/null 2>&1 || { \
		echo "error: no packaged archives in $(BUILD_DIR); run 'make dist' first" >&2; exit 1; \
	}
	@sort -k 2 $(BUILD_DIR)/*.zip.sha256 > $(CHECKSUMS_PATH)
	@cat $(CHECKSUMS_PATH)

test:
	go test ./...

race:
	go test -race ./...

vet:
	go vet ./...

tools:
	bash scripts/install-tools.sh

clean:
	rm -rf $(BUILD_DIR)
