# Mugen Mod

Editor visual estilo VSelect para **MUGEN** e **Ikemen GO**, para Windows e Linux.
Criado por [Shaolin](https://www.youtube.com/@OShaolindois).

Abra o executável do seu MUGEN/Ikemen (igual ao VSelect) e edite a tela de
seleção arrastando os chars, sem precisar mexer no `select.def` na mão.

## Download

Baixe o programa pronto na aba **Releases** deste repositório:

- **Windows**: `Mugen Mod.zip` — extraia a pasta e abra o `Mugen Mod.exe`.
- **Linux**: `Mugen Mod.AppImage` — dê permissão de execução e abra.

## Features

### Abrir o jogo
- Abre pelo **executável** do MUGEN/Ikemen, igual ao VSelect (a pasta do jogo
  é a pasta onde o executável está).
- Os chars carregam **pelo `select.def`**, pelo nome ou caminho especificado
  lá — sem varrer a pasta `chars/` na abertura, então abre até MUGENs pesados.
- Detecta MUGEN x Ikemen GO e lê o motif do `data/mugen.cfg`.
- Botões **Abrir**, **Alterar** (trocar de jogo), **Fechar** e **Recarregar**.

### Chars e tela de seleção
- Tela de seleção **igual à do MUGEN normal** para qualquer screenpack:
  fundo do motif, casas no tamanho/posição do `system.def`, portraits no
  tamanho nativo, casas vazias invisíveis (inclusive o `empty` literal de
  screenpacks como a Jump Force V14) e sem a palavra ARCADE.
- Listas **Selecionáveis** (chars do `select.def`) e **Não selecionáveis**
  (chars da pasta `chars/` fora do `select.def`, em lista separada, carregada
  só ao clicar), com busca por nome, autor ou pasta.
- Arrastar char pra tela de seleção, trocar de lugar arrastando, tirar
  arrastando de volta pra lista, dois cliques coloca na primeira casa livre.
- Seleção múltipla com Ctrl, seleção em faixa com Shift e arrastar em grupo.
- **Criar casa** e **Apagar casa** com o botão direito em espaço sem casas ou
  nos mini menus das casas.
- Importar char arrastando a pasta dele pra dentro do programa.
- Passar o cursor sobre um char ou stage mostra o **nome e o autor**.
- Desfazer/refazer alterações.

### Mini menu do char (botão direito)
- Nome do char e nome do autor.
- Stage do char e RandomSelect.
- **Editar char**: trocar o portrait pequeno (9000,0) e o grande (9000,1),
  com campos de **Tamanho** e **Posição** igual ao Fighter Factory e botão
  **Resetar portrait**.
- **Salvar char**: grava imagem, posição e tamanho no **`.sff` do char**
  (igual ao Fighter Factory), com o portrait redimensionado **nítido**, sem
  borrar.
- **Backup do char** (copia a pasta do char) e **Editar .def**.
- Remover e Apagar casa.
- No **Ikemen**: `boss=1`, `exclude=1`, char secreto/desbloqueável
  (`hidden=1/2/3` + condição `unlock=`), adicionar outro char na mesma casa
  (slot) e escolher portrait grande ou animação do char.
- No **MUGEN**, as funções do Ikemen não aparecem.

### Stages
- Listas **Selecionáveis** (stages do `[ExtraStages]`) e **Não selecionáveis**
  (stages da pasta `stages/` fora do `select.def`); dois cliques numa não
  selecionável adiciona ela à lista.
- Preview do stage inteiro, sem esticar; **stage animado aparece animado**
  no preview.
- Nome do stage grande e centralizado embaixo do preview.
- Mini menu do stage (botão direito na lista ou no preview):
  - **Backup do stage**: copia os arquivos do stage compactados em zip
    (`.def` + `.sff` + música) para `backup-stages/`.
  - **Editar .def**.
  - **Salvar stage**: grava música/shader no `.def` do stage, sem backup.
  - **Sair do stage**: deixa o preview vazio sem apagar nada.
  - **Shader**: **Sombra** e **Reflexo** igual ao MUGEN
    (`[Shadow]`/`[Reflection]` no `.def` do stage).
  - **Sound**: **Alterar**, **Remover** ou **Adicionar** a música do stage
    (`bgmusic`), com player pra ouvir.

### Sounds
- Aba **Sounds** ao lado de Stages, com o mesmo sistema de lista:
  **Selecionáveis** são as músicas em uso (stages e chars), **Não
  selecionáveis** são as outras da pasta `sound/`.
- Player pra ouvir a música selecionada.

### MugenHook
- Aba **MugenHook** (só MUGEN) pra configurar os animated portraits:
  animação na tela, alternativa P2, animação ao selecionar, posição e
  escala, com preview e redimensionamento pela bolinha do mouse.

### Salvar
- Botão **Salvar** ou **Ctrl+S**: grava o `select.def` e a grade no
  `system.def`, preservando comentários, parâmetros desconhecidos e o
  formato do arquivo (LF/CRLF), sem backup automático.
- Botão **Backup**: faz uma cópia do `select.def`.

### Idiomas e temas
- Tradução do **programa inteiro** em 10 idiomas: Português, English,
  Español, 日本語, Français, Deutsch, Italiano, 한국어, 中文 e Русский —
  cada idioma no seu próprio idioma no seletor, e as palavras **char/chars**,
  **stage/stages** e **sound/sounds** nunca são traduzidas.
- Temas: padrão, escuro e claro.

### Tela inicial
- **Criado por Shaolin**, com os canais e servidores dele pelo nome:
  [Shaolin](https://www.youtube.com/@OShaolindois) e
  [Shao Mugen](https://www.youtube.com/@ShaoMugen) no YouTube,
  𝓥𝓘𝓛𝓐 𝓓𝓞𝓢 𝓔𝓛𝓕𝓞𝓢 e Covil do Shao no Discord,
  [@oshaolindo](https://x.com/oshaolindo) no X e
  [Shaolin no AK1 MUGEN](https://www.andersonkenya1.net/profile/75724-shaolin/).
- **Apoie o criador** com o botão Donate (LivePix).

## Rodar do código-fonte

Requer Node.js. O programa é um app Electron:

```bash
npm install
npm start        # abre o programa
npm test         # roda os testes
npm run dist     # empacota Windows + Linux
```

O código fica em `src/`, os testes em `tests/` e os scripts de
empacotamento em `build/`.

## Estrutura do pacote Windows

O zip do Windows contém a pasta `Mugen Mod/` com o `Mugen Mod.exe` na raiz
dela, ao lado das pastas `data/`, `locales/` e `resources/`. Não há
executável dentro da pasta `data/`.
