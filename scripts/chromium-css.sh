#!/bin/sh
# The retained DOM gesture fixture targets the supported CSS fallback renderer.
set -eu
: "${CUBE_CHROMIUM_EXE:?Set CUBE_CHROMIUM_EXE to the Chromium executable}"
exec "$CUBE_CHROMIUM_EXE" --disable-webgl --disable-3d-apis "$@"
