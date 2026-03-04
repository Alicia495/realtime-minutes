#!/bin/bash
# 自己署名SSL証明書を生成するスクリプト（有効期間10年）
set -e

CERT_DIR="$(dirname "$0")/certs"
mkdir -p "$CERT_DIR"

openssl req -x509 -nodes -days 3650 \
  -newkey rsa:2048 \
  -keyout "$CERT_DIR/server.key" \
  -out "$CERT_DIR/server.crt" \
  -subj "/C=JP/ST=Tokyo/L=Tokyo/O=LocalDev/CN=localhost" \
  -addext "subjectAltName=IP:127.0.0.1,DNS:localhost"

echo "証明書を生成しました: $CERT_DIR/"
echo "  server.crt"
echo "  server.key"
