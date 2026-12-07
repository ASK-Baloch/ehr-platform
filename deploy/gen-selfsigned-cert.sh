#!/bin/sh
# Test certificate for a local or staging stack. Use a real certificate (e.g. Let's Encrypt) in production.
set -e
dir="$(dirname "$0")/certs"
mkdir -p "$dir"
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=${1:-localhost}" \
  -keyout "$dir/privkey.pem" -out "$dir/fullchain.pem"
# Nginx runs as uid 101 (non-root) and must be able to read the key.
chmod 644 "$dir/privkey.pem"
echo "Wrote $dir/fullchain.pem and $dir/privkey.pem"
