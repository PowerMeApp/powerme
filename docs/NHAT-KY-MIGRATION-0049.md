# T235 — migration 0049_multi-connectors

Base cc8dbc9. Main ends at 0046; PR 366 reserves 0047_site-status-events and PR 374
reserves 0048 (verified read-only with gh pr view). No prior migration is edited.

Physical guns have connector_no >=1, status events/remote commands >=0; commands also
allow null. Model count >=1 equals its JSON connector array length. Existing UNIQUE/FKs
and session/history constraints remain. The backend API alone limits models/guns to eight.
Migration changes constraints in one transaction; rollback needs a data audit before restoring
legacy two-gun constraints. Apply with the existing migration runner, never edit merged SQL.
