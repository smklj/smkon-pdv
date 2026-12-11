# Integração Supabase — SMKON PDV

## Projeto
- Nome: `smkon-pdv-prod`
- Ref: `xupnslgygooozxfslaau`
- Região: `sa-east-1` (São Paulo)
- PostgreSQL: 17
- Estado observado na auditoria de 11/12/2026: `INACTIVE` (pausado). Enquanto permanecer inativo, não é possível confirmar por consulta ao banco o estado atual das tabelas, políticas ou migrations. Os itens abaixo descrevem o desenho e os arquivos versionados no repositório, não uma verificação em tempo real.

## Limites da arquitetura
- SQLite continua sendo a fonte operacional das vendas, estoque, caixa, documentos fiscais e histórico detalhado.
- Supabase é a camada SaaS: identidade, empresas, membros, filiais, terminais, licenças, assinaturas, auditoria e recepção de eventos de sincronização.
- Uma venda local nunca deve depender da internet.
- Fluxo pretendido: transação SQLite -> outbox durável -> envio autenticado -> confirmação idempotente -> marcação local como sincronizada.
- Não enviar certificados, chaves privadas fiscais, segredos de meios de pagamento ou backups integrais do banco local.

## Schema versionado
A migration `20261204170000` define:
- `companies`, `company_memberships`, `branches` e `terminals` para tenancy e vínculo de instalações.
- `licenses` e `company_subscriptions` para direitos de uso e cobrança, com acesso privilegiado server-side.
- `sync_events` para recepção append-only de eventos idempotentes por empresa.
- `company_audit_logs` para auditoria SaaS.
- Funções auxiliares no schema privado e RPC autenticada de bootstrap.

A aplicação efetiva e o estado atual dessas estruturas precisam ser confirmados após o projeto voltar a `ACTIVE_HEALTHY`. Não restaurar o projeto automaticamente sem autorização do responsável.

## Segurança
- A autorização entre empresas deve depender de `auth.uid()`, membership e RLS; nunca de metadados editáveis pelo usuário.
- Chaves secret/service-role não podem estar no Electron, preload, renderer ou variáveis Vite.
- O aplicativo desktop usa apenas publishable key e sessão do usuário.
- Licenças, cobrança e webhooks privilegiados devem permanecer em funções server-side.
- Não vincular registros locais antigos a uma empresa sem confirmação explícita do proprietário.

## Implementação no repositório
- O módulo `electron/cloud-auth.ts` executa autenticação no processo principal e persiste tokens com Electron `safeStorage`.
- O preload expõe operações tipadas por IPC; o renderer não recebe refresh token.
- SQLite possui estruturas aditivas `sync_context` e `sync_outbox`, primitivas de fila e retry.
- Há dispatcher periódico e envio autenticado para `sync_events`; o envio atual percorre os eventos individualmente, não deve ser descrito como batch transacional.
- Eventos de venda, compra, estoque, caixa e pagamento de parcela já existem; agora produtos, clientes, fornecedores e documentos fiscais também enfileiram snapshots dentro da transação SQLite.
- A sincronização de despesas avulsas não está implementada porque o banco atual não possui entidade/tabela independente de despesas; a visão financeira atual deriva pagamentos de parcelas de compras.
- Foi adicionado teste automatizado para validar os produtores de produto/cliente/fornecedor e garantir que uma gravação de produto com SKU duplicado não deixe evento órfão na outbox. O teste ainda aguarda execução no CI Windows.
- Não há sincronização bidirecional completa nem política de conflito por entidade validada.
- A autenticação SaaS é separada do PIN local do PDV.
- O módulo de autenticação foi ajustado para permitir nova tentativa de restauração de sessão depois de uma falha transitória/offline. A validação automatizada ainda precisa ser executada no CI.

## Bloqueios antes de produção
1. Atualizar e commitar `package-lock.json` junto com `package.json`; atualmente a dependência Supabase está no manifesto, mas não no lockfile.
2. Reativar o projeto Supabase de forma autorizada e verificar migrations, RLS, grants e exposição da Data API.
3. Validar login, registro, recuperação de senha, bootstrap de empresa/filial/terminal e revogação.
4. Completar produtores da outbox dentro das transações locais e testar rollback.
5. Versionar payloads, implementar cursor de download e reconciliação, e definir conflitos por entidade.
6. Testar duplicidade, falha de rede, retomada offline, concorrência e isolamento multi-tenant.
7. Implementar validação server-side de licença e cobrança antes de comercializar planos SaaS.

## Regra operacional
Cloud sync só pode ser habilitado para lojas reais depois de testes ponta a ponta e vínculo explícito de empresa/filial/terminal. O PDV deve continuar vendendo localmente se o serviço remoto estiver indisponível.
