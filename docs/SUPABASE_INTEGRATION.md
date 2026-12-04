# Supabase integration — SMKON PDV

## Project
- Supabase project: `smkon-pdv-prod`
- Ref: `xupnslgygooozxfslaau`
- Region: `sa-east-1` (São Paulo)
- PostgreSQL: 17

## Architecture boundaries
- SQLite remains the operational source of truth for POS transactions, inventory, cash sessions, fiscal documents and detailed sale history.
- Supabase stores SaaS identity and tenancy: companies, memberships, branches, terminal registrations, licenses, subscriptions, audit metadata and idempotent sync events.
- Offline-first workflow: local transaction -> durable SQLite outbox -> authenticated batch upload -> server acknowledgement -> mark event synced.
- Never require cloud connectivity to complete a local sale.
- Do not upload certificate files, fiscal private keys, payment provider secrets, or full local database backups.

## Schema (migration 20261204170000)
- `companies`: tenant boundary.
- `company_memberships`: user-to-company relationship and RBAC role.
- `branches`: company branches with composite company/id uniqueness.
- `terminals`: branch-bound installation identity and revocation state.
- `licenses`, `company_subscriptions`: billing/entitlements; intentionally service-role-only.
- `sync_events`: append-only idempotent event intake keyed by (company_id, client_event_id).
- `company_audit_logs`: SaaS-level audit trail.
- `private.has_company_role`: RLS helper.
- `create_company_with_owner`: authenticated bootstrap RPC; creates company, owner membership and initial branch atomically.

## Security
- RLS enabled on every public table in this migration.
- Billing tables have no authenticated policies and no authenticated grants.
- Company membership checks use `auth.uid()`; user-editable user metadata is not used for authorization.
- Privileged implementation functions live in the non-exposed `private` schema; public RPC is SECURITY INVOKER.
- Do not put Supabase secret/service-role keys in Electron renderer, preload, packaged app, or Vite environment variables.
- Electron client must use only a publishable key and user session. All license writes and payment webhooks belong in Edge Functions/server-side code.
- New Supabase projects created after the Data API exposure change may require explicit Data API schema exposure. Verify the project's Data API settings before enabling client requests; RLS remains mandatory.

## Current implementation status
- Cloud schema and RLS foundation applied and checked in Supabase.
- The repository's SQLite schema is unchanged.
- The Electron runtime has not yet been wired to Supabase Auth or the outbox. Do not claim cloud sync is live until the desktop client, token persistence, outbox dispatcher, conflict rules, and end-to-end tests are implemented.
- Do not create a tenant for a real store until the owner account is authenticated and the legal/trade name and branch details are confirmed.

## Next integration increments
1. Add Supabase JS SDK as a pinned dependency and update lockfile using npm.
2. Add encrypted session persistence using Electron `safeStorage`, with renderer access only through validated IPC.
3. Add additive SQLite migrations for `company_id`, `branch_id`, `terminal_id`, `installation_id`, and an outbox table. Back up before migration; preserve existing records as unassigned until an explicit tenant binding.
4. Implement idempotent event enqueue in the same SQLite transaction as local writes.
5. Upload batches with user JWT and publishable key; enforce RLS and branch/terminal ownership server-side.
6. Define conflict resolution per entity. Financial/fiscal records should be append-only or compensating events, never last-write-wins.
7. Add integration tests for tenant isolation, duplicate delivery, retry, offline recovery, terminal revocation and license expiry.
8. Only then enable production sync for real stores.
