# SMKON PDV — v2.8.3

Aplicação desktop de ponto de venda para varejo, construída com Electron, React, TypeScript e SQLite local.

## Novidades da versão 1.6.0 — operadores e permissões
- Configuração inicial obrigatória de um administrador, caso o banco ainda não tenha usuários.
- Tela de acesso por PIN.
- PIN numérico de 6 a 12 dígitos, armazenado como hash derivado com scrypt e salt aleatório individual.
- Comparação de hash em tempo constante.
- PINs não podem ser duplicados entre usuários cadastrados.
- Limite de tentativas: após cinco falhas consecutivas, o login naquela janela do aplicativo é bloqueado por 60 segundos (o bloqueio temporário não é persistido após reiniciar o app).
- Perfis Administrador e Operador de caixa.
- Administrador pode criar usuários, redefinir PIN e inativar/reativar operadores.
- Ações de autenticação e administração de usuários registradas na auditoria; inativar um usuário revoga suas sessões e redefinir PIN revoga as demais sessões abertas desse usuário.
- Permissões verificadas no processo principal do Electron, em cada chamada IPC protegida — não apenas escondidas na interface.
- Sessões são mantidas apenas em memória durante a execução; ao fechar/reiniciar o aplicativo, será necessário entrar novamente.

### Matriz de permissões

| Recurso | Administrador | Operador |
|---|---:|---:|
| Frente de caixa e registrar venda | Sim | Sim |
| Consultar vendas e imprimir comprovante | Sim | Sim |
| Abrir/fechar caixa e sangria/suprimento | Sim | Sim |
| Cadastro/edição de produtos | Sim | Não |
| Ajustes de estoque | Sim | Não |
| Cancelar vendas | Sim | Não |
| Clientes e fornecedores (consulta) | Sim | Sim |
| Gerenciar operadores e PINs | Sim | Não |
| Relatórios financeiros detalhados | Sim | Não |
| Backup e restauração | Sim | Não |

> Desde as versões 2.8.x também existe o papel **Gerente de Unidade** (`manager`) e permissões finas por operador aplicadas no processo principal do Electron (`electron/platform/rbac.ts`). A tabela acima descreve a matriz original de dois papéis; consulte a tela **Operadores** para o conjunto efetivo de permissões de cada usuário.

## Novidades da versão 1.7.0 — identidade visual e fechamento de caixa
- Aplicação das artes oficiais fornecidas para a marca SMKON: logo principal, símbolo, ícone do aplicativo e favicon.
- Tela de autenticação e menu lateral passam a exibir a identidade SMKON em vez do monograma provisório.
- Ícone quadrado da marca aplicado ao executável Windows e aos elementos visuais do instalador NSIS.
- Vendas passam a registrar o operador autenticado e o caixa aberto ao qual pertencem.
- Histórico de vendas identifica o operador responsável; o comprovante não fiscal também exibe essa informação.
- Abertura, sangrias, suprimentos e fechamento de caixa registram o operador responsável.
- Conferência de caixa passa a somar somente pagamentos em dinheiro vinculados à sessão de caixa específica, evitando misturar sessões distintas.
- Fechamento calcula e grava o valor esperado e a diferença entre o valor contado e o esperado, apresentando a divergência ao operador (diferença positiva = sobra; negativa = falta).
- O backend também bloqueia a gravação de vendas sem uma sessão de caixa aberta; a regra não depende apenas da interface.
- Migração aditiva preserva os bancos locais existentes e mantém os registros antigos sem atribuição retroativa de operador/sessão.

### Observação sobre os arquivos da marca
O pacote de logos informa que as imagens foram recortadas e ampliadas de uma prancha JPEG, e que as versões transparentes são extrações aproximadas. Os arquivos foram usados como identidade visual de interface; para materiais institucionais de alta resolução, prefira receber o master vetorial SVG/PDF/AI ou revisar a reconstrução vetorial.

