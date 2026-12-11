#!/bin/sh
# Atualiza a extensão (git pull). Depois recarregue a extensão em chrome://extensions e dê F5 no jogo.
cd "$(dirname "$0")" && git pull
