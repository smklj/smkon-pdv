# SMKON PDV — plano de conclusão SaaS

Atualizado em 11/12/2026. Este documento separa o que está versionado na branch do que foi verificado em execução. A branch ainda não foi integrada à main.

## Etapa 1 — Fundação e ambiente

**Implementado**
- A branch `feat/supabase-saas-foundation` contém migration, tipos e documentação para o schema multi-tenant.
- A migration define oito tabelas SaaS e políticas RLS; o estado atual no banco não pôde ser revalidado porque o projeto `smkon-pdv-prod` foi encontrado como `INACTIVE` na auditoria de 11/12/2026.
- Dependência `@supabase/supabase-js` adicionada ao `package.json`.
- Arquitetura preserva SQLite como banco operacional local; Supabase é identidade e backend SaaS.
- Cloudflare foi auditado. O Worker existente `smkon` não será sobrescrito.

**Pendente**
- O `package-lock.json` agora contém `@supabase/supabase-js` e seus metadados de dependência; a correspondência entre dependências do manifesto e lockfile foi conferida estaticamente.
- Workflow Windows #3 aprovado: `npm ci`, typecheck, build e teste automatizado de outbox passaram em 11/12/2026.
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
- Produtos (criar/editar/ativar/desativar), clientes e fornecedores agora enfileiram snapshots na mesma transação SQLite da gravação.
- Emissão/atualização e cancelamento de documento fiscal agora também enfileiram evento na mesma transação; XML fiscal pode aumentar o payload e precisa ser monitorado no uso real.
- Não existe atualmente uma entidade/tabela independente de despesas no SQLite; a visão de despesas deriva dos pagamentos de parcelas de compras. Não criar produtor fictício: se o produto passar a permitir despesas avulsas, implementar entidade e evento próprios.
- Teste de regressão SQLite aprovado no CI Windows: produtos, clientes e fornecedores geram eventos; falha por SKU duplicado não deixa evento órfão.
- Revisar todos os demais produtores com testes reais de transação/rollback.
- Definir payloads versionados e estratégia de conflito por entidade.
- Manter dados financeiros e fiscais append-only; correções devem gerar eventos compensatórios.
- Implementar cursor de download e reconciliação do estado remoto.
- Testar duplicidade, falha de rede, retomada offline, concorrência e isolamento entre empresas.

A fila e o dispatcher não significam sincronização comercial completa: parte dos produtores já existe, mas a cobertura ainda é incompleta e o envio atual percorre eventos individualmente.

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
npm ci
npm run typecheck
npm run build
npm test
```

Se o typecheck/build passarem, executar o PDV em modo de desenvolvimento e validar o fluxo local antes de qualquer release. Não usar `npm audit fix --force`: a saída anterior indicou mudanças breaking no electron-builder.

## Critério de conclusão

As quatro etapas só podem ser marcadas como concluídas depois de: lockfile reproduzível, autenticação e bootstrap testados, eventos comerciais gravados atomicamente na outbox, sincronização bidirecional testada, licenciamento validado no servidor, isolamento entre tenants comprovado e instalador testado. Nenhuma migração ou sincronização automática deve atribuir dados antigos a uma empresa sem vínculo explícito.


## Sincronização de retorno — 11/12/2026
- Implementada busca incremental de eventos remotos por empresa/filial, ordenada por `server_received_at,id`, com cursor persistido no SQLite.
- Eventos recebidos são gravados em `sync_inbox` com ID remoto único; página e cursor são persistidos atomicamente.
- A gravação revalida o tenant atual para impedir que uma troca de vínculo durante a requisição grave eventos no contexto errado.
- Expostos no processo principal/preload os métodos de leitura da inbox e suas estatísticas.
- A inbox não aplica eventos automaticamente nas tabelas de domínio. Reconciliação visual e política de conflito por agregado continuam pendentes porque a tabela remota atual é um log de eventos aceitos, não uma projeção canônica do estado de produtos, vendas, estoque, caixa ou documentos fiscais.
- Teste automatizado cobre deduplicação, persistência do cursor, leitura da inbox e rejeição de página fora do tenant.
- CI Windows está executando para validar typecheck, build e testes; não declarar aprovado até o resultado final.


## Gestão de usuários (dezembro de 2026)
- Cadastro e edição de usuários locais com perfil administrador ou operador.
- Permissões adicionais por módulo para operadores: produtos, estoque, fornecedores, compras, financeiro, relatórios e fiscal avançado.
- Autorização conferida no processo principal do Electron por canal IPC; ocultar itens de navegação é apenas uma camada de interface.
- Registro do último acesso, redefinição de PIN, ativação/inativação e auditoria de alterações.
- PIN continua armazenado com scrypt e salt individual; PINs duplicados são rejeitados.
- Migração SQLite aditiva para permissões e último acesso; usuários existentes permanecem com as permissões padrão atuais.
- A desativação do último administrador ativo e o rebaixamento do último administrador ativo são bloqueados.
- Testes automatizados cobrem permissões persistidas, último acesso, inativação e proteção do administrador principal.
