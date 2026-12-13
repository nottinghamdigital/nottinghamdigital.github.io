#!/bin/sh
# Refuses any .nvmrc that is not a bare, even (LTS-line) Node major >= 22.
#
# Every workflow's actions/setup-node reads .nvmrc via node-version-file.
# setup-node treats the file as far more than a version number: "nightly",
# "rc", "v8-canary", "latest", odd (Current) majors and semver ranges all
# resolve to real nodejs.org builds, and JSON content is parsed as a
# package.json / Volta file (whose "extends" reads another path). None of
# that belongs in a deploy pipeline, so each job runs this before
# setup-node and stops on anything else. The floor is Astro's own minimum
# major (engines.node in package.json).
#
# Usage: sh scripts/check-nvmrc.sh [path]   (default: .nvmrc)
set -eu

# Print verbatim. dash's echo expands backslash escapes, so `echo` on a
# rejected file holding `\n::add-mask::...` would start a new line that the
# runner reads as a workflow command.
say() { printf '%s\n' "$1"; }

file="${1:-.nvmrc}"
min=22

if [ ! -f "$file" ]; then
	say "::error file=$file::$file is missing"
	exit 1
fi

# The whole file, read as one string (the printf x keeps trailing newlines
# from being eaten by $(...)), minus at most one final newline.
content=$(cat "$file"; printf x)
content=${content%x}
content=${content%'
'}

# Digits only, no leading zero, at most three of them: no letters, dots,
# ranges, spaces, extra lines or JSON.
case "$content" in
	'' | *[!0-9]* | 0*)
		say "::error file=$file::$file must contain only a Node major version, e.g. 26 (got: $(printf '%s' "$content" | head -c 40 | tr -c '[:alnum:] .,_+-' '?'))"
		exit 1
		;;
esac
if [ "${#content}" -gt 3 ]; then
	say "::error file=$file::$file holds an implausible Node major ($content)"
	exit 1
fi

major=$content

if [ "$major" -lt "$min" ]; then
	say "::error file=$file::Node $major is below the supported minimum ($min)"
	exit 1
fi

if [ $((major % 2)) -ne 0 ]; then
	say "::error file=$file::Node $major is a Current (odd) release line; use an even LTS major"
	exit 1
fi

say "$file: Node $major (LTS line) ok"
