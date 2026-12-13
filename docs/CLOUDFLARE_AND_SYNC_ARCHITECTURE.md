# SMKON PDV — Cloudflare e sincronização

## Estado desta etapa

Este documento define a próxima camada da integração. A Cloudflare ainda não está em produção e nenhum Worker foi publicado. O Electron continua operando localmente com SQLite; o Supabase permanece como identidade, PostgreSQL e controle de acesso multi-tenant.

## Responsabilidades

| Componente | Responsabilidade |
|---|---|
| Electron main process | Orquestrar autenticação remota, contexto da empresa e sincronização |
| SQLite | Fonte operacional local, inclusive durante indisponibilidade de internet |
| Outbox SQLite | Registrar eventos locais duráveis e pendentes de envio |
| Supabase Auth | Identidade do usuário e emissão/renovação de JWT |
| Supabase PostgreSQL + RLS | Dados SaaS e isolamento por empresa |
| Cloudflare Workers (fase posterior) | API pública de integração, rate limiting, validação de payloads e tarefas assíncronas quando houver necessidade comprovada |

Não usar Vercel como dependência desta arquitetura. Não duplicar os dados transacionais no Cloudflare D1 nesta fase.

## Fronteira de segurança

- Nunca embutir `service_role`, secret keys, tokens administrativos ou credenciais de banco no renderer, preload, instalador ou repositório.
- O Electron deve enviar o JWT do usuário autenticado; o backend deve validar identidade e deixar o PostgreSQL aplicar RLS.
- O segredo publishable/anon pode ser usado como identificador público do projeto, mas não substitui autenticação nem autorização.
- Persistir refresh token somente no processo principal, protegido por Electron `safeStorage`; renderer recebe apenas estado de sessão mínimo.
- Expor operações de autenticação por IPC com canais allowlisted, validação de argumentos e respostas tipadas. Nunca expor `ipcRenderer` genérico.
- Workers futuros devem guardar configurações em secrets/bindings e validar JWT. Não confiar em `company_id`, `branch_id` ou `terminal_id` enviados pelo cliente sem conferir vínculo e permissões.

## Contrato de sincronização local

A fila deve ser persistida no mesmo SQLite que registra a operação local. O evento e a alteração de negócio devem ser gravados na mesma transação SQLite.

Campos mínimos recomendados para cada evento:
- `id`: UUID estável gerado no terminal.
- `company_id`, `branch_id`, `terminal_id`: contexto atribuído após vínculo do terminal.
- `entity_type`, `entity_id`, `operation`: agregado e ação.
- `schema_version`: versão do contrato do evento.
- `payload_json`: conteúdo mínimo necessário, sem segredos.
- `occurred_at`: instante local UTC.
- `status`: pending, processing, synced ou failed.
- `attempt_count`, `next_attempt_at`, `last_error`.
- `created_at`, `synced_at`.

Requisitos:
1. Entrega pelo menos uma vez; deduplicação no servidor por `client_event_id`.
2. Backoff exponencial com jitter e limite de lote.
3. Retomar automaticamente após reconexão e reinício do aplicativo.
4. Não marcar evento como sincronizado antes da confirmação do servidor.
5. Eventos financeiros e fiscais são imutáveis; correções geram eventos compensatórios. Não aplicar last-write-wins nesses agregados.
6. Conflitos de catálogo/estoque exigem política por entidade e auditoria.
7. Imagens, XMLs grandes e arquivos binários não devem entrar no payload da outbox.

## Migração SQLite

A migração deve ser aditiva e versionada. Fazer backup consistente antes da primeira alteração. Registros preexistentes permanecem locais e sem empresa atribuída até o onboarding explícito; nunca inferir ou associar dados antigos automaticamente a um tenant.

Não ativar sincronização de vendas, estoque, caixa ou documentos fiscais antes de:
- confirmar o vínculo da empresa/filial/terminal;
- verificar RLS para cada tabela e RPC;
- validar idempotência e reprocessamento;
- testar isolamento entre dois tenants;
- testar recuperação offline e revogação de terminal.

## Cloudflare Workers

Workers é uma camada opcional de API, não um requisito para compilar ou executar o Electron. Implementar quando houver endpoint que precise de rate limiting, validação centralizada, integração externa ou processamento assíncrono. O Worker deve encaminhar o JWT do usuário ou validar o token antes de qualquer ação. Preferir chamadas com contexto de usuário e RLS; operações privilegiadas ficam em funções server-side específicas, com autorização explícita e segredos somente no ambiente do Worker.

Não publicar Worker sem:
- definir domínio e política CORS exata;
- definir endpoints e contratos versionados;
- configurar secrets fora do repositório;
- aplicar rate limiting e limites de payload;
- logs sem tokens, dados pessoais ou conteúdo financeiro;
- testes de autorização e tenant isolation.

## Sequência de implementação

1. Instalar e fixar `@supabase/supabase-js` no ambiente local e atualizar lockfile com npm.
2. Implementar Auth no Electron main usando `safeStorage`.
3. Criar contexto de empresa/filial/terminal e onboarding explícito.
4. Implementar migração SQLite e outbox transacional.
5. Implementar sincronização incremental autenticada com Supabase e RLS.
6. Testar build, typecheck, fluxo offline, duplicidade, conflitos, revogação e isolamento.
7. Só então decidir quais endpoints justificam Cloudflare Workers e publicar em ambiente de homologação.

## Critério de conclusão

A integração não é considerada concluída por criar tabelas, arquivos ou publicar um Worker de health check. É concluída somente após testes executados no Electron real, incluindo persistência local, sincronização, isolamento multi-tenant e recuperação offline.
