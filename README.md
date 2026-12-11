# RO Farm Helper

Extensão do Chrome que farma monstros selecionados no roBrowser do servidor **Excelsior-RO**
(`https://35-198-50-201.sslip.io`). Não altera nada no roBrowser, só roda no seu navegador.

Recursos: lista de alvos, asa de mosca ou espera de spawn, troca de alvo inalcançável, desvio de
portais, rotina da cidade (Healer, encantador, Warper) quando o buff acaba, buffs e POTs automáticos
e guardar itens no storage com lista de exceções.

## Instalar
1. Baixe o projeto: `git clone https://github.com/ayrtonkrizan/ro-farm-helper.git`
   (ou **Code → Download ZIP** e descompacte).
2. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor**.
3. **Carregar sem compactação** e escolha a pasta `ro-farm-helper`.
4. Recarregue a página do jogo (a extensão precisa carregar antes do cliente).

## Atualizar
A janela da extensão avisa quando existe versão nova. Para atualizar:
1. Na pasta da extensão, rode `git pull` (ou clique em `atualizar.sh` / `atualizar.bat`).
   Se baixou o ZIP, baixe o ZIP novo e substitua os arquivos.
2. Em `chrome://extensions`, clique no botão de recarregar da extensão.
3. Atualize (F5) a página do jogo.

O Chrome não recarrega extensões carregadas de pasta sozinho, por isso o passo 2 é necessário.

## Usar
- **Ctrl+Shift+1** abre a janela. Abas: Alvos, Combate, Cidade, Suporte e Storage.
- Em **Alvos**, clique em "Ver monstros na visão", selecione e adicione à lista. Depois use o botão ▶.
- Para parar: ▶/■ no cabeçalho, **Esc** ou **Ctrl+Shift+1**.
- Itens: use `@autoloot` no jogo.

## Diagnóstico (F12 → Console)
- `__ROFARM__.inspect()` mostra os campos de um monstro.
- `__ROFARM__.CONFIG.debug = true` liga os logs.

## Aviso
Projeto de hobby, sem relação com o servidor. Automação pode ser proibida pelas regras do servidor: use por sua conta.