## Recursos anteriores
- Catálogo de produtos com edição, inativação e variações simples de tamanho/modelo e cor.
- Frente de caixa, pagamentos simples e divididos.
- Histórico de vendas, cancelamento com motivo e comprovante não fiscal.
- Estoque com entradas, saídas e ajustes auditados.
- Cadastro de clientes e fornecedores.
- Abertura/fechamento de caixa, sangria e suprimento.
- Relatórios operacionais.
- Exportação e restauração de backup SQLite com verificação e cópia de segurança prévia.
- SQLite local em modo WAL, transações e isolamento de contexto do Electron.

## Limitações importantes
- O código já inclui emissão/cancelamento/contingência de NFC-e (Modelo 65), PIX estático e dinâmico (Mercado Pago/Asaas), maquininha Mercado Pago Point, sincronização Supabase (outbox + RLS) e licenciamento Ed25519. **A homologação em SEFAZ, a captura real em maquininha, a impressão em hardware térmico/balança e a sincronização em nuvem de produção dependem de credenciais, secrets e testes no ambiente do cliente** — não são garantidas apenas pelo build local.
- O comprovante padrão continua sendo **não fiscal**; a NFC-e e o DANFE são fluxos separados, sujeitos à configuração fiscal do emitente.
- A nuvem é opcional: nenhuma venda depende de internet. O SQLite local é a fonte de verdade operacional; a fila outbox só marca um evento como sincronizado após confirmação do servidor.
- O PIN protege o acesso local do aplicativo; não substitui criptografia de disco, controles do Windows ou segurança física do terminal.
- Um operador autorizado pode executar operações de caixa; o estabelecimento deve manter políticas próprias de conferência e supervisão.
- Os instaladores não são assinados com certificado Authenticode nesta etapa; o Windows SmartScreen pode exibir aviso de origem desconhecida.
- Sempre valide o fluxo em um Windows real (incluindo o build legado Win7/8/8.1, quando aplicável) antes da distribuição comercial.

## Requisitos
- Windows 10/11 64-bit
- Node.js 20 LTS ou superior
- npm

## Desenvolvimento
```bash
npm install
npm run dev
```

## Verificação e instalador Windows
```bash
npm run typecheck
npm run build
npm run dist:win
```
O instalador será gerado em `release/`.

## Banco de dados e primeiro acesso
O arquivo `smkon-pdv.sqlite` fica no diretório de dados do usuário do Electron. No primeiro início, crie o administrador com nome e PIN. Depois, use a tela **Operadores** para cadastrar os demais acessos. Guarde os PINs com segurança e mantenha backups externos.


## v1.8.0 — Compras e entrada de mercadorias
- Registro de compras vinculadas a fornecedores e operadores.
- Compra com múltiplos itens, quantidades e custos unitários.
- Recebimento transacional: atualiza estoque, custo médio ponderado, movimentação de estoque e auditoria.
- Histórico local de compras recebidas.
- Acesso ao módulo restrito ao administrador.
- Esta versão registra entrada de mercadorias; não inclui contas a pagar, conciliação bancária ou integração fiscal de documentos de compra.


## v1.9.0 — Financeiro de fornecedores / contas a pagar
- Cada compra recebida cria automaticamente uma conta a pagar com vencimento informado.
- Pagamentos parciais ou totais, com forma e data do pagamento.
- Saldo em aberto e status (em aberto, parcial, quitada), com sinalização de vencidas.
- Histórico de pagamentos por conta e trilha de auditoria.
- Migração aditiva: compras anteriores recebem título em aberto com vencimento na data de registro.
- Acesso restrito ao administrador. Não há integração bancária, conciliação automática ou emissão fiscal nesta versão.


