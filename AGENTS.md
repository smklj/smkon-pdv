# AGENTS.md — SMKON PDV

Instruções específicas deste repositório. Complementam (e, em conflito, têm prioridade sobre) as diretrizes globais do OpenCode.

## Visão geral

**SMKON PDV** (`smkon-pdv`, `br.com.smkon.pdv`) é um sistema desktop de ponto de venda **offline-first** para varejo, food e serviços:

- **Stack:** Electron 33 + React 18 + TypeScript strict + Vite 6 + SQLite local (`better-sqlite3`, WAL).
- **Arquitetura:** renderer React isolado (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) → `preload.ts` expõe apenas `window.smkon` via `contextBridge` → processo principal (`electron/main.ts`) valida sessão/permissão e chama o `store` SQLite.
- **Nuvem (opcional):** Supabase (Auth + PostgreSQL multi-tenant com RLS + outbox de sincronização) e Edge Function `pix-license-webhook`. A nuvem nunca é necessária para uma venda local.
- **Módulos:** PDV/caixa, produtos/estoque/compras/financeiro, etiquetas (Code128, fila de impressão, templates versionados), engine universal (mesas/comandas, OS, fiado/recebíveis, orçamentos, despesas, DRE), fiscal NFC-e/SEFAZ, pagamentos (PIX BR Code, Mercado Pago/Asaas), impressão térmica ESC/POS, licenciamento (Ed25519), diagnóstico.
- **Distribuição:** instalador NSIS moderno (Win10/11 x64) e build legado (Win7/8/8.1, Electron 22).

> **Documentação pode estar defasada.** O `README.md` ainda está na v2.8.2 e lista "limitações" antigas (diz que não há NFC-e/PIX/sync, mas o código já tem `electron/nfce.ts`, `payments.ts`, `pix.ts`, `cloudSync.ts`). Os `docs/*.md` descrevem o desenho planejado em cada etapa. **Confie no código atual** e, se divergir, avise o usuário em vez de assumir.

## Regras que não se negociam

1. **Sem autorização explícita do dono, não faça:** migration ou alteração no Supabase remoto, deploy de Edge Function/Worker, geração/publicação de instalador, push para `main`/`origin`, force-push, `reset --hard`, `clean -f`, `git rebase` destrutivo, apagar branches/tags ou descartar alterações locais.
2. **Nunca commite segredos nem dados locais:** `.env*`, `*.pfx`, `*.p12`, `*.key`, `*.pem`, `*.sqlite*`, backups, tokens, PINs, cookies de sessão, `cloud-session.dat`.
3. **Nunca coloque `service_role`/secret keys do Supabase** no renderer, preload, instalador, variáveis `VITE_*` ou repositório. O Electron usa apenas publishable/anon key + JWT do usuário; RLS no servidor.
4. **A branch atual `refactor/pdv-premium-overhaul` tem alterações não commitadas do dono** (dezenas de arquivos, arquivos novos como `src/components/ConfirmModal.tsx`, `supabase/functions/`, novas migrations e testes). Não descarte, não sobrescreva e não reformate em massa o que você não alterou.
5. **Não invente resultado de teste, build, homologação SEFAZ, sincronização em nuvem ou licenciamento.** Diga o que rodou de fato.
6. **Não desative typecheck, testes ou validações** para "fazer passar".

## Comandos

Requer Node 20+ e npm (Windows 10/11).

```bash
npm run dev                 # build:electron + Vite em 127.0.0.1:5173 + Electron
npm run typecheck           # tsc --noEmit no renderer E no electron (strict)
npm run build:electron      # compila electron/ -> dist-electron/ (CJS)
npm run build               # typecheck + vite build + build:electron
npm test                    # node --test: production-suite + pos-money + universal-engine
npm run dev:...             # ver package.json (não há lint/formatter configurado no projeto)
npm run dist:win            # instalador NSIS moderno (só com pedido)
npm run dist:win:legacy     # build legado Win7/8/8.1 (só com pedido)
npm run icons:generate      # regenera ícones (requer Python + Pillow)
```

### Testes — pontos importantes

