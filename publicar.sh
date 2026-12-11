#!/bin/sh
# Publica uma versão nova: ./publicar.sh 0.16.0 [mensagem]
# Atualiza manifest.json e bot.js, confere a sintaxe, faz commit, cria a tag e envia ao GitHub.
set -e
cd "$(dirname "$0")"
V="$1"
[ -n "$V" ] || { echo "uso: ./publicar.sh <versão, ex: 0.16.0> [mensagem]"; exit 1; }
echo "$V" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "versão inválida: $V (use 1.2.3)"; exit 1; }
[ "$(git branch --show-current)" = "main" ] || { echo "troque para o branch main"; exit 1; }
git rev-parse "v$V" >/dev/null 2>&1 && { echo "a tag v$V já existe"; exit 1; }
MSG="${2:-Versão $V}"

sed -i.bak -E "s/\"version\": \"[0-9.]+\"/\"version\": \"$V\"/" manifest.json
sed -i.bak -E "s/const VERSION = '[0-9.]+'/const VERSION = '$V'/" bot.js
rm -f manifest.json.bak bot.js.bak
grep -q "\"version\": \"$V\"" manifest.json || { echo "falhou ao atualizar o manifest.json"; exit 1; }
grep -q "const VERSION = '$V'" bot.js || { echo "falhou ao atualizar o bot.js"; exit 1; }
node --check bot.js

git add -A
git commit -m "RO Farm $V: $MSG"
git tag "v$V"
git push origin main "v$V"
echo "Publicado: v$V (quem usa a extensão verá o aviso em até 6 horas)"