## v2.0.0 — Fluxo financeiro consolidado
- Painel de fluxo financeiro com filtro por período.
- Consolida entradas de vendas concluídas e saídas de pagamentos a fornecedores.
- Exibe resultado líquido do período, saldo total de contas a pagar e detalhamento diário.
- Relatório acessível somente ao administrador.
- O relatório representa recebimentos registrados no PDV e pagamentos efetivamente registrados de compras; não substitui conciliação bancária, DRE contábil ou escrituração fiscal.


## v2.1.0 — Compras e fornecedores

- Cadastro de fornecedores em formulário integrado, com razão social/nome, documento, telefone e e-mail.
- Registro de compras em modal dedicado, com seleção de fornecedor, vencimento, múltiplos produtos, quantidades e custos unitários.
- Cálculo em tempo real do total por item e do total geral da compra.
- Validação de quantidade, custo, vencimento e duplicidade de produtos antes do envio.
- Confirmação de recebimento mantém o fluxo transacional existente: atualiza estoque, custo médio ponderado, movimentações e conta a pagar.


## v2.2.0 — Parcelamento de contas a pagar

- Compras podem gerar de 1 a 36 parcelas, com primeiro vencimento configurável e vencimentos mensais subsequentes.
- O valor total é distribuído em centavos, garantindo que a soma das parcelas seja exatamente igual ao total da compra.
- Cada parcela possui vencimento, valor, saldo, status e histórico de pagamentos próprios.
- Pagamentos parciais são registrados individualmente por parcela; o sistema impede pagar acima do saldo da parcela.
- O título agregado da compra mantém o total pago e o status consolidado para compatibilidade com o financeiro.
- Migração aditiva cria uma parcela única para contas antigas, preservando seus valores e histórico de pagamentos.
- Formulário de compra exibe a previsão das parcelas antes de confirmar; pagamento de parcela possui formulário próprio.

## v2.3.0 — Relatórios gerenciais

- Relatório por intervalo de datas com faturamento, quantidade de vendas, ticket médio e unidades vendidas.
- Ranking dos 10 produtos mais vendidos, com quantidade e faturamento.
- Faturamento diário e consolidação por forma de pagamento.
- Alerta de produtos ativos com estoque igual ou inferior a 5 unidades.
- Estimativa de custo, lucro bruto e margem usando o custo atualmente cadastrado no produto.
- Exportação dos dados do relatório para CSV compatível com Excel.
- Consulta protegida por permissão de administrador e executada no SQLite local.

**Limitação importante:** o lucro/margem é uma estimativa baseada no custo atual do cadastro, não no custo histórico da data da venda. O relatório não é DRE contábil nem substitui escrituração fiscal.

## v2.4.0 — Custo histórico e rentabilidade

- Cada novo item vendido grava o custo unitário vigente no momento da venda.
- Migração aditiva cria `sale_items.unit_cost` em bancos existentes.
- Vendas antigas permanecem com custo histórico nulo, pois o custo passado não pode ser reconstruído com segurança a partir do cadastro atual.
- Relatórios calculam custo, lucro bruto e margem somente para itens com custo histórico conhecido.
- Ranking de produtos inclui custo histórico, lucro histórico e margem; margem é marcada como indisponível quando há itens sem custo histórico.
- CSV inclui cobertura do custo histórico e rentabilidade por produto.

**Limitação:** vendas anteriores à v2.4.0 não recebem custo histórico inventado. Lucro/margem são indicadores gerenciais por item e não substituem DRE contábil.

## v2.7.0 — Gestão inteligente de estoque

- Painel de estoque calcula giro dos últimos 30 dias, média diária e cobertura estimada em dias.
- Sugestão de reposição calcula a quantidade necessária para alcançar 14 dias de cobertura, considerando o ritmo recente de vendas.
- Identifica produtos com estoque positivo e nenhuma venda nos últimos 30 dias.
- Histórico de custo de compra por produto: fornecedor e data da última compra, último custo, menor custo e maior custo observados nas compras recebidas.
- Consulta usa vendas concluídas e compras recebidas, preservando o funcionamento local/offline.

