# SMKON PDV — plano de conclusão SaaS

Atualizado em 04/12/2026. Este documento distingue código já presente na branch de trabalho, integração ainda incompleta e validações que exigem execução no Windows.

## Etapa 1 — Fundação e ambiente

**Implementado**
- Projeto Supabase de produção conectado e schema multi-tenant criado.
- RLS habilitado nas oito tabelas SaaS.
- Branch `feat/supabase-saas-foundation` contém migrations, tipos e documentação.
- Dependência `@supabase/supabase-js` adicionada ao `package.json`.
- Arquitetura preserva SQLite como banco operacional local; Supabase é identidade e backend SaaS.
- Cloudflare foi auditado. O Worker existente `smkon` não será sobrescrito.

**Pendente**
- Atualizar/confirmar `package-lock.json` a partir do ambiente local e commitar o lockfile.
- Executar `npm ci`, `npm run typecheck` e `npm run build`.
- Fazer backup validado do banco local antes de qualquer migração de dados.
- Confirmar exposição da API Data do schema `public` no projeto Supabase.

## Etapa 2 — Identidade e vínculo da empresa

**Implementado**
- Serviço de autenticação Supabase no processo principal do Electron.
- Sessão persistida por Electron `safeStorage`; tokens não são expostos ao renderer.
- IPC de status, login e logout com validação da origem.
- Contexto local para empresa, filial, terminal e instalação.

**Pendente**
- Construir a interface de login/registro e fluxo de recuperação de senha.
- Criar o fluxo de bootstrap de empresa e filial e provisionamento do terminal.
- Definir os dados oficiais da empresa e o primeiro usuário proprietário.
- Testar expiração de sessão, renovação offline e revogação de terminal.

## Etapa 3 — Sincronização offline-first

**Implementado**
- Tabelas SQLite locais `sync_context` e `sync_outbox`.
- Primitivas para listar pendências, confirmar eventos e agendar retry exponencial.
- Leitura da fila limitada ao tenant/filial/terminal atualmente vinculados.
- Envio autenticado para `public.sync_events` com `client_event_id` idempotente.
- Dispatcher em segundo plano com intervalo de 30 segundos e acionamento manual IPC.
- Eventos de venda criada/cancelada, compra recebida, movimentação de estoque, abertura/fechamento de caixa, suprimento/sangria e pagamento de parcela são adicionados à outbox dentro das respectivas transações SQLite quando a instalação já está vinculada a um tenant.

**Pendente — bloqueador de produção**
- Completar a cobertura de produtores: cadastro/edição de produtos, clientes, fornecedores, despesas e documentos fiscais ainda não estão todos ligados à outbox.
- Revisar os eventos já conectados com testes reais de transação/rollback; a alteração foi feita por inspeção do código, ainda sem execução de testes no Windows.
- Definir payloads versionados e estratégia de conflito por entidade.
- Manter dados financeiros e fiscais append-only; correções devem gerar eventos compensatórios.
- Implementar cursor de download e reconciliação do estado remoto.
- Testar duplicidade, falha de rede, retomada offline, concorrência e isolamento entre empresas.

A fila e o dispatcher não significam que as operações comerciais já estejam sincronizando: sem produtores transacionais, não há eventos comerciais a enviar.

## Etapa 4 — Licença, segurança e produção

**Implementado**
- Estrutura de empresas, filiais, terminais, licenças, assinaturas e auditoria no Supabase.
- RLS e privilégios de billing mantidos server-side.
- Documento de arquitetura Cloudflare/Supabase atualizado.

**Pendente**
- Serviço server-side para validar licença, limites e revogação.
- Escolher provedor de cobrança e implementar webhooks idempotentes.
- Criar Worker separado `smkon-pdv-edge` apenas se necessário; nunca colocar service-role no aplicativo.
- Testes de isolamento multi-tenant, segurança IPC, migração e recuperação.
- Pipeline de release, build NSIS e validação em máquina limpa.
- Só então promover o PR e publicar instalador de produção.

## Comandos locais de validação

Após sincronizar a branch:
```powershell
npm install
npm run typecheck
npm run build
```

Se o typecheck/build passarem, executar o PDV em modo de desenvolvimento e validar o fluxo local antes de qualquer release. Não usar `npm audit fix --force`: a saída anterior indicou mudanças breaking no electron-builder.

## Critério de conclusão

As quatro etapas só podem ser marcadas como concluídas depois de: lockfile reproduzível, autenticação e bootstrap testados, eventos comerciais gravados atomicamente na outbox, sincronização bidirecional testada, licenciamento validado no servidor, isolamento entre tenants comprovado e instalador testado. Nenhuma migração ou sincronização automática deve atribuir dados antigos a uma empresa sem vínculo explícito.