- O framework é o **`node:test` nativo** + `node:assert/strict`, em `tests/*.test.mjs`.
- **Os testes importam código compilado de `dist-electron/`.** Rode `npm run build:electron` antes de testar (especialmente depois de alterar `electron/`).
- `npm test` roda apenas `tests/production-suite.test.mjs`, `tests/pos-money.test.mjs` e `tests/universal-engine.test.mjs`. Se criar um teste novo, **adicione-o ao script `test` do `package.json`**.
- Existem peças **fora do `npm test`**: `tests/licensing-and-db.test.mjs`, `scripts/test-labels.mjs` e `scripts/test-platform.mjs` (usam banco SQLite temporário via `openDatabase`). Rode manualmente com `node <arquivo>` quando mexer nessas áreas e relate o resultado.
- Testes devem ser **determinísticos e isolados**: sem rede real, sem SEFAZ, sem impressora, sem Mercado Pago/Supabase reais; use bancos temporários (`os.tmpdir()`).
- `tests/pos-money.test.mjs` e `tests/universal-engine.test.mjs` duplicam localmente algumas regras puras (centavos, etiqueta de balança) — ao mudar `src/utils/money.ts` ou `scaleBarcode.ts`, mantenha os testes espelhando o comportamento real e prefira testar a função real quando viável.

## Mapa do código

```
electron/                    processo principal (CommonJS, compilado para dist-electron/)
  main.ts                    janela, CSP, handler IPC (protectedHandle), cripto safeStorage, pagamentos, fiscal, impressão, licença
  preload.ts                 contextBridge -> window.smkon (NUNCA expor ipcRenderer genérico)
  store.ts                   openDatabase(): schema SQLite, migrações aditivas, vendas, caixa, estoque, compras, financeiro, outbox
  platform/                  schema.ts + rbac.ts + services.ts: papéis admin/manager/operator, permissões finas, unidades, CRM, devoluções, comissões, tarefas, inventário, aprovações
  universal/                 schema.ts + service.ts + nfeXmlParser.ts: engine universal (perfil de negócio, kits, recebíveis, orçamentos, mesas, OS, despesas, DRE, taxas, import CSV/XML)
  labels/                    schema.ts + service.ts + types.ts + printEngine.ts: etiquetas (templates versionados, perfis, fila, calibração, automação)
  cloudSync.ts               Supabase Auth + outbox (sessão em cloud-session.dat criptografada)
  licensing.ts               licença lifetime/monthly, fingerprint do dispositivo, Ed25519 (verifyEd25519LicenseSignature), tolerância de 7 dias
  nfce.ts / payments.ts / pix.ts / escpos.ts / logger.ts
src/                         renderer React (ESNext/bundler, strict)
  App.tsx                    app shell e telas principais (~3k linhas — cuidado ao editar)
  components/                PosModals, FiscalAndConfigViews, CommandPalette, ConfirmModal, ErrorBoundary, BrandMark, pos/*
  platform/PlatformModules.tsx   módulos administrativos (lazy-loaded)
  universal/UniversalModules.tsx engine universal (lazy-loaded)
  labels/                    LabelDesigner, LabelModuleView, renderer, barcodeRenderer, variables, imageAssist
  hooks/                     useBarcodeScanner, useDebouncedValue, usePersistedCart
  utils/                     money.ts (centavos), sanitize.ts, scaleBarcode.ts
  types.ts                   tipos compartilhados do renderer
  vite-env.d.ts              contrato tipado de window.smkon (mantenha sincronizado com preload.ts)
supabase/
  migrations/                SQL versionado (multi-tenant + PIX billing/RLS)
  functions/pix-license-webhook/  Edge Function (Deno) que assina licença Ed25519 — segredos só no ambiente Supabase
tests/                       node:test (ver acima)
scripts/                     build-legacy.mjs, generate_icon.py, test-labels.mjs, test-platform.mjs
docs/                        SUPABASE_INTEGRATION, CLOUDFLARE_AND_SYNC_ARCHITECTURE, COMMERCIAL_PLANS, INSTALLERS_AND_COMPATIBILITY
.github/workflows/           windows-installer.yml (manual: typecheck + NSIS + artifact)
```

## Padrões e invariantes

### Segurança Electron / IPC

