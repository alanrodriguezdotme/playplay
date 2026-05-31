#!/usr/bin/env bash
# Symlink-friendly Linux equivalent of reset-password.command
exec "$(dirname "$0")/reset-password.command" "$@"