**Limitações:** a sugestão é uma estimativa simples e não considera sazonalidade, prazo de entrega, estoque de segurança configurável ou pedidos em trânsito. Produtos sem vendas nos últimos 30 dias são sinalizados como possíveis parados, não automaticamente classificados como obsoletos.


## v2.7.0 — operação de leitura, etiquetas e atualização visual

- Leitura por scanner com prioridade para correspondência exata de código de barras ou SKU.
- Evita adicionar automaticamente o primeiro resultado de uma busca parcial quando existem vários resultados.
- Limpa o campo de busca após uma leitura válida e informa códigos ambíguos ou sem correspondência.
- Impressão de etiquetas de identificação e preço com quantidade configurável (1 a 200), usando a janela de impressão do sistema.
- A impressão de etiquetas inclui nome, variação, preço, SKU e código digitado em texto. Não gera simbologia gráfica de código de barras nesta versão.
- Comprovante de venda mantém impressão térmica em layout compacto e permite escolher a impressora pela janela nativa do Electron.
- Interface atualizada para tema claro, com hierarquia visual, espaçamento, contraste, navegação, tabelas, formulários e estados de interação revisados.


## v2.7.0 — códigos de barras e impressão térmica

- Etiquetas passam a gerar código de barras gráfico no padrão CODE128, usando o código de barras cadastrado ou, na ausência dele, o SKU do produto.
- A geração utiliza JsBarcode; o scanner deve ser compatível com CODE128 e o código precisa ter sido impresso com contraste e escala adequados.
- Nova tela administrativa **Configurações de impressão** lista as impressoras reconhecidas pelo Windows.
- Preferências persistidas localmente em `printer-settings.json` dentro da pasta de dados do aplicativo: impressora selecionada, largura 58/80 mm e modo de impressão direta.
- Comprovantes respeitam a largura selecionada e podem ser enviados diretamente à impressora configurada.
- Se a impressão silenciosa falhar, o PDV tenta novamente abrindo a janela nativa do sistema.
- A seleção e a impressão de etiquetas continuam usando a janela nativa do sistema para permitir ajuste fino de mídia/escala por modelo de impressora.
- Não há corte automático garantido: o corte depende do driver e das capacidades/configurações do equipamento.

### Dependências e instalação

A nova versão adiciona `jsbarcode` e `@types/jsbarcode`. Execute `npm install` antes do build.


## v2.8.1 — Correções de empacotamento e identidade visual

- Marca SMKON renderizada como SVG inline na configuração inicial e na sidebar, eliminando dependência de caminhos absolutos sob `file://`.
- Favicon resolvido por caminho relativo ao pacote.
- Menu nativo padrão do Electron removido.
- DevTools desabilitadas em produção e mantidas no ambiente de desenvolvimento.
- Janela principal com título padronizado, mínimo de 1280 × 720 e abertura maximizada.
- Ícone-fonte vetorial em `build/icon.svg`; o script `npm run icons:generate` gera PNG transparente 1024 × 1024 e ICO multi-resolução (16, 24, 32, 48, 64, 128 e 256 px).
- O workflow Windows gera os ícones antes de executar o typecheck e o empacotamento NSIS.

Para gerar os ícones localmente, instale Pillow com `python -m pip install Pillow` e execute `npm run icons:generate`.


## v2.8.2 — Identidade visual oficial

- Aplicadas a logo principal e o símbolo oficiais enviados para o projeto.
- O ícone do aplicativo Windows é gerado diretamente da arte oficial em múltiplas resoluções.
- O favicon utiliza a arte oficial do aplicativo.

## v2.8.3 — Auditoria de qualidade, acessibilidade e segurança

