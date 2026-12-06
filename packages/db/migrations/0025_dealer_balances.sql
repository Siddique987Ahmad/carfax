-- A dealer's credit balance is the sum of their ledger (db/12, admin/18). security_invoker, so the
-- ledger's row security applies to whoever reads the view.
CREATE VIEW "dealer_balances" WITH (security_invoker = true) AS
  SELECT a.id AS dealer_account_id, coalesce(sum(l.change), 0)::int AS balance
  FROM dealer_accounts a LEFT JOIN dealer_credit_ledger l ON l.dealer_account_id = a.id
  GROUP BY a.id;
--> statement-breakpoint
-- The ledger is add-only for the app, like the audit log: a mistake is fixed by another row.
REVOKE UPDATE, DELETE, TRUNCATE ON dealer_credit_ledger FROM carfax_app;
