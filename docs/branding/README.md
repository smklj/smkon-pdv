# Identidade visual SMKON + Frente de Caixa Rápida

Este diretório guarda as artes originais recebidas (16 arquivos em `originals/`) e serve de referência para a marca aplicada no SMKON PDV v2.8.3. Os arquivos otimizados usados pelo aplicativo ficam em `public/branding/`.

## Paleta oficial

| Token | Hex | Uso |
|---|---|---|
| Dourado SMKON | `#C8A45D` | monograma, palavra-chave "PDV", acentos, foco, total líquido, botão primário |
| Preto | `#0B0C0E` / `#070809` | fundo do tema escuro, cartão de logo, tela do cliente |
| Branco | `#FFFFFF` / `#F4F5F7` | fundo do tema claro, cartões e superfícies |
| Vermelho de ação | `#CF3542` | botão Sair, excluir item, alertas |

## Mapa das artes originais → arquivos do app

| Original (`docs/branding/originals/`) | Arquivo final (`public/branding/`) | Onde é usado |
|---|---|---|
| `01-monograma-dourado-transparente.png` | `monogram-gold.webp` | `BrandMark` (sidebar/login), tela do cliente (`electron/main.ts`) |
| `02-icone-app-quadrado-preto.png` | `app-icon.webp` | fonte de `build/icon.ico`, `build/icon.png` e `favicon.png` |
| `03-monograma-dourado-fundo-branco.png` | `monogram-white.webp` | monograma monocromático claro (reserva para fundos escuros) |
| `04-monograma-dourado-fundo-preto.png` | `monogram-black.webp` | monograma monocromático escuro (reserva para fundos claros) |
| `05-logo-horizontal-fundo-branco.png` | `logo-horizontal-light.webp` | logo horizontal para tema claro (login, materiais, futuras telas) |
| `06-logo-horizontal-fundo-preto.png` | `logo-horizontal-dark.webp` | logo horizontal para tema escuro |
| `07-logo-vertical-transparente.png` | `logo-vertical-light.webp` | login/loading no tema claro e cartão do caixa quando livre (tema claro) |
| `08-wordmark-transparente.png` | `wordmark-light.webp` | assinatura "SMKON PDV" para tema claro |
| `09-logo-vertical-fundo-preto.png` | `logo-vertical-dark.webp` | login/loading no tema escuro e cartão do caixa quando livre (tema escuro/contraste) |
| `10-wordmark-branco-dourado-fundo-preto.png` | `wordmark-dark.webp` | assinatura "SMKON PDV" para tema escuro |
| `11-logo-horizontal-monocromatico-branco.png` | `logo-horizontal-mono.webp` | versão monocromática horizontal (alto contraste/impressão) |
| `12-logo-vertical-monocromatico-branco.png` | `logo-vertical-mono.webp` | versão monocromática vertical (alto contraste/impressão) |
| `13-logo-vertical-monocromatico-branco-variacao.png` | — (duplicata de 12) | referência |
| `14/15-mockup-frente-caixa-claro*.png` | — | referência visual da Frente de Caixa Rápida (tema claro) |
| `16-mockup-frente-caixa-escuro.png` | — | referência visual da Frente de Caixa Rápida (tema escuro) |

Outros pontos já atualizados:

- `build/icon.ico`, `build/icon.png`, `build/icon.svg` e `public/branding/favicon.png` são regenerados por `npm run icons:generate` (`scripts/generate_icon.py` lê `public/branding/app-icon.webp`).
- `index.html` usa `./branding/favicon.png` e título `SMKON PDV`.
- `package.json` (electron-builder/NSIS) e `build/installer.nsh` / `build/installer-legacy.nsh` usam `icon.ico`; o instalador não embute outra arte gráfica além do ícone.
- `electron/main.ts` (tela do cliente) injeta o monograma dourado em base64 e usa a paleta `#0B0C0E` + `#C8A45D`.
- `src/styles.css`: `.auth-logo` exibe a logo vertical; `.brand-logo` exibe o monograma na sidebar.
- Removidos de `public/branding/`: `icone_app.png`, `icone_quadrado_escuro.png`, `logo_principal.webp`, `logo_principal_transparente.png`, `simbolo.webp`, `simbolo_transparente.png`.

## Frente de Caixa Rápida (tela cheia)

