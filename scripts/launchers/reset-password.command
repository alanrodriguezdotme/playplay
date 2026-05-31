#!/usr/bin/env bash
# PlayPlay — admin password reset launcher (macOS / Linux .command/.sh)
set -euo pipefail
DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$DIR"
exec node scripts/reset-password.mjs "$@"
