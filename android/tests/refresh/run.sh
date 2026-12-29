#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
java -m jdk.compiler/com.sun.tools.javac.Main -d "$tmp" *.java ../../app/src/main/java/io/localmail/huemail/Spring.java
for check in SpringProbe PhaseProbe DockProbe; do java -cp "$tmp" io.localmail.huemail."$check"; done
