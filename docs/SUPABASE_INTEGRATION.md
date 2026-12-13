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
- A deduplicação usa `upsert` com conflito explicitamente limitado a `(company_id, client_event_id)`, conforme a constraint composta da migration. Outras violações de unicidade permanecem como falha e não confirmam o evento local.
- A validação de cada evento verifica campos obrigatórios, operação e timestamp antes do envio.
- Eventos de venda, compra, estoque, caixa e pagamento de parcela já existem; agora produtos, clientes, fornecedores e documentos fiscais também enfileiram snapshots dentro da transação SQLite.
- A sincronização de despesas avulsas não está implementada porque o banco atual não possui entidade/tabela independente de despesas; a visão financeira atual deriva pagamentos de parcelas de compras.
- Teste automatizado aprovado no CI Windows: produtores de produto/cliente/fornecedor e rollback de SKU duplicado sem evento órfão.
- Há agora uma etapa inicial de download incremental de `sync_events`, filtrada por empresa/filial e ordenada por `server_received_at,id`; o cursor é persistido por empresa/filial no SQLite.
- Os eventos recebidos são armazenados em `sync_inbox` com chave primária no ID remoto, evitando duplicação em reprocessamentos. A gravação da página e o avanço do cursor ocorrem na mesma transação local e o vínculo tenant é revalidado antes de persistir.
- A inbox é somente de recepção/auditoria nesta etapa. Ela não aplica payloads automaticamente em produtos, vendas, estoque, caixa ou documentos fiscais; não existe ainda projeção remota canônica nem regra de conflito por agregado.
- O preload expõe leitura da inbox e estatísticas para a futura tela de sincronização; a UI de revisão e as ações explícitas de reconciliação ainda precisam ser construídas.
- A sincronização bidirecional com aplicação de domínio e política de conflito por entidade ainda não está concluída.
- A autenticação SaaS é separada do PIN local do PDV.
- O módulo de autenticação foi ajustado para permitir nova tentativa de restauração de sessão depois de uma falha transitória/offline.
- O workflow Windows executa em pushes da branch e em pull requests para `main`, incluindo mudanças em código, migrations e testes.

## Bloqueios antes de produção
1. Manter `package-lock.json` sincronizado com `package.json`; a dependência Supabase já consta no lockfile e a CI executa `npm ci`.
2. Reativar o projeto Supabase de forma autorizada e verificar migrations, RLS, grants e exposição da Data API.
3. Validar login, registro, recuperação de senha, bootstrap de empresa/filial/terminal e revogação.
4. Completar a cobertura de produtores da outbox dentro das transações locais e ampliar testes de rollback para todos os agregados.
5. Versionar payloads, construir UI de revisão da inbox, definir reconciliação explícita e política de conflito por entidade antes de aplicar eventos ao domínio local.
6. Testar paginação em múltiplas páginas, timestamps iguais, duplicidade, falha de rede, retomada offline, concorrência e isolamento multi-tenant.
7. Implementar validação server-side de licença e cobrança antes de comercializar planos SaaS.

## Regra operacional
Cloud sync só pode ser habilitado para lojas reais depois de testes ponta a ponta e vínculo explícito de empresa/filial/terminal. O PDV deve continuar vendendo localmente se o serviço remoto estiver indisponível.


## Gestão de usuários (dezembro de 2026)
- Cadastro e edição de usuários locais com perfil administrador ou operador.
- Permissões adicionais por módulo para operadores: produtos, estoque, fornecedores, compras, financeiro, relatórios e fiscal avançado.
- Autorização conferida no processo principal do Electron por canal IPC; ocultar itens de navegação é apenas uma camada de interface.
- Registro do último acesso, redefinição de PIN, ativação/inativação e auditoria de alterações.
- PIN continua armazenado com scrypt e salt individual; PINs duplicados são rejeitados.
- Migração SQLite aditiva para permissões e último acesso; usuários existentes permanecem com as permissões padrão atuais.
- A desativação do último administrador ativo e o rebaixamento do último administrador ativo são bloqueados.
- Testes automatizados cobrem permissões persistidas, último acesso, inativação e proteção do administrador principal.
