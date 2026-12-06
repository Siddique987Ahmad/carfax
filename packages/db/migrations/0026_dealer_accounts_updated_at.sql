-- Keeps dealer_accounts.updated_at current, like every other table with the column.
CREATE TRIGGER dealer_accounts_set_updated_at BEFORE UPDATE ON dealer_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