- Toda nova operação do renderer passa por **três lugares juntos**: `electron/preload.ts` (`ipcRenderer.invoke`), `electron/main.ts` (`protectedHandle`/allowlist `operatorPermissions`) e `src/vite-env.d.ts` (tipagem).
- `protectedHandle` já garante: origem na main frame (`assertMainFrame`), sessão ativa em memória, operador ainda ativo no banco e papel autorizado na allowlist `operatorPermissions` (padrão `["admin"]` quando o canal não é listado). **Sempre escolha a allowlist mais restrita.**
- Handlers de auth (`auth:status`, `auth:current`, `auth:setup-admin`, `auth:login`, `auth:logout`) usam `ipcMain.handle` direto com `assertMainFrame`; não amplie essa exceção.
- Valide e sanitize argumentos vindos do renderer no main (tipos, limites de tamanho, faixas). Renderer é tratado como não confiável.
- `app:open-external` só aceita `https://`; `setWindowOpenHandler` só abre `wa.me`/`api.whatsapp.com`; navegação fora do app/`file://` é bloqueada. Não afrouxe essas regras nem a CSP (`default-src 'self' data: blob:; script-src 'self'; ...`).
- Segredos persistidos (certificado/senha, CSC, tokens PIX/TEF, sessão de nuvem) usam `encryptSecret`/`decryptSecret` (`safeStorage`, prefixo `enc:`). Nunca grave em texto puro nem logue.

### RBAC e sessão

- Papéis: `admin`, `manager`, `operator`. Permissões verificadas **no processo principal** (allowlist por canal + `getOperatorEffectivePermissions` em `platform/services.ts`), nunca apenas escondendo botões na UI.
- Negativas e tentativas indevidas vão para auditoria (`logAccessDenied`, `audit_logs`).
- Sessões ficam só em memória (`Map` por `webContents.id`); ao reiniciar o app, exige login por PIN novamente. PINs usam scrypt + salt e comparação em tempo constante; há bloqueio temporário após 5 falhas. Não altere isso sem pedido explícito.

### Dinheiro e regras financeiras

- **Tudo em centavos inteiros** (`toCents`/`fromCents` em `src/utils/money.ts` e em `store.ts`), com `Math.round` explícito. Nunca compare totais com `===` em float; nunca divida valores sem garantir que a soma das partes (pagamentos, parcelas) seja exatamente o total.
- `createSale` valida: itens obrigatórios, soma dos pagamentos igual ao total, formas de pagamento permitidas, troco coerente, caixa aberto e limites de desconto do operador.
- **Idempotência:** toda venda envia `idempotencyKey` (índice único parcial em `sales.idempotency_key`); cliques duplos não podem gerar venda duplicada. Preserve o retorno da venda existente quando a chave se repetir.
- Vendas guardam custo histórico (`sale_items.unit_cost`) para relatórios de lucro/margem; vendas antigas sem custo não recebem valor inventado.
- Venda concluída e cancelamento geram `audit_logs` e evento de sync (`enqueueSyncEvent`) **na mesma transação** da mudança de negócio.
- Caixa: sangria não pode deixar saldo negativo; fechamento calcula valor esperado e divergência; vendas exigem sessão de caixa aberta inclusive no backend.

### SQLite e migrações

- O banco local fica em `app.getPath("userData")/smkon-pdv.sqlite` (modo WAL, `foreign_keys ON`, `synchronous FULL`). Também existem `printer-settings.json` e `cloud-session.dat` nessa pasta.
- **Migrações são aditivas e idempotentes**: `CREATE TABLE IF NOT EXISTS`, checagem de coluna existente antes de `ALTER TABLE` (veja os helpers em `electron/store.ts`), sem apagar ou recriar o banco do usuário. Dados antigos permanecem e não recebem vínculo retroativo inventado (ex.: empresa/filial/terminal).
- Operações que alteram várias tabelas usam `db.transaction(() => { ... })`.
- Mudanças de schema devem refletir em `store.ts` (núcleo), `platform/schema.ts`, `universal/schema.ts` ou `labels/schema.ts`, conforme o módulo — e em `src/types.ts` / `src/vite-env.d.ts` quando afetarem o renderer.
- Compatibilidade: o schema atual ainda declara `operators.role CHECK(role IN ('admin','operator'))` na criação, ajustado pela migração `migrateOperatorsForThreeRoles`; entenda esse caminho antes de mexer em papéis.

### Nuvem, sync e licenciamento

