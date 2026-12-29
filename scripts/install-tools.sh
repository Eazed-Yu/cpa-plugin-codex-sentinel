#!/usr/bin/env bash
# Install the pinned Zig toolchain used to link the Linux plugin against a
# glibc 2.17 sysroot (see GLIBC_BASELINE in the Makefile).
#
# CI runs this same script, so local and released artifacts come from the same
# compiler. The download is verified against the published sha256 and skipped
# when the pinned version is already installed.
#
# Usage: scripts/install-tools.sh
# Env:   PREFIX  install root (default: $HOME/.local)
set -euo pipefail

ZIG_VERSION="0.14.1"
ZIG_URL_BASE="https://ziglang.org/download/${ZIG_VERSION}"

host_kernel="$(uname -s)"
host_arch="$(uname -m)"
case "${host_kernel}/${host_arch}" in
  Linux/x86_64)
    zig_platform="x86_64-linux"
    zig_sha256="24aeeec8af16c381934a6cd7d95c807a8cb2cf7df9fa40d359aa884195c4716c"
    ;;
  Linux/aarch64 | Linux/arm64)
    zig_platform="aarch64-linux"
    zig_sha256="f7a654acc967864f7a050ddacfaa778c7504a0eca8d2b678839c21eea47c992b"
    ;;
  Darwin/arm64)
    zig_platform="aarch64-macos"
    zig_sha256="39f3dc5e79c22088ce878edc821dedb4ca5a1cd9f5ef915e9b3cc3053e8faefa"
    ;;
  Darwin/x86_64)
    zig_platform="x86_64-macos"
    zig_sha256="b0f8bdfb9035783db58dd6c19d7dea89892acc3814421853e5752fe4573e5f43"
    ;;
  *)
    echo "install-tools: unsupported host ${host_kernel}/${host_arch}; install Zig ${ZIG_VERSION} manually" >&2
    exit 1
    ;;
esac

prefix="${PREFIX:-${HOME}/.local}"
zig_dir="${prefix}/zig-${ZIG_VERSION}"
zig_bin="${prefix}/bin/zig"

verify_sha256() {
  local file="$1" expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s  %s\n' "${expected}" "${file}" | sha256sum -c - >/dev/null
  else
    printf '%s  %s\n' "${expected}" "${file}" | shasum -a 256 -c - >/dev/null
  fi
}

if [[ -x "${zig_dir}/zig" ]]; then
  echo "zig ${ZIG_VERSION} already installed in ${zig_dir}"
else
  archive="zig-${zig_platform}-${ZIG_VERSION}.tar.xz"
  url="${ZIG_URL_BASE}/${archive}"
  work_dir="$(mktemp -d)"
  trap 'rm -rf "${work_dir}"' EXIT
  echo "downloading ${url}"
  curl -fsSL -o "${work_dir}/${archive}" "${url}"
  verify_sha256 "${work_dir}/${archive}" "${zig_sha256}"
  mkdir -p "${prefix}"
  tar -xf "${work_dir}/${archive}" -C "${work_dir}"
  rm -rf "${zig_dir}"
  mv "${work_dir}/zig-${zig_platform}-${ZIG_VERSION}" "${zig_dir}"
fi

mkdir -p "$(dirname "${zig_bin}")"
ln -sfn "${zig_dir}/zig" "${zig_bin}"
echo "zig ${ZIG_VERSION} -> ${zig_bin}"
"${zig_bin}" version

case ":${PATH}:" in
  *":$(dirname "${zig_bin}"):"*) ;;
  *) echo "note: add $(dirname "${zig_bin}") to PATH: export PATH=\"$(dirname "${zig_bin}"):\$PATH\"" ;;
esac