- Componente: `src/components/pos/PosFullscreen.tsx`
- Estilos: `src/styles/pos-fullscreen.css` (importado em `src/main.tsx`)
- Renderizado como overlay `position: fixed; inset: 0; z-index: 25` quando `page === "Frente de caixa"`; sidebar/topbar ficam por baixo. Modais usam `z-index: 30`, toasts `60`.
- Regras de negócio continuam no `App.tsx` (mesmos handlers de carrinho, desconto, pagamento, PIX, caixa, venda, impressão). O componente só cuida da experiência visual/teclado.

### Layout entregue

- Cabeçalho: status (`CAIXA LIVRE - Pressione F2 para iniciar a venda` / `VENDA EM ANDAMENTO - ...`) com filete dourado, botão de tema e relógio dourado.
- Metadados: `Nr. Venda`, `Data Venda`, `Cliente` (padrão `CLIENTE PADRÃO`).
- Lançamento: `(Q) Qtd`, `Descrição` com autocomplete, `Grade/Variação`.
- Pré-visualização: ícone de caixa dourado ou foto do produto (quando habilitada).
- `Código Barras` + dica `(D Pesquisa por descrição / F3 Pesquisa avançada)` + `Valor Unitário`.
- `Forma Pgto (1)` / `Forma Pgto (2)`, valores em R$, botão QR PIX e total pago/troco.
- `Total Bruto`, `Vendedor`, `Qtd. Itens`.
- Duas colunas de legenda de atalhos + botões `Nova Venda`, `Finalizar Venda`, `Tela vendas Completa`, `Sair`.
- Painel direito: cartão com logo vertical SMKON (quando o carrinho está vazio) ou lista de itens editável (quando há itens); abaixo, cartão `TOTAL LÍQUIDO` / `TOTAL PAGO` / `TROCO`.

### Atalhos implementados

| Tecla | Ação |
|---|---|
| `F1` | Modal de desconto geral (%) |
| `F2` | Nova venda (com carrinho preenchido pede confirmação para limpar) |
| `F3` | Pesquisa avançada de produtos |
| `F4` | Alterar venda (quantidades, desconto por item, remover itens) |
| `F5` | Focar `Forma Pgto (1)` |
| `F6` | Excluir o último item do carrinho |
| `F7` | Imprimir cupom 80mm da última venda concluída |
| `F8` | Imprimir cupom 58mm da última venda concluída |
| `F9` | Localizar venda (abre detalhes ou reimprime) |
| `F10` | Focar `Cliente` |
| `F11` | Cancelar/excluir a venda em andamento (com confirmação) |
| `Alt + F` | Finalizar venda |
| `Q` | Focar quantidade |
| `D` | Focar descrição |
| `P` | Abrir tela de Produtos |
| `Esc` | Fechar modal local / limpar busca / voltar à descrição |
| `2*SKU` | Multiplicar quantidade ao bipar (ou balança EAN-13, conforme perfil) |

- `electron/preload.ts`, `src/vite-env.d.ts` e `electron/main.ts` aceitam largura opcional (`58`/`80`) em `printReceipt` para F7/F8.
- O leitor HID global fica em `PosFullscreen` (`useBarcodeScanner`) e é desativado quando há modal local ou modal do App aberto.

## Pendências / pontos para continuar

1. **Validação visual em Electron real**: abrir `npm run dev`, entrar na Frente de caixa e conferir claro/escuro/alto contraste em 1280×720, 1366×768 e monitores maiores. Ajustar apenas espaçamentos finos se necessário.
2. **Captura de tela** dos dois temas para anexar ao handoff (não foi possível capturar em ambiente sem display).
3. **Versões monocromáticas**: `monogram-white.webp` e `monogram-black.webp` estão em `public/branding/` mas ainda não têm consumidor na UI; usar em alto contraste/impressão se desejado.
4. **Instalador**: não foi gerado nesta etapa (`npm run dist:win` só com pedido explícito). O ícone NSIS/executável já aponta para o novo `build/icon.ico`.
5. **Segredos/credenciais**: o deploy da Edge Function `pix-license-webhook` e migrations no Supabase remoto continuam bloqueados por projeto pausado/limite de conta e ausência de chaves Ed25519.
6. **Testes com SQLite no Node puro**: `scripts/test-labels.mjs`, `scripts/test-platform.mjs` e `tests/licensing-and-db.test.mjs` exigem `better-sqlite3` na ABI do Electron 33. Rodar com `ELECTRON_RUN_AS_NODE=1 node_modules\electron\dist\electron.exe <script>` ou recompilar o módulo para Node local (não fazer isso se for empacotar o app em seguida).
7. **Commit/push**: subir somente os arquivos desta entrega (sem `tsconfig.tsbuildinfo`, `.env`, bancos ou `cloud-session.dat`).
