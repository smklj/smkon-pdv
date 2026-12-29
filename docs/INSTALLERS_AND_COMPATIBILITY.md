# Instaladores, Compatibilidade e Distribuição — SMKON PDV

## 1. Pacotes Oficiais Gerados (`release/`)
1. **Instalador Windows Legado (Windows 7, 8 e 8.1):**
   - Arquivo: `release/SMKON-PDV-Windows-7-8-8.1-Setup.exe` (x64) ou `release/SMKON-PDV-Windows-7-8-8.1-32bit-Setup.exe` (ia32 via `npm run dist:win:legacy32`).
   - Runtime: Electron `22.3.27` + `better-sqlite3@9.6.0` (última linha oficial do Electron com suporte a Windows 7/8/8.1).
   - Script de build: `npm run dist:win:legacy` (`scripts/build-legacy.mjs`).
2. **Instalador Windows Moderno (Windows 10 e 11):**
   - Arquivo: `release/SMKON-PDV-Windows-10-11-Setup.exe`
   - Runtime: Electron `33` + `better-sqlite3@11.8.1`.
   - Script de build: `npm run dist:win` (`electron-builder --win nsis`).
3. **Integridade:** Checksums SHA-256 registrados em `release/SHA256SUMS.txt`.

## 2. Requisitos Mínimos
- **Processador:** Dual-core 1.6 GHz ou superior (x64).
- **Memória RAM:** 2 GB (recomendado 4 GB).
- **Espaço em disco:** 350 MB livres para instalação + espaço para banco SQLite e backups.
- **Sistema Operacional:** Windows 7 SP1 / 8 / 8.1 (usar instalador legado) ou Windows 10 / 11 (usar instalador moderno).

## 3. Backup, Restauração e Atualização
- Os dados ficam armazenados no diretório `userData` do Windows (`%APPDATA%\smkon-pdv`), separados da pasta do executável.
- Atualizações e reinstalações **preservam integralmente** o banco SQLite e as configurações.
- Recomenda-se utilizar a função **Backup do Banco** no painel administrativo antes de atualizações maiores.
