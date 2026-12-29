#!/usr/bin/env python3
"""Package a built plugin library as a CLIProxyAPI plugin store release asset.

Rules from the official registry (CLIProxyAPI-Plugins-Store):

* the release asset is named ``<id>_<version>_<goos>_<goarch>.zip``;
* the library sits at the zip root and is named ``<id>.so`` on Linux;
* ``checksums.txt`` lists assets in sha256sum format:
  ``<sha256>  <asset name>``.

The script also gates what CPA can load: the library must be an ELF shared
object for the requested architecture and must not need glibc symbols newer
than the baseline. CPA's Docker image runs debian:bookworm (glibc 2.36) and
older hosts are common, so a host-toolchain build must not leak through.
"""

import argparse
import hashlib
import re
import stat
import sys
import zipfile
from pathlib import Path

PLUGIN_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
VERSION_PATTERN = re.compile(r"^\d+(?:\.\d+)*$")
GLIBC_SYMBOL_PATTERN = re.compile(rb"GLIBC_(\d+)\.(\d+)(?:\.(\d+))?")

# e_machine values for the architectures the store ships Linux assets for.
ELF_MACHINE = {"amd64": 62, "arm64": 183}
ELF_CLASS_64 = 2
ELF_LITTLE_ENDIAN = 1
ELF_TYPE_SHARED = 3

LIBRARY_EXTENSION = {("linux", "amd64"): ".so", ("linux", "arm64"): ".so"}

# Fixed timestamp keeps the archive byte-identical across rebuilds.
ZIP_TIMESTAMP = (1980, 1, 1, 0, 0, 0)
LIBRARY_MODE = 0o755


def fail(message):
    print("package-release: error: %s" % message, file=sys.stderr)
    raise SystemExit(1)


def parse_version(text):
    return tuple(int(part) for part in text.split("."))


def pad_version(version):
    # Compare like with like: "2.17" and "2.17.0" must rank equally.
    return tuple(version) + (0,) * (3 - len(version))


def validate_identity(plugin_id, version, goos, goarch):
    if not PLUGIN_ID_PATTERN.match(plugin_id):
        fail("invalid plugin id %r: must start with an ASCII letter or digit and use only letters, digits, '.', '_' or '-'" % plugin_id)
    if version.startswith("v"):
        fail("invalid version %r: use the bare version without the leading 'v'" % version)
    if not VERSION_PATTERN.match(version):
        fail("invalid version %r: must be a dotted numeric version such as 0.1.0" % version)
    if (goos, goarch) not in LIBRARY_EXTENSION:
        fail("unsupported platform %s/%s: release assets are built for linux/amd64 and linux/arm64" % (goos, goarch))


def read_library(path, goarch, glibc_max):
    if not path.is_file():
        fail("library %s not found; build it first" % path)
    data = path.read_bytes()
    check_elf(data, path, goarch)
    required = glibc_requirement(data)
    if pad_version(required) > pad_version(glibc_max):
        fail(
            "library %s requires glibc %s but the baseline is %s; build it with the pinned Zig toolchain (make package) instead of the host compiler"
            % (path, format_version(required), format_version(glibc_max))
        )
    return data, required


def check_elf(data, path, goarch):
    if len(data) < 64 or data[:4] != b"\x7fELF":
        fail("library %s is not an ELF file" % path)
    if data[4] != ELF_CLASS_64:
        fail("library %s is not a 64-bit ELF file" % path)
    if data[5] != ELF_LITTLE_ENDIAN:
        fail("library %s is not a little-endian ELF file" % path)
    if int.from_bytes(data[16:18], "little") != ELF_TYPE_SHARED:
        fail("library %s is not a shared object; build it with -buildmode=c-shared" % path)
    machine = int.from_bytes(data[18:20], "little")
    expected = ELF_MACHINE[goarch]
    if machine != expected:
        fail("library %s is built for ELF machine %d but GOARCH %s needs %d" % (path, machine, goarch, expected))


def glibc_requirement(data):
    highest = ()
    for major, minor, patch in GLIBC_SYMBOL_PATTERN.findall(data):
        version = (int(major), int(minor)) + ((int(patch),) if patch else ())
        if version > highest:
            highest = version
    return highest


def format_version(version):
    return ".".join(str(part) for part in version)


def write_archive(archive_path, entry_name, data):
    archive_path.parent.mkdir(parents=True, exist_ok=True)
    info = zipfile.ZipInfo(entry_name, date_time=ZIP_TIMESTAMP)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3  # unix permissions below are honoured by CPA's installer
    info.external_attr = (stat.S_IFREG | LIBRARY_MODE) << 16
    with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        archive.writestr(info, data, compresslevel=9)
    return archive_path.read_bytes()


def verify_archive(archive_path, entry_name):
    with zipfile.ZipFile(archive_path) as archive:
        names = archive.namelist()
        if names != [entry_name]:
            fail("archive %s holds %r; CPA requires only %s at the zip root" % (archive_path, names, entry_name))
        mode = archive.getinfo(entry_name).external_attr >> 16
        if stat.S_IMODE(mode) != LIBRARY_MODE:
            fail("archive %s stores %s with mode %o; expected %o" % (archive_path, entry_name, stat.S_IMODE(mode), LIBRARY_MODE))


def main():
    parser = argparse.ArgumentParser(description="Package a CPA plugin library as a store release asset.")
    parser.add_argument("--library", required=True, type=Path, help="compiled plugin shared library")
    parser.add_argument("--plugin-id", default="cpa-codex-sentinel", help="plugin id from the store registry")
    parser.add_argument("--version", default="0.1.0", help="release version without the leading 'v'")
    parser.add_argument("--goos", default="linux", help="target operating system")
    parser.add_argument("--goarch", default="amd64", help="target architecture")
    parser.add_argument("--glibc-max", default="2.17", help="oldest glibc the library may require")
    parser.add_argument("--outdir", default="dist", type=Path, help="directory for the archive and its checksum")
    args = parser.parse_args()

    validate_identity(args.plugin_id, args.version, args.goos, args.goarch)
    glibc_max = parse_version(args.glibc_max)

    entry_name = args.plugin_id + LIBRARY_EXTENSION[(args.goos, args.goarch)]
    archive_name = "%s_%s_%s_%s.zip" % (args.plugin_id, args.version, args.goos, args.goarch)
    archive_path = args.outdir / archive_name
    checksum_path = args.outdir / (archive_name + ".sha256")

    data, required = read_library(args.library, args.goarch, glibc_max)
    archive_data = write_archive(archive_path, entry_name, data)
    verify_archive(archive_path, entry_name)
    digest = hashlib.sha256(archive_data).hexdigest()

    line = "%s  %s\n" % (digest, archive_name)
    checksum_path.write_text(line, encoding="utf-8")

    print("library  %s (%d bytes, %s/%s)" % (args.library, len(data), args.goos, args.goarch))
    print("glibc    %s" % (format_version(required) if required else "no versioned glibc symbols"))
    print("archive  %s" % archive_path)
    print("entry    %s (mode %o)" % (entry_name, LIBRARY_MODE))
    print("sha256   %s" % digest)
    print("checksum %s" % checksum_path)


if __name__ == "__main__":
    main()
