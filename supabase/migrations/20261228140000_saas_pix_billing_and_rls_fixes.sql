-- SMKON PDV — Automated PIX SaaS Billing + RLS Security Fixes
-- 1) Allow any active company member (including cashiers) to read terminal status so revocation checks work
DROP POLICY IF EXISTS terminals_member_select ON public.terminals;
CREATE POLICY terminals_member_select ON public.terminals
  FOR SELECT TO authenticated
  USING (private.has_company_role(company_id));

-- 2) Harden sync_events insert policy: require an ACTIVE terminal belonging to the same company & branch
DROP POLICY IF EXISTS sync_events_member_insert ON public.sync_events;
CREATE POLICY sync_events_member_insert ON public.sync_events
  FOR INSERT TO authenticated
  WITH CHECK (
    private.has_company_role(company_id)
    AND EXISTS (
      SELECT 1 FROM public.terminals t
      WHERE t.id = sync_events.terminal_id
        AND t.company_id = sync_events.company_id
        AND t.branch_id = sync_events.branch_id
        AND t.status = 'active'
    )
  );

-- 3) PIX License Orders table (for instant bank PIX / Revolut 1-click -> Ed25519 SaaS license release)
CREATE TABLE IF NOT EXISTS public.pix_license_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  device_fingerprint text NOT NULL,
  customer_name text,
  customer_document text,
  customer_email text,
  plan text NOT NULL CHECK (plan IN ('monthly', 'lifetime')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  provider text NOT NULL CHECK (provider IN ('mercadopago', 'asaas', 'inter', 'efi', 'bank_pix')),
  provider_charge_id text NOT NULL,
  pix_copy_paste text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'refunded')),
  license_id text,
  signed_license_json jsonb,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_charge_id)
);

CREATE INDEX IF NOT EXISTS idx_pix_license_orders_fp_status
  ON public.pix_license_orders (device_fingerprint, status, created_at DESC);

ALTER TABLE public.pix_license_orders ENABLE ROW LEVEL SECURITY;

-- Service-role-only writes; desktop terminal polls its signed token via Edge Function
REVOKE ALL ON public.pix_license_orders FROM anon, authenticated;