- **Modais acessíveis:** componente reutilizável `ModalBackdrop` com `role="dialog"`, `aria-modal`, foco inicial, contenção de foco (Tab), fechamento por Esc e clique no fundo; aplicado aos modais do PDV, configurações, etiquetas, módulos administrativos e universais.
- **Confirmações in-app:** substituição de `window.confirm` por `ConfirmModal` em backup, liberação de mesa e etiquetas.
- **Formulários:** botões de envio bloqueados durante operações (`busy`), mensagens de erro inline e validação de PIN (6 a 12 dígitos) e de limites em centavos.
- **Dinheiro em centavos:** abertura/fechamento de caixa e limites de crédito usam `toCents`/`fromCents`; arredondamento explícito e soma consistente entre parcelas/pagamentos.
- **Leitor de código de barras:** suporte a multiplicidade (`2*SKU`, `2xSKU`, `1,5*CODIGO`), `AudioContext` compartilhado no beep e intervalo máximo ajustável para leitores HID mais lentos.
- **Fiscal e pagamentos:** justificativa de cancelamento validada (mínimo 15 caracteres), status de outbox/entidade/operação traduzidos em pt-BR, tratamento de erros nos handlers de nuvem e tokens de tema nos avisos fiscais.
- **Ponto de venda:** cancelamento de pedido pendente na maquininha Point ao fechar o modal; Enter fecha a venda concluída sem interferir nos botões de NFC-e/DANFE; atualização da segunda tela do cliente sem recarregar a página a cada item; versão exibida a partir do `package.json`; indicador de conexão reflete o estado real de rede.
- **Etiquetas e impressão:** regras `@media print` escopadas em `body.printing-labels`; botão de imprimir etiquetas do produto usa o fluxo dedicado; workspace responsivo em telas menores; CSS de rodapé do carrinho separado em opções roláveis + resumo fixo.
- **Identidade e empacotamento:** favicon PNG 64×64 gerado a partir da arte oficial (`scripts/generate_icon.py`); assets não referenciados removidos de `public/branding/`; script de build legado e documentação padronizados como SMKON PDV.
- **Segurança/RBAC:** permissões efetivas e allowlists revisadas no processo principal; validação de caminhos e limites de importação nos handlers IPC; sessão mantida apenas em memória e segredos criptografados via `safeStorage`.
- **Documentação:** README, docs de instaladores/planos comerciais e workflow CI alinhados ao estado real do código.

## v2.8.3 - Nova identidade visual SMKON e Frente de Caixa Rápida

- **Marca oficial atualizada:** novos assets em `public/branding/` (monograma, logos horizontais/verticais, wordmark e versões monocromáticas) gerados a partir das 16 artes originais guardadas em `docs/branding/originals/`. Mapa completo imagem → uso em `docs/branding/README.md`.
- **Aplicação da marca:** sidebar (`BrandMark`), login/loading (logo vertical claro/escuro), ícone do executável/instalador/favicon (`scripts/generate_icon.py`), tela do cliente (`electron/main.ts`) e CSS de autenticação renovado.
- **Frente de Caixa Rápida em tela cheia:** novo componente `src/components/pos/PosFullscreen.tsx` + `src/styles/pos-fullscreen.css`, fiel aos mockups claro/escuro, com cabeçalho de status e relógio dourado, lançamento por descrição/código/grade, pré-visualização do produto, formas de pagamento (1)/(2) com QR PIX, total líquido/pago/troco e painel de itens.
- **Atalhos do caixa:** F1 desconto geral %, F2 nova venda, F3 pesquisa avançada, F4 alterar venda, F5 forma de pagamento, F6 excluir último item, F7/F8 cupom 80/58mm, F9 localizar venda, F10 cliente, F11 cancelar venda, Alt+F finalizar, Q quantidade, D descrição e P produtos.
- **Impressão sob demanda:** `sales:print-receipt` aceita largura opcional (58/80mm) para os atalhos F7/F8 sem alterar a configuração padrão da impressora.
- **Leitor de código de barras:** captura global movida para a Frente de Caixa em tela cheia, respeitando modais abertos e mantendo suporte a multiplicidade (`2*SKU`) e balança EAN-13.
