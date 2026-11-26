# RO Farm Helper

Extensão do Chrome (uso pessoal) que farma monstros selecionados no roBrowser.
Não altera nada no roBrowser, só roda no seu navegador.

## Instalar
1. Descompacte a pasta.
2. Abra `chrome://extensions`, ligue **Modo do desenvolvedor**.
3. **Carregar sem compactação** → escolha a pasta `ro-farm-ext`.
4. Recarregue a página do jogo (a extensão precisa carregar antes do cliente).

## Usar
1. No mapa, aperte **Ctrl+Shift+1**: abre o painel com os monstros na tela.
2. Clique nos monstros que quer matar (ficam verdes) → **Começar**.
3. O bot ataca o mais próximo; quando não sobra nenhum por perto, anda pelo mapa procurando mais. Para usar a asa de mosca (tecla **2**) em vez de andar, mude `whenIdle` para `'wing'` no CONFIG.
4. Para parar: **Ctrl+Shift+1**, **Esc** ou o botão **Parar**.

Itens: use `@autoloot` no jogo.

## Ajustes
No topo de `bot.js`, objeto `CONFIG` (atalho, raio em células, tempos).
Depois de editar, clique em recarregar a extensão em `chrome://extensions` e recarregue o jogo.

## Diagnóstico (F12 → Console)
- `__ROFARM__.inspect()` mostra os campos de um monstro.
- `__ROFARM__.CONFIG.debug = true` liga os logs.