- **Offline-first:** nenhuma venda pode depender de internet. O SQLite é a fonte de verdade operacional; o Supabase guarda identidade/tenancy (empresas, vínculos, filiais, terminais, licenças, assinaturas, `sync_events`).
- Outbox (`sync_outbox`): evento + alteração local gravados na mesma transação; `pending → processing → synced/failed`; lote de até 25; retry com backoff; nunca marcar como `synced` antes da confirmação do servidor. Eventos financeiros/fiscais são imutáveis (correção por evento compensatório), nunca last-write-wins.
- O outbox não deve carregar imagens, XMLs grandes, binários, certificados, chaves fiscais, segredos de pagamento nem backup completo do banco.
- RLS é obrigatória em toda tabela pública; tabelas de billing são service-role-only (sem policies/grants para `authenticated`). Novas funções privilegiadas ficam em schema `private`/Edge Function; RPC público é `SECURITY INVOKER`.
- A Edge Function `pix-license-webhook` valida segredo compartilhado, assina o token Ed25519 com `SMKON_LICENSE_PRIVATE_KEY_JWK` (nunca no app desktop) e é a única que grava licenças. No Electron, a chave pública vem de `process.env.SMKON_LICENSE_PUBLIC_KEY_PEM`. O app nunca gera nem altera licença por conta própria.
- Não afirme que sync/cloud/licenciamento está "funcionando em produção" sem testes no Electron real; `docs/SUPABASE_INTEGRATION.md` descreve o estado esperado.

### Renderer / UI

- O renderer não tem Node: tudo passa por `window.smkon`. Ao mudar um contrato, atualize `preload.ts`, `vite-env.d.ts` e o consumo na UI.
- Use `sanitizeText`/`sanitizeSearchQuery`/`sanitizeBarcode` (`src/utils/sanitize.ts`) em entradas de usuário, scanner e busca.
- Há `dangerouslySetInnerHTML` para SVGs gerados (QR Code PIX, código de barras, preview de etiquetas). Nunca injete HTML/SVG de origem externa ou texto de usuário sem sanitizar/escapar.
- Respeite as permissões efetivas do operador na UI (esconder/desabilitar), mas lembrando que a barreira real é o main process.
- Módulos secundários são `React.lazy` para manter o startup do PDV rápido; mantenha esse padrão.
- Textos da interface em português do Brasil. Acessibilidade e contraste são valorizados (há temas claro/escuro/alto contraste).

### Compatibilidade Windows

- Código compartilhado precisa continuar compatível com o build legado Win7/8/8.1: Electron 22 + `better-sqlite3@9.6.0` (script `scripts/build-legacy.mjs`), além do moderno Electron 33 + `better-sqlite3@11.8.1`. Evite APIs de Node/Electron que não existam no Electron 22 sem verificar.

## Fluxo de trabalho neste repositório

1. Leia `README.md`, os `docs/*.md` relevantes e o código do módulo antes de propor mudanças; confira `git status` e `git diff` para não misturar seu trabalho com as alterações pendentes do dono.
2. Mudanças não triviais: plano curto → implementação mínima → verificação → resumo em pt-BR (o que mudou, arquivos, comandos rodados e resultado, pendências).
3. Verificação mínima antes de dizer "pronto":
   - `npm run typecheck` (sempre);
   - `npm run build:electron && npm test` se mexeu em `electron/`, `tests/`, dinheiro/regras;
   - `npm run build` se mexeu em renderer/preload/CSS;
   - `node scripts/test-labels.mjs` / `node scripts/test-platform.mjs` / `node tests/licensing-and-db.test.mjs` quando a mudança tocar etiquetas, módulos administrativos ou licenciamento/banco.
4. Commits atômicos seguindo o histórico (`feat(pdv): ...`, `refactor(pdv): ...`, `fix(escopo): ...`, `docs(...)`, `chore(...)`), mensagem em português. Não faça push sem pedido.
5. Nunca rode `dist:win`, `dist:win:legacy`, `wrangler`/`supabase` deploy, migration remota ou instale dependências novas sem necessidade comprovada e sem avisar o usuário.

## Armadilhas conhecidas

- `README.md` e parte de `docs/` estão defasados em relação ao código (versão 2.8.3, NFC-e, PIX, licenciamento, sync). Se precisar, atualize a documentação como parte da entrega, sem reescrever histórico.
- `tsconfig.tsbuildinfo` é versionado no repositório e aparece modificado com frequência — não commite isso junto sem querer; verifique o `git status` antes.
- `electron/tsconfig.json` usa `include: ["*.ts"]`, mas os submódulos (`labels/`, `platform/`, `universal/`) entram por importação; arquivos `.ts` novos nessas pastas precisam estar referenciados por algum módulo compilado.
- `App.tsx`, `electron/main.ts` e `electron/store.ts` são grandes e centrais: prefira mudanças localizadas e funções extraídas; evite refatorações amplas fora do escopo.
- Testes em `tests/*.test.mjs` testam `dist-electron/` compilado: se esquecer `npm run build:electron`, o teste valida código antigo.
