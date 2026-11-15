#!/usr/bin/env bash
# build.sh — build de producción portable.
#
#  - En Vercel (VERCEL=1): solo `next build`. Vercel empaqueta sus propias
#    funciones a partir de .next/ y next.config.ts omite output:standalone
#    en ese entorno, así que aquí no hay árbol standalone que completar.
#  - Self-hosting (sandbox/preview, npm start): tras `next build` se
#    completa .next/standalone con los estáticos y public/.
set -e
cd "$(dirname "$0")/.."

next build

if [ -n "${VERCEL:-}" ]; then
  echo "[build] Vercel detectado: build plano (empaquetado propio de Vercel)."
  exit 0
fi

if [ -d .next/standalone ]; then
  cp -r .next/static .next/standalone/.next/
  cp -r public .next/standalone/
  echo "[build] standalone completado con estáticos y public/."
fi
