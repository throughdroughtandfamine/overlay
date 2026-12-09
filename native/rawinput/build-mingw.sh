#!/bin/sh
# Cross-compile the raw input addon for Windows x64 with mingw-w64 (Linux/WSL/MSYS2).
# N-API is resolved at runtime, so no node.lib / MSVC is needed.
set -e
cd "$(dirname "$0")"
mkdir -p prebuilt/win32-x64
x86_64-w64-mingw32-gcc -O2 -s -shared -std=c11 -Wall -Wextra -Wno-unused-parameter \
  -I../../node_modules/node-api-headers/include \
  -o prebuilt/win32-x64/rawinput.node rawinput.c \
  -luser32 -lshell32 -lkernel32 -static-libgcc
echo "built prebuilt/win32-x64/rawinput.node"
