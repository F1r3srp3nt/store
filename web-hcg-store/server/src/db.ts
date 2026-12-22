import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Local HCG Store state. It holds NO user accounts or roles: people are identified only by the
 * HCG Connect subject (`sub`). Purchases and payment events are the Store's own responsibility;
 * entitlements belong to HCG (see entitlements.ts) — the `test_entitlements` table exists only
 * for the test-mode ledger.
 */
const MIGRATIONS: string[] = [
  `CREATE TABLE sessions (
     id_hash TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     email TEXT,
     name TEXT,
     refresh_token TEXT,
     access_token TEXT,
     access_expires_at INTEGER NOT NULL,
     central_checked_at INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     ended_at INTEGER,
     ended_reason TEXT
   );
   CREATE INDEX sessions_sub ON sessions(sub);
   CREATE TABLE login_attempts (
     state TEXT PRIMARY KEY,
     verifier TEXT NOT NULL,
     nonce TEXT NOT NULL,
     return_to TEXT NOT NULL,
     purpose TEXT NOT NULL,
     purpose_data TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE checkout_sessions (
     id TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     offer_id TEXT NOT NULL,
     amount INTEGER NOT NULL,
     currency TEXT NOT NULL,
     status TEXT NOT NULL,
     provider TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE purchases (
     id TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     offer_id TEXT NOT NULL,
     checkout_id TEXT NOT NULL UNIQUE,
     provider TEXT NOT NULL,
     provider_payment_id TEXT NOT NULL,
     amount INTEGER NOT NULL,
     currency TEXT NOT NULL,
     kind TEXT NOT NULL,
     status TEXT NOT NULL,
     current_period_end INTEGER,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     UNIQUE(provider, provider_payment_id)
   );
   CREATE INDEX purchases_sub ON purchases(sub);
   CREATE TABLE payment_events (
     provider TEXT NOT NULL,
     event_id TEXT NOT NULL,
     type TEXT NOT NULL,
     received_at INTEGER NOT NULL,
     outcome TEXT NOT NULL,
     PRIMARY KEY (provider, event_id)
   );
   CREATE TABLE test_entitlements (
     sub TEXT NOT NULL,
     product_id TEXT NOT NULL,
     edition TEXT NOT NULL,
     source TEXT NOT NULL,
     status TEXT NOT NULL,
     expires_at INTEGER,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (sub, product_id, edition, source)
   );
   CREATE TABLE repo_tokens (
     token_hash TEXT PRIMARY KEY,
     secret_hash TEXT NOT NULL,
     session_id_hash TEXT NOT NULL,
     sub TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     revoked_at INTEGER
   );`,
  // 2: out-of-order payment events and the outbox of purchase grants for HCG (decision D5).
  `CREATE TABLE checkout_reversals (
     checkout_id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     received_at INTEGER NOT NULL
   );
   CREATE TABLE central_grants (
     purchase_key TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     product_id TEXT NOT NULL,
     edition TEXT,
     state TEXT NOT NULL CHECK (state IN ('active', 'revoked')),
     reason TEXT,
     starts_at INTEGER NOT NULL,
     ends_at INTEGER,
     revision INTEGER NOT NULL,
     delivered_revision INTEGER NOT NULL DEFAULT 0,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_attempt_at INTEGER NOT NULL DEFAULT 0,
     last_error TEXT,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX central_grants_pending ON central_grants(next_attempt_at) WHERE delivered_revision < revision;`,
  // 3: Ship to Store (publishing). Draft products/releases live here, never in the public catalogue.
  `CREATE TABLE pub_products (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     created_by TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE pub_releases (
     id TEXT PRIMARY KEY,
     product_id TEXT NOT NULL,
     product_source TEXT NOT NULL,
     edition_id TEXT,
     version TEXT NOT NULL,
     build TEXT NOT NULL,
     channel TEXT NOT NULL,
     release_notes TEXT NOT NULL,
     compatibility TEXT NOT NULL,
     distribution TEXT NOT NULL,
     requested_eligibility TEXT NOT NULL,
     destinations TEXT NOT NULL,
     status TEXT NOT NULL,
     approved_eligibility TEXT,
     created_by TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     submitted_at INTEGER,
     approved_by TEXT,
     approved_at INTEGER,
     withdrawn_reason TEXT,
     UNIQUE (product_id, edition_id, version, build)
   );
   CREATE TABLE pub_artifacts (
     id TEXT PRIMARY KEY,
     release_id TEXT NOT NULL REFERENCES pub_releases(id),
     file_name TEXT NOT NULL,
     platform TEXT NOT NULL,
     format TEXT NOT NULL,
     architectures TEXT NOT NULL,
     minimum_os TEXT,
     size_bytes INTEGER NOT NULL,
     declared_sha256 TEXT NOT NULL,
     sha256 TEXT,
     status TEXT NOT NULL,
     storage_key TEXT,
     content_type TEXT NOT NULL,
     validation TEXT,
     signing_reported TEXT NOT NULL,
     package TEXT,
     created_at INTEGER NOT NULL,
     completed_at INTEGER,
     UNIQUE (release_id, file_name)
   );
   CREATE TABLE pub_uploads (
     artifact_id TEXT PRIMARY KEY REFERENCES pub_artifacts(id),
     received_bytes INTEGER NOT NULL,
     staging_key TEXT NOT NULL,
     attempts INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE pub_download_grants (
     id_hash TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     artifact_id TEXT NOT NULL,
     access_token TEXT,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE pub_audit (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     actor TEXT NOT NULL,
     action TEXT NOT NULL,
     release_id TEXT,
     artifact_id TEXT,
     detail TEXT NOT NULL,
     prev_hash TEXT NOT NULL,
     hash TEXT NOT NULL
   );
   -- The audit log is append-only.
   CREATE TRIGGER pub_audit_no_update BEFORE UPDATE ON pub_audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
   CREATE TRIGGER pub_audit_no_delete BEFORE DELETE ON pub_audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
   -- A verified artifact is immutable: its hash, size, name and storage location never change, and it is never deleted.
   CREATE TRIGGER pub_artifact_immutable BEFORE UPDATE ON pub_artifacts
     WHEN OLD.status = 'verified' AND (NEW.sha256 IS NOT OLD.sha256 OR NEW.storage_key IS NOT OLD.storage_key OR NEW.size_bytes IS NOT OLD.size_bytes
          OR NEW.file_name IS NOT OLD.file_name OR NEW.release_id IS NOT OLD.release_id OR NEW.status NOT IN ('verified', 'removed'))
     BEGIN SELECT RAISE(ABORT, 'verified artifacts are immutable'); END;
   CREATE TRIGGER pub_artifact_no_delete BEFORE DELETE ON pub_artifacts WHEN OLD.status IN ('verified', 'removed')
     BEGIN SELECT RAISE(ABORT, 'verified artifacts are never deleted'); END;`,
  // 4: Ship to Shop: what the uploader said the file is (device build, simulator build, installer…), checked against
  // what the Store finds; and one release per product/edition/version/build also when the product has no editions
  // (SQLite treats NULL edition IDs as distinct in the table's UNIQUE constraint).
  `ALTER TABLE pub_artifacts ADD COLUMN declared_kind TEXT;
   CREATE UNIQUE INDEX pub_releases_one_per_build ON pub_releases (product_id, COALESCE(edition_id, ''), version, build);`,
  // 5: HCG Connect evidence. When sign-in confirmed the account with HCG's /me, and an audit trail of
  // sign-in, refresh and logout events. Neither ever holds a token.
  `ALTER TABLE sessions ADD COLUMN account_confirmed_at INTEGER;
   CREATE TABLE auth_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     type TEXT NOT NULL,
     session_ref TEXT,
     sub TEXT,
     detail TEXT
   );
   CREATE INDEX auth_events_at ON auth_events(at);`,
  // 6: a purchase grant names the central features it includes (main-site plan: a grant covers only the purchased
  // product, edition and features).
  `ALTER TABLE central_grants ADD COLUMN features TEXT NOT NULL DEFAULT '[]';`,
  // 7: Store profiles (profiles.ts): presentation only (display name, designation), keyed to a verified HCG subject;
  // grants nothing. Changes are append-only events recording who authorised and who performed them.
  `CREATE TABLE store_profiles (
     sub TEXT PRIMARY KEY,
     display_name TEXT,
     designation TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE store_profile_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     sub TEXT NOT NULL,
     action TEXT NOT NULL,
     before_json TEXT,
     after_json TEXT NOT NULL,
     authorised_by TEXT NOT NULL,
     performed_by TEXT NOT NULL
   );
   CREATE TRIGGER store_profile_events_no_update BEFORE UPDATE ON store_profile_events BEGIN SELECT RAISE(ABORT, 'profile events are append-only'); END;
   CREATE TRIGGER store_profile_events_no_delete BEFORE DELETE ON store_profile_events BEGIN SELECT RAISE(ABORT, 'profile events are append-only'); END;`,
  // 8: Release Manager. Build provenance reported with each file (source commit, build provider, toolchain, the
  // uploader's validation report), and an explicit publication step after approval: published, then superseded by a
  // later published release (only when the person publishing chooses so). Approved releases are not delivered until
  // published.
  `ALTER TABLE pub_artifacts ADD COLUMN provenance TEXT;
   ALTER TABLE pub_releases ADD COLUMN published_at INTEGER;
   ALTER TABLE pub_releases ADD COLUMN published_by TEXT;
   ALTER TABLE pub_releases ADD COLUMN superseded_by TEXT;`,
  // 9: Free testing windows (free-windows.ts): a free public release is delivered only while a window is open
  // (unless its edition is permanently free). Windows are opened, extended and terminated only by the operator path,
  // with who authorised and who performed each change in an append-only log. Releases record their known
  // limitations and, for an operator import, where they came from. A window can be anchored to a release's
  // publication (starts when it is published, lasts duration_ms). Founder-operated release exceptions
  // (release-exceptions.ts): one named person may submit, approve and publish ONE specific release with ONE exact set
  // of files; recorded with who authorised it, revocable, never deleted.
  `CREATE TABLE free_windows (
     id TEXT PRIMARY KEY,
     product_id TEXT NOT NULL,
     edition_id TEXT,
     release_id TEXT,
     starts_at INTEGER,
     ends_at INTEGER,
     anchor TEXT NOT NULL DEFAULT 'fixed',
     duration_ms INTEGER,
     terminated_at INTEGER,
     terminated_reason TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE free_window_events (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     window_id TEXT NOT NULL,
     action TEXT NOT NULL,
     detail TEXT NOT NULL,
     authorised_by TEXT NOT NULL,
     performed_by TEXT NOT NULL
   );
   CREATE TRIGGER free_window_events_no_update BEFORE UPDATE ON free_window_events BEGIN SELECT RAISE(ABORT, 'free window events are append-only'); END;
   CREATE TRIGGER free_window_events_no_delete BEFORE DELETE ON free_window_events BEGIN SELECT RAISE(ABORT, 'free window events are append-only'); END;
   CREATE TABLE release_exceptions (
     id TEXT PRIMARY KEY,
     release_id TEXT NOT NULL,
     kind TEXT NOT NULL,
     subject TEXT NOT NULL,
     artifact_digest TEXT NOT NULL,
     reason TEXT NOT NULL,
     authorised_by TEXT NOT NULL,
     performed_by TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     revoked_at INTEGER,
     revoked_reason TEXT
   );
   CREATE TRIGGER release_exceptions_no_delete BEFORE DELETE ON release_exceptions BEGIN SELECT RAISE(ABORT, 'release exceptions are kept'); END;
   CREATE TRIGGER release_exceptions_only_revoke BEFORE UPDATE ON release_exceptions
     WHEN NEW.id IS NOT OLD.id OR NEW.release_id IS NOT OLD.release_id OR NEW.kind IS NOT OLD.kind OR NEW.subject IS NOT OLD.subject
       OR NEW.artifact_digest IS NOT OLD.artifact_digest OR NEW.reason IS NOT OLD.reason OR NEW.authorised_by IS NOT OLD.authorised_by
       OR NEW.performed_by IS NOT OLD.performed_by OR NEW.created_at IS NOT OLD.created_at OR OLD.revoked_at IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'a release exception can only be revoked, once'); END;
   ALTER TABLE pub_releases ADD COLUMN known_limitations TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE pub_releases ADD COLUMN imported_from TEXT;`,
  // 10: Release lifecycle dimensions and explicit current releases (release-lifecycle.ts).
  // - availability is separate from review/publication: available · disabled (restorable) · archived (hidden) ·
  //   revoked (final). Only "available" releases are ever delivered to customers.
  // - pub_current: the explicitly selected current release of each distribution TARGET (product, edition, platform,
  //   architecture, channel). Publishing a macOS, ARM64 or beta build changes only its own targets. Never inferred
  //   from version numbers. Backfilled from releases already published (newest publication per target).
  // - revision: every change to a release or a draft product bumps it (triggers), so clients can detect conflicts
  //   (If-Match) instead of silently overwriting another client's change.
  // - Draft products get revisioned metadata (Store-only until HCG registers the product centrally).
  `ALTER TABLE pub_releases ADD COLUMN availability TEXT NOT NULL DEFAULT 'available';
   ALTER TABLE pub_releases ADD COLUMN availability_reason TEXT;
   ALTER TABLE pub_releases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE pub_releases ADD COLUMN supersede_on_publish INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE pub_releases ADD COLUMN upload_source TEXT;
   CREATE TABLE pub_current (
     product_id TEXT NOT NULL,
     edition_key TEXT NOT NULL,
     platform TEXT NOT NULL,
     arch TEXT NOT NULL,
     channel TEXT NOT NULL,
     release_id TEXT NOT NULL REFERENCES pub_releases(id),
     selected_at INTEGER NOT NULL,
     selected_by TEXT NOT NULL,
     PRIMARY KEY (product_id, edition_key, platform, arch, channel)
   );
   INSERT OR REPLACE INTO pub_current (product_id, edition_key, platform, arch, channel, release_id, selected_at, selected_by)
     SELECT r.product_id, COALESCE(r.edition_id, ''), a.platform, j.value, r.channel, r.id, r.published_at, 'migration-10'
     FROM pub_releases r JOIN pub_artifacts a ON a.release_id = r.id
       JOIN json_each(CASE WHEN a.architectures IN ('[]', '') THEN '["any"]' ELSE a.architectures END) j
     WHERE r.status = 'published' AND r.approved_eligibility = 'public' AND a.status = 'verified' AND a.format <> 'aab'
     ORDER BY r.published_at, r.id;
   ALTER TABLE pub_products ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE pub_products ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE pub_products ADD COLUMN updated_at INTEGER;
   ALTER TABLE pub_products ADD COLUMN updated_by TEXT;
   CREATE TRIGGER pub_release_revision AFTER UPDATE ON pub_releases WHEN NEW.revision = OLD.revision
     BEGIN UPDATE pub_releases SET revision = OLD.revision + 1 WHERE id = NEW.id; END;
   CREATE TRIGGER pub_release_revision_files_new AFTER INSERT ON pub_artifacts
     BEGIN UPDATE pub_releases SET revision = revision + 1 WHERE id = NEW.release_id; END;
   CREATE TRIGGER pub_release_revision_files AFTER UPDATE OF status ON pub_artifacts WHEN NEW.status IS NOT OLD.status
     BEGIN UPDATE pub_releases SET revision = revision + 1 WHERE id = NEW.release_id; END;
   CREATE TRIGGER pub_product_revision AFTER UPDATE ON pub_products WHEN NEW.revision = OLD.revision
     BEGIN UPDATE pub_products SET revision = OLD.revision + 1 WHERE id = NEW.id; END;
   CREATE TRIGGER pub_release_revoked_final BEFORE UPDATE OF availability ON pub_releases
     WHEN OLD.availability = 'revoked' AND NEW.availability <> 'revoked'
     BEGIN SELECT RAISE(ABORT, 'a revoked release stays revoked'); END;`,
  // 11: Distribution Studio (HCG Executable Maker). What the submitter asks for at publication: make current (the
  // catalogue's current release) and whether to supersede the previous compatible release; recorded with the draft,
  // applied only by the person who publishes. Draft products' descriptive fields live in pub_products.metadata (10).
  `ALTER TABLE pub_releases ADD COLUMN publication_request TEXT;`,
  // 12: Sileo / Zebra payment provider (sileo.ts) and the commerce administration around it (commerce.ts).
  // - Package-manager credentials: a public reference (pms_…) for the account page, an expiry, last use, the device
  //   model and a keyed hash of the device identifier (HMAC with the Store's secret key; the identifier itself is
  //   never stored), and why a credential was revoked.
  // - Download grants: single use, short-lived, bound to one artifact and its SHA-256, the package version and
  //   architecture asked for, and the credential that asked. Only the grant's hash is stored.
  // - Package-manager checkouts: the checkout, the credential and package it came from, and the hash of the one-time
  //   page link handed to Sileo.
  // - Commerce: provider profile and gates (commerce_settings), the repository-package distribution channel
  //   (repo_packages), third-party developers, product ownership and commission agreements, and an audit trail.
  `ALTER TABLE repo_tokens ADD COLUMN ref TEXT;
   ALTER TABLE repo_tokens ADD COLUMN device_hash TEXT;
   ALTER TABLE repo_tokens ADD COLUMN device_model TEXT;
   ALTER TABLE repo_tokens ADD COLUMN client TEXT;
   ALTER TABLE repo_tokens ADD COLUMN last_used_at INTEGER;
   ALTER TABLE repo_tokens ADD COLUMN expires_at INTEGER;
   ALTER TABLE repo_tokens ADD COLUMN revoked_reason TEXT;
   UPDATE repo_tokens SET ref = 'pms_legacy_' || rowid WHERE ref IS NULL;
   CREATE UNIQUE INDEX repo_tokens_ref ON repo_tokens(ref);
   CREATE INDEX repo_tokens_sub ON repo_tokens(sub);
   CREATE TABLE repo_download_grants (
     id_hash TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL,
     sub TEXT NOT NULL,
     artifact_id TEXT NOT NULL,
     sha256 TEXT NOT NULL,
     package_id TEXT NOT NULL,
     version TEXT NOT NULL,
     architecture TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     used_at INTEGER
   );
   CREATE INDEX repo_download_grants_expiry ON repo_download_grants(expires_at);
   ALTER TABLE checkout_sessions ADD COLUMN channel TEXT NOT NULL DEFAULT 'web';
   ALTER TABLE purchases ADD COLUMN channel TEXT NOT NULL DEFAULT 'web';
   ALTER TABLE purchases ADD COLUMN version_at_purchase TEXT;
   ALTER TABLE checkout_sessions ADD COLUMN version_at_purchase TEXT;
   CREATE TABLE pm_checkouts (
     checkout_id TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL,
     package_id TEXT NOT NULL,
     link_hash TEXT NOT NULL UNIQUE,
     link_expires_at INTEGER NOT NULL,
     completed_page_at INTEGER,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE commerce_settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL,
     revision INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     updated_by TEXT
   );
   CREATE TABLE repo_packages (
     package_id TEXT PRIMARY KEY,
     product_id TEXT NOT NULL,
     edition_id TEXT,
     status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'suspended')),
     access TEXT NOT NULL CHECK (access IN ('free', 'account', 'paid')),
     architectures TEXT NOT NULL,
     min_ios TEXT,
     max_ios TEXT,
     update_policy TEXT NOT NULL CHECK (update_policy IN ('all-updates', 'same-major')),
     repository TEXT NOT NULL,
     revision INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE TABLE developers (
     id TEXT PRIMARY KEY,
     display_name TEXT NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'suspended')),
     onboarding TEXT NOT NULL DEFAULT '{}',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE TABLE product_developers (
     product_id TEXT PRIMARY KEY,
     developer_id TEXT NOT NULL REFERENCES developers(id),
     since INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE TABLE developer_agreements (
     id TEXT PRIMARY KEY,
     developer_id TEXT NOT NULL REFERENCES developers(id),
     commission_bps INTEGER NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000),
     effective_from INTEGER NOT NULL,
     effective_to INTEGER,
     status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'ended')),
     note TEXT,
     created_at INTEGER NOT NULL,
     created_by TEXT NOT NULL
   );
   CREATE TABLE commerce_audit (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     actor TEXT NOT NULL,
     action TEXT NOT NULL,
     target TEXT,
     detail TEXT
   );`,
  // 13: resumable download grants. A grant answers several requests within its lifetime (byte ranges after an
  // interrupted transfer, a package manager's retry), up to a fixed number; one complete full download spends it.
  `ALTER TABLE repo_download_grants ADD COLUMN fetches INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE repo_download_grants ADD COLUMN completed_at INTEGER;`,
  // 14: HCG Payments checkouts (F1r3srp3nt/store#18, integrated): only the link between a Store checkout attempt and
  // the HCG Payments order, where it started, and for package managers which package. Amounts, payment state and the
  // ledger live in HCG Payments; ownership lives in HCG's licensing.
  `CREATE TABLE hcg_payments_checkouts (
     id TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     offer_id TEXT NOT NULL,
     order_id TEXT,
     created_at INTEGER NOT NULL,
     channel TEXT NOT NULL DEFAULT 'web',
     package_id TEXT
   );
   CREATE INDEX hcg_payments_checkouts_sub ON hcg_payments_checkouts (sub);
   CREATE INDEX hcg_payments_checkouts_order ON hcg_payments_checkouts (order_id);`,
  // 15: Product pages (Control Center): uploaded product images, a persistent draft per product, immutable published
  // revisions, and images an app submitted with a release (kept for review, never applied automatically). Product
  // identity stays with HCG ERP and the catalogue: these rows only present a product.
  `CREATE TABLE media_assets (
     id TEXT PRIMARY KEY,
     product_id TEXT NOT NULL,
     sha256 TEXT NOT NULL,
     content_type TEXT NOT NULL,
     width INTEGER NOT NULL,
     height INTEGER NOT NULL,
     size_bytes INTEGER NOT NULL,
     storage_key TEXT NOT NULL,
     file_name TEXT NOT NULL,
     role TEXT NOT NULL,
     source TEXT NOT NULL,
     created_by TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     public INTEGER NOT NULL DEFAULT 0,
     UNIQUE (product_id, sha256)
   );
   CREATE TABLE product_page_drafts (
     product_id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     revision INTEGER NOT NULL,
     base_revision INTEGER,
     updated_at INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE TABLE product_page_revisions (
     product_id TEXT NOT NULL,
     revision INTEGER NOT NULL,
     document TEXT NOT NULL,
     published_at INTEGER NOT NULL,
     published_by TEXT NOT NULL,
     restored_from INTEGER,
     PRIMARY KEY (product_id, revision)
   );
   CREATE TRIGGER product_page_revisions_immutable BEFORE UPDATE ON product_page_revisions
     BEGIN SELECT RAISE(ABORT, 'published product page revisions are immutable'); END;
   CREATE TRIGGER product_page_revisions_kept BEFORE DELETE ON product_page_revisions
     BEGIN SELECT RAISE(ABORT, 'published product page revisions are kept'); END;
   CREATE TABLE release_media (
     id TEXT PRIMARY KEY,
     release_id TEXT NOT NULL,
     product_id TEXT NOT NULL,
     asset_id TEXT NOT NULL,
     role TEXT NOT NULL,
     platform TEXT,
     caption TEXT NOT NULL DEFAULT '',
     alt TEXT NOT NULL DEFAULT '',
     created_by TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     UNIQUE (release_id, asset_id, role)
   );
   CREATE INDEX release_media_product ON release_media (product_id);`,
  // 16: HCG Store's own signing and notarization verification of exact stored bytes (signing-verification.ts). Written
  // only by the operator CLI on the server from HCG Store's macOS verification run, never over HTTP. Append-only.
  `CREATE TABLE artifact_signing_verifications (
     id TEXT PRIMARY KEY,
     artifact_id TEXT NOT NULL,
     sha256 TEXT NOT NULL,
     size_bytes INTEGER NOT NULL,
     verifier TEXT NOT NULL,
     run_id TEXT NOT NULL,
     run_url TEXT NOT NULL,
     checked_at INTEGER NOT NULL,
     signature_status TEXT NOT NULL,
     notarization_status TEXT NOT NULL,
     result TEXT NOT NULL,
     recorded_at INTEGER NOT NULL,
     recorded_by TEXT NOT NULL
   );
   CREATE INDEX artifact_signing_verifications_artifact ON artifact_signing_verifications (artifact_id, recorded_at);
   CREATE TRIGGER artifact_signing_verifications_append_only BEFORE UPDATE ON artifact_signing_verifications
     BEGIN SELECT RAISE(ABORT, 'signing verifications are append-only'); END;
   CREATE TRIGGER artifact_signing_verifications_kept BEFORE DELETE ON artifact_signing_verifications
     BEGIN SELECT RAISE(ABORT, 'signing verifications are kept'); END;`,
  // 17: Privacy Centre (privacy-governance.ts). Product privacy declarations and their human review; privacy manifests
  // Executable Maker reports for releases; privacy requests (details sealed with the Store key). Events are append-only
  // and hold no requester personal data. A declaration's content is frozen once submitted.
  `CREATE TABLE privacy_declarations (
     id TEXT PRIMARY KEY,
     product_id TEXT NOT NULL,
     declaration_version TEXT NOT NULL,
     content TEXT NOT NULL,
     content_sha256 TEXT NOT NULL,
     status TEXT NOT NULL,
     revision INTEGER NOT NULL DEFAULT 1,
     prepared_origin TEXT NOT NULL,
     prepared_note TEXT NOT NULL,
     based_on TEXT,
     created_by TEXT NOT NULL,
     created_via TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     submitted_by TEXT,
     submitted_at INTEGER,
     decided_by TEXT,
     decided_at INTEGER,
     decided_role TEXT,
     decided_via TEXT,
     attestation TEXT,
     confirmed_machine_topics TEXT,
     decision_reason TEXT,
     superseded_by TEXT,
     UNIQUE (product_id, declaration_version)
   );
   CREATE INDEX privacy_declarations_product ON privacy_declarations (product_id, status);
   CREATE TRIGGER privacy_declarations_frozen BEFORE UPDATE OF content, content_sha256, product_id, declaration_version ON privacy_declarations
     WHEN OLD.status NOT IN ('draft', 'changes-requested')
     BEGIN SELECT RAISE(ABORT, 'a submitted privacy declaration is frozen'); END;
   CREATE TRIGGER privacy_declarations_kept BEFORE DELETE ON privacy_declarations
     BEGIN SELECT RAISE(ABORT, 'privacy declarations are kept'); END;
   CREATE TABLE privacy_events (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     declaration_id TEXT,
     request_id TEXT,
     release_id TEXT,
     action TEXT NOT NULL,
     actor TEXT NOT NULL,
     via TEXT NOT NULL,
     detail TEXT NOT NULL
   );
   CREATE INDEX privacy_events_declaration ON privacy_events (declaration_id, seq);
   CREATE INDEX privacy_events_request ON privacy_events (request_id, seq);
   CREATE TRIGGER privacy_events_append_only BEFORE UPDATE ON privacy_events
     BEGIN SELECT RAISE(ABORT, 'privacy events are append-only'); END;
   CREATE TRIGGER privacy_events_kept BEFORE DELETE ON privacy_events
     BEGIN SELECT RAISE(ABORT, 'privacy events are kept'); END;
   CREATE TABLE privacy_release_manifests (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     release_id TEXT NOT NULL,
     received_at INTEGER NOT NULL,
     received_by TEXT NOT NULL,
     received_via TEXT NOT NULL,
     manifest TEXT NOT NULL
   );
   CREATE INDEX privacy_release_manifests_release ON privacy_release_manifests (release_id, id);
   CREATE TRIGGER privacy_release_manifests_append_only BEFORE UPDATE ON privacy_release_manifests
     BEGIN SELECT RAISE(ABORT, 'privacy manifests are append-only'); END;
   CREATE TABLE privacy_requests (
     id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     product_id TEXT,
     requester_sub TEXT NOT NULL,
     identity_method TEXT NOT NULL,
     details_sealed TEXT NOT NULL,
     status TEXT NOT NULL,
     received_at INTEGER NOT NULL,
     due_at INTEGER NOT NULL,
     extended_due_at INTEGER,
     closed_at INTEGER,
     revision INTEGER NOT NULL DEFAULT 1
   );
   CREATE INDEX privacy_requests_requester ON privacy_requests (requester_sub, received_at);
   CREATE INDEX privacy_requests_open ON privacy_requests (status, due_at);`,
  // 18: guest commerce (docs/GUEST-COMMERCE.md). Guests are not accounts: a guest customer is an email address the Store
  // keeps sealed, found by a keyed hash. Orders, their state history, fulfilment, licences and recovery are the Store's;
  // payments are HCG Payments' (contract hcg.store-payments/1).
  `CREATE TABLE guest_customers (
     id TEXT PRIMARY KEY,
     email_hash TEXT NOT NULL UNIQUE,
     email_sealed TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     claimed_sub TEXT,
     claimed_at INTEGER
   );
   CREATE TABLE orders (
     id TEXT PRIMARY KEY,
     reference TEXT NOT NULL UNIQUE,
     customer_type TEXT NOT NULL CHECK (customer_type IN ('guest', 'connected')),
     guest_customer_id TEXT REFERENCES guest_customers(id),
     sub TEXT,
     offer_id TEXT NOT NULL,
     product_id TEXT NOT NULL,
     edition_id TEXT,
     currency TEXT NOT NULL,
     amount INTEGER NOT NULL,
     tax_amount INTEGER NOT NULL,
     tax_rate_bp INTEGER NOT NULL,
     tax_jurisdiction TEXT NOT NULL,
     terms_version TEXT NOT NULL,
     delivery_consent_at INTEGER NOT NULL,
     status TEXT NOT NULL,
     payment_request_id TEXT UNIQUE,
     payment_mode TEXT,
     verified_payment_event_id TEXT,
     refunded_amount INTEGER NOT NULL DEFAULT 0,
     refund_status TEXT NOT NULL DEFAULT 'none',
     dispute_status TEXT NOT NULL DEFAULT 'none',
     late_payment INTEGER NOT NULL DEFAULT 0,
     fulfilment_attempts INTEGER NOT NULL DEFAULT 0,
     fulfilment_error TEXT,
     correlation_id TEXT NOT NULL,
     purchase_session_hash TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX orders_guest ON orders (guest_customer_id, created_at);
   CREATE INDEX orders_status ON orders (status, expires_at);
   CREATE TABLE order_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     order_id TEXT NOT NULL REFERENCES orders(id),
     at INTEGER NOT NULL,
     from_status TEXT,
     to_status TEXT NOT NULL,
     cause TEXT NOT NULL,
     detail TEXT
   );
   CREATE INDEX order_events_order ON order_events (order_id, id);
   CREATE TRIGGER order_events_append_only BEFORE UPDATE ON order_events
     BEGIN SELECT RAISE(ABORT, 'order events are append-only'); END;
   CREATE TRIGGER order_events_kept BEFORE DELETE ON order_events
     BEGIN SELECT RAISE(ABORT, 'order events are kept'); END;
   CREATE TABLE store_entitlements (
     id TEXT PRIMARY KEY,
     order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
     product_id TEXT NOT NULL,
     edition_id TEXT,
     status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
     reason TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE licences (
     id TEXT PRIMARY KEY,
     order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
     kid TEXT NOT NULL,
     token TEXT NOT NULL,
     issued_at INTEGER NOT NULL,
     revoked_at INTEGER,
     revoked_reason TEXT
   );
   CREATE TABLE payment_event_receipts (
     event_id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     order_id TEXT,
     received_at INTEGER NOT NULL,
     outcome TEXT NOT NULL
   );
   CREATE TABLE s2s_nonces (
     client TEXT NOT NULL,
     nonce TEXT NOT NULL,
     seen_at INTEGER NOT NULL,
     PRIMARY KEY (client, nonce)
   );
   CREATE TABLE guest_download_grants (
     token_hash TEXT PRIMARY KEY,
     order_id TEXT NOT NULL REFERENCES orders(id),
     artifact_id TEXT NOT NULL,
     bound_session_hash TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     redemptions INTEGER NOT NULL DEFAULT 0,
     max_redemptions INTEGER NOT NULL
   );
   CREATE TABLE purchase_sessions (
     id_hash TEXT PRIMARY KEY,
     kind TEXT NOT NULL CHECK (kind IN ('purchase', 'recovery')),
     guest_customer_id TEXT NOT NULL REFERENCES guest_customers(id),
     order_id TEXT,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE recovery_challenges (
     id TEXT PRIMARY KEY,
     email_hash TEXT NOT NULL,
     guest_customer_id TEXT,
     code_hash TEXT NOT NULL,
     link_hash TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     attempts INTEGER NOT NULL DEFAULT 0,
     used_at INTEGER
   );
   CREATE INDEX recovery_challenges_email ON recovery_challenges (email_hash, created_at);
   CREATE TABLE mail_outbox (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     transport TEXT NOT NULL,
     recipient_sealed TEXT NOT NULL,
     template TEXT NOT NULL,
     body_sealed TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE guest_claims (
     id TEXT PRIMARY KEY,
     guest_customer_id TEXT NOT NULL REFERENCES guest_customers(id),
     sub TEXT NOT NULL,
     orders TEXT NOT NULL,
     consent_text_version TEXT NOT NULL,
     at INTEGER NOT NULL
   );
   CREATE TRIGGER guest_claims_append_only BEFORE UPDATE ON guest_claims
     BEGIN SELECT RAISE(ABORT, 'claims are append-only'); END;
   CREATE TABLE simulated_payment_requests (
     id TEXT PRIMARY KEY,
     idempotency_key TEXT NOT NULL UNIQUE,
     request TEXT NOT NULL,
     status TEXT NOT NULL,
     refunded_amount INTEGER NOT NULL DEFAULT 0,
     dispute_status TEXT NOT NULL DEFAULT 'none',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );`,
  // 19: legal evidence for guest orders (STORE-LEGAL-001, server/src/legal.ts). Each order keeps the exact legal
  // documents (id, language, version, SHA-256) it was placed with and the exact consent statements the customer gave,
  // append-only: a later version of a document never rewrites what an earlier purchase agreed to. Delivery is either
  // immediate (with consent and acknowledgement) or deferred until the withdrawal period has ended (no consent; the
  // customer keeps the right of withdrawal). delivery_consent_at = 0 means no consent to immediate delivery was given.
  `ALTER TABLE orders ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'immediate';
   ALTER TABLE orders ADD COLUMN deliver_after INTEGER;
   ALTER TABLE orders ADD COLUMN language TEXT;
   ALTER TABLE orders ADD COLUMN legal_set TEXT;
   ALTER TABLE orders ADD COLUMN confirmed_at INTEGER;
   ALTER TABLE orders ADD COLUMN withdrawal_requested_at INTEGER;
   CREATE TABLE order_agreements (
     order_id TEXT NOT NULL REFERENCES orders(id),
     document_id TEXT NOT NULL,
     language TEXT NOT NULL,
     version TEXT NOT NULL,
     sha256 TEXT NOT NULL,
     document_status TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('accepted', 'informed')),
     at INTEGER NOT NULL,
     PRIMARY KEY (order_id, document_id)
   );
   CREATE TRIGGER order_agreements_no_update BEFORE UPDATE ON order_agreements BEGIN SELECT RAISE(ABORT, 'agreement evidence is append-only'); END;
   CREATE TRIGGER order_agreements_no_delete BEFORE DELETE ON order_agreements BEGIN SELECT RAISE(ABORT, 'agreement evidence is append-only'); END;
   CREATE TABLE order_consents (
     order_id TEXT NOT NULL REFERENCES orders(id),
     consent_id TEXT NOT NULL,
     text_version TEXT NOT NULL,
     language TEXT NOT NULL,
     text_sha256 TEXT NOT NULL,
     at INTEGER NOT NULL,
     PRIMARY KEY (order_id, consent_id)
   );
   CREATE TRIGGER order_consents_no_update BEFORE UPDATE ON order_consents BEGIN SELECT RAISE(ABORT, 'consent evidence is append-only'); END;
   CREATE TRIGGER order_consents_no_delete BEFORE DELETE ON order_consents BEGIN SELECT RAISE(ABORT, 'consent evidence is append-only'); END;
   CREATE TABLE withdrawal_requests (
     id TEXT PRIMARY KEY,
     order_id TEXT NOT NULL REFERENCES orders(id),
     at INTEGER NOT NULL,
     within_period INTEGER NOT NULL,
     right_status TEXT NOT NULL,
     channel TEXT NOT NULL
   );
   CREATE TRIGGER withdrawal_requests_no_update BEFORE UPDATE ON withdrawal_requests BEGIN SELECT RAISE(ABORT, 'withdrawal requests are append-only'); END;
   CREATE TRIGGER withdrawal_requests_no_delete BEFORE DELETE ON withdrawal_requests BEGIN SELECT RAISE(ABORT, 'withdrawal requests are append-only'); END;`,
  // 20: licence continuity (docs/contracts/hcg-license-v1.md). `orders.confirmed_at` (migration 19) is when HCG
  // Payments' verified confirmation was recorded (the payment_confirmed order event); it is the licence's purchase time
  // `pat` and is never rewritten. A re-issue (key rotation, format migration) keeps the licence id and its claims and
  // archives the token it replaces. The revocation list's issue time only ever increases.
  `CREATE TRIGGER orders_confirmed_at_fixed BEFORE UPDATE OF confirmed_at ON orders WHEN OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS NOT OLD.confirmed_at
     BEGIN SELECT RAISE(ABORT, 'the purchase time is never rewritten'); END;
   CREATE TABLE licence_reissues (
     licence_id TEXT NOT NULL REFERENCES licences(id),
     kid TEXT NOT NULL,
     token TEXT NOT NULL,
     issued_at INTEGER NOT NULL,
     replaced_at INTEGER NOT NULL,
     cause TEXT NOT NULL
   );
   CREATE TRIGGER licence_reissues_no_update BEFORE UPDATE ON licence_reissues BEGIN SELECT RAISE(ABORT, 'licence history is append-only'); END;
   CREATE TRIGGER licence_reissues_no_delete BEFORE DELETE ON licence_reissues BEGIN SELECT RAISE(ABORT, 'licence history is append-only'); END;
   CREATE TABLE licence_revocation_clock (id INTEGER PRIMARY KEY CHECK (id = 1), last_issued_at INTEGER NOT NULL);`,
  // 21: ecosystem entitlements and permanent purchase evidence. A central grant carries the entitlement keys of the
  // purchase's licence (e.g. PIP's Founding Player cosmetic), so HCG apps recognise them through a connected account.
  // An order's evidence (offer, reference, purchase time) and its licence record are never deleted, and the evidence is
  // never rewritten; the email address stays separately erasable (guest_customers).
  `ALTER TABLE central_grants ADD COLUMN entitlements TEXT NOT NULL DEFAULT '[]';
   CREATE TRIGGER orders_no_delete BEFORE DELETE ON orders BEGIN SELECT RAISE(ABORT, 'purchase evidence is kept'); END;
   CREATE TRIGGER orders_evidence_fixed BEFORE UPDATE OF offer_id, reference, product_id, edition_id, created_at ON orders
     WHEN NEW.offer_id IS NOT OLD.offer_id OR NEW.reference IS NOT OLD.reference OR NEW.product_id IS NOT OLD.product_id
       OR NEW.edition_id IS NOT OLD.edition_id OR NEW.created_at IS NOT OLD.created_at
     BEGIN SELECT RAISE(ABORT, 'purchase evidence is never rewritten'); END;
   CREATE TRIGGER licences_no_delete BEFORE DELETE ON licences BEGIN SELECT RAISE(ABORT, 'licence records are kept'); END;
   CREATE TRIGGER licences_identity_fixed BEFORE UPDATE OF id, order_id ON licences
     WHEN NEW.id IS NOT OLD.id OR NEW.order_id IS NOT OLD.order_id
     BEGIN SELECT RAISE(ABORT, 'licence records are never rewritten'); END;`,
  // 22: the Founding Player reservation (docs/handoffs/LIFEOS-FOUNDING-CONTRACT-AGREEMENT.md). An order's reservation end
  // (`expires_at`) is fixed when the order is created. When HCG Payments confirms the payment, the Store records once
  // when the money was confirmed (`paid_at`, from HCG Payments' read-back where it is within bounds, else the receipt
  // time) and the entitlements the licence carries; neither is rewritten. A founding payment confirmed after the
  // reservation ended is never fulfilled: HCG Payments refunds it in full, and its progress is tracked here
  // (requested → completed | failed; a failed refund can still complete, never go back). Staff list the open ones with
  // server-dist/founding-late-refunds.mjs. A founding payment whose time HCG Payments cannot establish is held
  // (`payment_timing_hold`: held → resolved) until its read-back gives the time; it is never decided on receipt time.
  `ALTER TABLE orders ADD COLUMN paid_at INTEGER;
   ALTER TABLE orders ADD COLUMN paid_at_source TEXT;
   ALTER TABLE orders ADD COLUMN licence_entitlements TEXT;
   ALTER TABLE orders ADD COLUMN founding_late_refund TEXT CHECK (founding_late_refund IN ('requested', 'completed', 'failed'));
   ALTER TABLE orders ADD COLUMN founding_late_refund_requested_at INTEGER;
   ALTER TABLE orders ADD COLUMN founding_late_refund_updated_at INTEGER;
   ALTER TABLE orders ADD COLUMN founding_late_refund_ref TEXT;
   ALTER TABLE orders ADD COLUMN payment_timing_hold TEXT CHECK (payment_timing_hold IN ('held', 'resolved'));
   CREATE TRIGGER orders_payment_timing_hold_forward BEFORE UPDATE OF payment_timing_hold ON orders
     WHEN NEW.payment_timing_hold IS NOT OLD.payment_timing_hold AND NOT (
       (OLD.payment_timing_hold IS NULL AND NEW.payment_timing_hold = 'held') OR (OLD.payment_timing_hold = 'held' AND NEW.payment_timing_hold = 'resolved'))
     BEGIN SELECT RAISE(ABORT, 'a payment-timing hold only moves forward'); END;
   ALTER TABLE simulated_payment_requests ADD COLUMN succeeded_at INTEGER;
   ALTER TABLE simulated_payment_requests ADD COLUMN refunds TEXT NOT NULL DEFAULT '[]';
   CREATE TRIGGER orders_reservation_fixed BEFORE UPDATE OF expires_at ON orders WHEN NEW.expires_at IS NOT OLD.expires_at
     BEGIN SELECT RAISE(ABORT, 'the reservation end is never rewritten'); END;
   CREATE TRIGGER orders_payment_decision_fixed BEFORE UPDATE OF paid_at, paid_at_source, licence_entitlements ON orders
     WHEN (OLD.paid_at IS NOT NULL AND NEW.paid_at IS NOT OLD.paid_at)
       OR (OLD.paid_at_source IS NOT NULL AND NEW.paid_at_source IS NOT OLD.paid_at_source)
       OR (OLD.licence_entitlements IS NOT NULL AND NEW.licence_entitlements IS NOT OLD.licence_entitlements)
     BEGIN SELECT RAISE(ABORT, 'the payment decision is never rewritten'); END;
   CREATE TRIGGER orders_founding_late_refund_forward BEFORE UPDATE OF founding_late_refund ON orders
     WHEN NEW.founding_late_refund IS NOT OLD.founding_late_refund AND NOT (
       (OLD.founding_late_refund IS NULL AND NEW.founding_late_refund = 'requested')
       OR (OLD.founding_late_refund = 'requested' AND NEW.founding_late_refund IN ('completed', 'failed'))
       OR (OLD.founding_late_refund = 'failed' AND NEW.founding_late_refund = 'completed'))
     BEGIN SELECT RAISE(ABORT, 'a late-payment refund only moves forward'); END;`,
  // 23: pre-orders (LIFEOS-PREORDER-001, docs/PREORDERS.md). A pre-order (delivery_mode 'at-release') is paid now and
  // delivered when the product is released. Its delivery commitment (expected delivery, long-stop) is copied from the
  // offer when the order is created and never rewritten. A pre-order is cancelled with a full refund on the customer's
  // request before delivery, or automatically at the long-stop; the refund's progress moves forward only
  // (requested → completed | failed; failed → completed). Interest registrations (a free, optional notice when
  // pre-orders open) keep the email sealed, the consent text version, and single-use confirm/remove tokens as hashes.
  `ALTER TABLE orders ADD COLUMN preorder_expected_delivery INTEGER;
   ALTER TABLE orders ADD COLUMN preorder_long_stop INTEGER;
   ALTER TABLE orders ADD COLUMN preorder_cancel TEXT CHECK (preorder_cancel IN ('requested', 'completed', 'failed'));
   ALTER TABLE orders ADD COLUMN preorder_cancel_reason TEXT CHECK (preorder_cancel_reason IN ('customer', 'long_stop'));
   ALTER TABLE orders ADD COLUMN preorder_cancel_requested_at INTEGER;
   ALTER TABLE orders ADD COLUMN preorder_cancel_updated_at INTEGER;
   ALTER TABLE orders ADD COLUMN preorder_cancel_ref TEXT;
   CREATE TRIGGER orders_preorder_commitment_fixed BEFORE UPDATE OF preorder_expected_delivery, preorder_long_stop ON orders
     WHEN NEW.preorder_expected_delivery IS NOT OLD.preorder_expected_delivery OR NEW.preorder_long_stop IS NOT OLD.preorder_long_stop
     BEGIN SELECT RAISE(ABORT, 'a pre-order delivery commitment is never rewritten'); END;
   CREATE TRIGGER orders_preorder_cancel_forward BEFORE UPDATE OF preorder_cancel ON orders
     WHEN NEW.preorder_cancel IS NOT OLD.preorder_cancel AND NOT (
       (OLD.preorder_cancel IS NULL AND NEW.preorder_cancel = 'requested')
       OR (OLD.preorder_cancel = 'requested' AND NEW.preorder_cancel IN ('completed', 'failed'))
       OR (OLD.preorder_cancel = 'failed' AND NEW.preorder_cancel = 'completed'))
     BEGIN SELECT RAISE(ABORT, 'a pre-order cancellation only moves forward'); END;
   CREATE INDEX orders_preorder_due ON orders (delivery_mode, status);
   CREATE TABLE interest_registrations (
     id TEXT PRIMARY KEY,
     product_id TEXT NOT NULL,
     email_hash TEXT NOT NULL,
     email_sealed TEXT NOT NULL,
     language TEXT NOT NULL CHECK (language IN ('en', 'nb')),
     consent_version TEXT NOT NULL,
     consent_sha256 TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     confirmed_at INTEGER,
     confirm_hash TEXT NOT NULL,
     remove_hash TEXT NOT NULL,
     UNIQUE (product_id, email_hash)
   );`,
  // 24: pre-order release time (LIFEOS-PREORDER-001, founder decisions of 15 Dec 2026). When the release became
  // available for this order: HCG Payments' `delivery.released_at`, or the Store's own observation on the simulated
  // gateway. Set once. It decides the long-stop (released on or before it: delivered, never refunded), so a delivery held
  // for the customer's withdrawal period can run after the long-stop.
  `ALTER TABLE orders ADD COLUMN preorder_released_at INTEGER;
   CREATE TRIGGER orders_preorder_released_once BEFORE UPDATE OF preorder_released_at ON orders
     WHEN OLD.preorder_released_at IS NOT NULL AND NEW.preorder_released_at IS NOT OLD.preorder_released_at
     BEGIN SELECT RAISE(ABORT, 'a pre-order release time is never rewritten'); END;`,
  // 25: licence key ceremony (licence-ceremony.ts, docs/LICENCE-KEY-CEREMONY.md). The restricted canary licence (one at a
  // time, short-lived, non-commercial, revoked into the public revocation list) and an append-only, hash-chained record
  // of every ceremony step with who authorised and who performed it. Never a private key.
  `CREATE TABLE licence_canaries (
     id TEXT PRIMARY KEY,
     kid TEXT NOT NULL,
     product_id TEXT NOT NULL CHECK (product_id LIKE 'canary.%'),
     edition_id TEXT,
     token TEXT NOT NULL,
     issued_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     revoked_at INTEGER,
     revoked_reason TEXT
   );
   CREATE TRIGGER licence_canaries_no_delete BEFORE DELETE ON licence_canaries BEGIN SELECT RAISE(ABORT, 'canary records are kept'); END;
   CREATE TRIGGER licence_canaries_revoke_only BEFORE UPDATE ON licence_canaries
     WHEN OLD.revoked_at IS NOT NULL OR NEW.id IS NOT OLD.id OR NEW.kid IS NOT OLD.kid OR NEW.product_id IS NOT OLD.product_id
       OR NEW.edition_id IS NOT OLD.edition_id OR NEW.token IS NOT OLD.token OR NEW.issued_at IS NOT OLD.issued_at OR NEW.expires_at IS NOT OLD.expires_at
     BEGIN SELECT RAISE(ABORT, 'a canary can only be revoked, once'); END;
   CREATE TABLE licence_ceremony_audit (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     action TEXT NOT NULL,
     target TEXT,
     authorised_by TEXT NOT NULL,
     performed_by TEXT NOT NULL,
     reason TEXT NOT NULL,
     detail TEXT NOT NULL,
     prev_hash TEXT NOT NULL,
     hash TEXT NOT NULL
   );
   CREATE TRIGGER licence_ceremony_audit_no_update BEFORE UPDATE ON licence_ceremony_audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
   CREATE TRIGGER licence_ceremony_audit_no_delete BEFORE DELETE ON licence_ceremony_audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;`,
  // 26: hcg.withdrawal-period/1 (founder direction of 16 Dec 2026). HCG Payments is authoritative for the withdrawal
  // period; the Store records its `delivery.withdrawal` once per order (`withdrawal_record`, the wire form as received,
  // with the parsed instants) and never recomputes it. `withdrawal_deliver_after` is the authoritative earliest delivery
  // instant. Orders confirmed before this migration keep their recorded `deliver_after` (never rewritten) as an
  // additional floor. `delivery_hold_reason` is why a delivery is held beyond what HCG Payments' record supports
  // (missing, inconsistent, changed record, HCG Payments not authorizing or unreachable); each change is also an order
  // event. Additive only: existing rows are untouched (all NULL).
  `ALTER TABLE orders ADD COLUMN withdrawal_record TEXT;
   ALTER TABLE orders ADD COLUMN withdrawal_recorded_at INTEGER;
   ALTER TABLE orders ADD COLUMN withdrawal_ends_at INTEGER;
   ALTER TABLE orders ADD COLUMN withdrawal_last_day TEXT;
   ALTER TABLE orders ADD COLUMN withdrawal_deliver_after INTEGER;
   ALTER TABLE orders ADD COLUMN delivery_hold_reason TEXT;
   CREATE TRIGGER orders_withdrawal_record_fixed BEFORE UPDATE OF withdrawal_record, withdrawal_recorded_at, withdrawal_ends_at, withdrawal_last_day, withdrawal_deliver_after ON orders
     WHEN OLD.withdrawal_record IS NOT NULL AND (NEW.withdrawal_record IS NOT OLD.withdrawal_record OR NEW.withdrawal_recorded_at IS NOT OLD.withdrawal_recorded_at
       OR NEW.withdrawal_ends_at IS NOT OLD.withdrawal_ends_at OR NEW.withdrawal_last_day IS NOT OLD.withdrawal_last_day OR NEW.withdrawal_deliver_after IS NOT OLD.withdrawal_deliver_after)
     BEGIN SELECT RAISE(ABORT, 'an order''s withdrawal period is fixed once and never rewritten'); END;
   CREATE TRIGGER orders_withdrawal_record_complete BEFORE UPDATE OF withdrawal_record ON orders
     WHEN NEW.withdrawal_record IS NOT NULL AND (NEW.withdrawal_ends_at IS NULL OR NEW.withdrawal_last_day IS NULL OR NEW.withdrawal_deliver_after IS NULL OR NEW.withdrawal_recorded_at IS NULL)
     BEGIN SELECT RAISE(ABORT, 'a withdrawal record needs its end, last day and delivery instant'); END;`,
  // 27: transactional mail delivery (docs/EMAIL.md). mail_outbox becomes a delivery queue: one message per
  // idempotency key, a status ('captured' in test capture; 'queued' → 'sending' → 'sent' | 'failed' for a transport),
  // bounded retries and a sealed subject. mail_attempts keeps a diagnostic per attempt without content: no recipient,
  // body or licence token, only the outcome, a short code and a redacted detail. Additive: existing rows are captures.
  `ALTER TABLE mail_outbox ADD COLUMN idempotency_key TEXT;
   ALTER TABLE mail_outbox ADD COLUMN status TEXT NOT NULL DEFAULT 'captured' CHECK (status IN ('captured', 'queued', 'sending', 'sent', 'failed'));
   ALTER TABLE mail_outbox ADD COLUMN language TEXT;
   ALTER TABLE mail_outbox ADD COLUMN subject_sealed TEXT;
   ALTER TABLE mail_outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE mail_outbox ADD COLUMN next_attempt_at INTEGER;
   ALTER TABLE mail_outbox ADD COLUMN sent_at INTEGER;
   ALTER TABLE mail_outbox ADD COLUMN provider_message_id TEXT;
   ALTER TABLE mail_outbox ADD COLUMN last_error TEXT;
   CREATE UNIQUE INDEX mail_outbox_idempotency ON mail_outbox (idempotency_key) WHERE idempotency_key IS NOT NULL;
   CREATE INDEX mail_outbox_due ON mail_outbox (status, next_attempt_at);
   CREATE TABLE mail_attempts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     outbox_id INTEGER NOT NULL REFERENCES mail_outbox(id),
     at INTEGER NOT NULL,
     attempt INTEGER NOT NULL,
     transport TEXT NOT NULL,
     outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'retry', 'failed')),
     code TEXT,
     detail TEXT
   );
   CREATE TRIGGER mail_attempts_append_only BEFORE UPDATE ON mail_attempts BEGIN SELECT RAISE(ABORT, 'mail attempts are append-only'); END;`,
  // 28: the never-paid verification offer (St-4, docs/COMMERCIAL-READINESS-003.md). A verification store order carries
  // the founder's authorization reference; at most one per reference ever gets a payment request (one Checkout Session
  // in HCG Payments). One-time operator links reach it; verification_audit is the append-only record of creation,
  // expiry and reconciliation (ids only: no e-mail address, checkout URL or card data).
  `ALTER TABLE orders ADD COLUMN verification_ref TEXT;
   CREATE INDEX orders_verification_ref ON orders (verification_ref) WHERE verification_ref IS NOT NULL;
   CREATE TABLE verification_links (
     token_hash TEXT PRIMARY KEY,
     authorization_ref TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     used_at INTEGER,
     order_id TEXT
   );
   CREATE TABLE verification_audit (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at INTEGER NOT NULL,
     authorization_ref TEXT NOT NULL,
     order_id TEXT,
     type TEXT NOT NULL,
     detail TEXT
   );
   CREATE TRIGGER verification_audit_no_update BEFORE UPDATE ON verification_audit BEGIN SELECT RAISE(ABORT, 'the verification audit is append-only'); END;
   CREATE TRIGGER verification_audit_no_delete BEFORE DELETE ON verification_audit BEGIN SELECT RAISE(ABORT, 'the verification audit is append-only'); END;`,
  // 29: LC-F27 verification licences (licence-ceremony.ts, docs/LC-F27-VERIFICATION-LICENCE.md). A non-commercial
  // production licence for a real product (hcg-lifeos), issued by the operator command to an HCG-controlled Mac to show
  // that production licensing works. Never an order, payment, entitlement or grant; no `ent`; kept forever; revoked
  // (once) after verification, which publishes it in the signed revocation list. Each step is also in the hash-chained
  // licence_ceremony_audit. `revoke_by` is when it must be revoked at the latest (it does not expire by itself).
  `CREATE TABLE verification_licences (
     id TEXT PRIMARY KEY CHECK (id LIKE 'lic_hcgverify%'),
     kid TEXT NOT NULL,
     product_id TEXT NOT NULL CHECK (product_id NOT LIKE 'canary.%'),
     token TEXT NOT NULL,
     issued_at INTEGER NOT NULL,
     revoke_by INTEGER NOT NULL,
     authorised_by TEXT NOT NULL,
     performed_by TEXT NOT NULL,
     reason TEXT NOT NULL,
     revoked_at INTEGER,
     revoked_reason TEXT
   );
   CREATE TRIGGER verification_licences_no_delete BEFORE DELETE ON verification_licences BEGIN SELECT RAISE(ABORT, 'verification licence records are kept'); END;
   CREATE TRIGGER verification_licences_revoke_only BEFORE UPDATE ON verification_licences
     WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.kid IS NOT OLD.kid OR NEW.product_id IS NOT OLD.product_id
       OR NEW.token IS NOT OLD.token OR NEW.issued_at IS NOT OLD.issued_at OR NEW.revoke_by IS NOT OLD.revoke_by
       OR NEW.authorised_by IS NOT OLD.authorised_by OR NEW.performed_by IS NOT OLD.performed_by OR NEW.reason IS NOT OLD.reason
     BEGIN SELECT RAISE(ABORT, 'a verification licence can only be revoked, once'); END;`,
  // 30: release-verification windows (release-authority.ts, docs/RELEASE-AUTHORITY.md; founder Option A, 20 Dec 2026).
  // While a window is open, nothing of its product can be bought (every purchase path, server-side). The operator opens
  // one before an artefact of a pre-order product is published; it can be closed only once HCG Payments confirms the
  // product's commercial release, and the HCG Payments answer that allowed it is kept with it. Kept forever; at most
  // one open window per product; closed once; never reopened (a new window is a new row).
  `CREATE TABLE release_verification_windows (
     id TEXT PRIMARY KEY CHECK (id LIKE 'rvw_%'),
     product_id TEXT NOT NULL,
     opened_at INTEGER NOT NULL,
     opened_by TEXT NOT NULL,
     reason TEXT NOT NULL,
     closed_at INTEGER,
     closed_by TEXT,
     release_evidence TEXT,
     CHECK ((closed_at IS NULL AND closed_by IS NULL AND release_evidence IS NULL) OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND release_evidence IS NOT NULL))
   );
   CREATE UNIQUE INDEX release_verification_windows_one_open ON release_verification_windows (product_id) WHERE closed_at IS NULL;
   CREATE TRIGGER release_verification_windows_no_delete BEFORE DELETE ON release_verification_windows BEGIN SELECT RAISE(ABORT, 'release-verification windows are kept'); END;
   CREATE TRIGGER release_verification_windows_close_only BEFORE UPDATE ON release_verification_windows
     WHEN OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL OR NEW.id IS NOT OLD.id OR NEW.product_id IS NOT OLD.product_id
       OR NEW.opened_at IS NOT OLD.opened_at OR NEW.opened_by IS NOT OLD.opened_by OR NEW.reason IS NOT OLD.reason
     BEGIN SELECT RAISE(ABORT, 'a release-verification window can only be closed, once'); END;`,
  // 31: HCG Payments' release refusals and the first commercial release the Store saw (release-authority.ts,
  // docs/RELEASE-AUTHORITY.md §2.9; founder, 21 Dec 2026). A product HCG Payments refused (409 purchases_closed_for_release
  // or release_withdrawn), or whose release HCG Payments' feed shows held, withdrawn or moved, stays paused until a later,
  // fresh HCG Payments answer affirmatively authorises it again: never because time passed, never across a restart.
  // Both tables are kept forever. The first release is written once. A refusal record is closed once, with the HCG
  // Payments answer that closed it; a later refusal is a new row.
  `CREATE TABLE payments_release_first_reports (
     product_id TEXT PRIMARY KEY,
     released_at TEXT NOT NULL,
     first_seen_at INTEGER NOT NULL
   );
   CREATE TRIGGER payments_release_first_reports_no_delete BEFORE DELETE ON payments_release_first_reports BEGIN SELECT RAISE(ABORT, 'the first reported release is kept'); END;
   CREATE TRIGGER payments_release_first_reports_no_update BEFORE UPDATE ON payments_release_first_reports BEGIN SELECT RAISE(ABORT, 'the first reported release is never changed'); END;
   CREATE TABLE payments_release_refusals (
     id TEXT PRIMARY KEY CHECK (id LIKE 'prr_%'),
     product_id TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('release_hold', 'release_withdrawn', 'release_timestamp_changed')),
     source TEXT NOT NULL CHECK (source IN ('checkout_refusal', 'offers_feed')),
     opened_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     refusals INTEGER NOT NULL DEFAULT 0 CHECK (refusals >= 0),
     released_at_seen TEXT,
     repeated INTEGER NOT NULL DEFAULT 0 CHECK (repeated IN (0, 1)),
     cleared_at INTEGER,
     clearing_evidence TEXT,
     CHECK ((cleared_at IS NULL AND clearing_evidence IS NULL) OR (cleared_at IS NOT NULL AND clearing_evidence IS NOT NULL))
   );
   CREATE UNIQUE INDEX payments_release_refusals_one_open ON payments_release_refusals (product_id) WHERE cleared_at IS NULL;
   CREATE TRIGGER payments_release_refusals_no_delete BEFORE DELETE ON payments_release_refusals BEGIN SELECT RAISE(ABORT, 'release refusals are kept'); END;
   CREATE TRIGGER payments_release_refusals_closed_frozen BEFORE UPDATE ON payments_release_refusals
     WHEN OLD.cleared_at IS NOT NULL OR NEW.id IS NOT OLD.id OR NEW.product_id IS NOT OLD.product_id OR NEW.opened_at IS NOT OLD.opened_at
       OR NEW.source IS NOT OLD.source OR NEW.last_seen_at < OLD.last_seen_at OR NEW.refusals < OLD.refusals
     BEGIN SELECT RAISE(ABORT, 'a closed release refusal is never changed'); END;`,
  // 32: rf-s1/1 refund notices (D-9, Gate A subset: the customer's pre-order cancellation). The notice is recorded with
  // the cancellation, in the same transaction, before anything is relayed; it and every relay attempt are append-only.
  // `body` is the exact rf-s1/1 body sent to HCG Payments (and resent unchanged on a retry); `content` is the notice as
  // the Store keeps it (no free text), whose SHA-256 is `content_sha256`.
  `CREATE TABLE refund_notices (
     id TEXT PRIMARY KEY CHECK (id LIKE 'rfn_%'),
     order_id TEXT NOT NULL REFERENCES orders(id),
     notice_contract TEXT NOT NULL CHECK (notice_contract = 'rf-s1/1'),
     category TEXT NOT NULL CHECK (category = 'cancel'),
     form TEXT NOT NULL CHECK (form IN ('cancel-preorder', 'withdrawal')),
     channel TEXT NOT NULL CHECK (channel IN ('store-order-page', 'recovery-page')),
     notice_received_at INTEGER NOT NULL,
     content TEXT NOT NULL,
     content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
     terms_version TEXT NOT NULL,
     body TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE UNIQUE INDEX refund_notices_one_per_category ON refund_notices (order_id, category);
   CREATE TRIGGER refund_notices_no_update BEFORE UPDATE ON refund_notices BEGIN SELECT RAISE(ABORT, 'a refund notice is never changed'); END;
   CREATE TRIGGER refund_notices_no_delete BEFORE DELETE ON refund_notices BEGIN SELECT RAISE(ABORT, 'refund notices are kept'); END;
   CREATE TABLE refund_notice_relays (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     notice_id TEXT NOT NULL REFERENCES refund_notices(id),
     at INTEGER NOT NULL,
     outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'retry', 'refused', 'escalated')),
     http_status INTEGER,
     code TEXT
   );
   CREATE INDEX refund_notice_relays_by_notice ON refund_notice_relays (notice_id, id);
   CREATE TRIGGER refund_notice_relays_no_update BEFORE UPDATE ON refund_notice_relays BEGIN SELECT RAISE(ABORT, 'a relay attempt is never changed'); END;
   CREATE TRIGGER refund_notice_relays_no_delete BEFORE DELETE ON refund_notice_relays BEGIN SELECT RAISE(ABORT, 'relay attempts are kept'); END;`,
];

/**
 * Audit trail for sign-in, refresh and logout. `session_ref` is the first 12 hex characters of the
 * session's ID hash, enough to follow one session; `detail` is small JSON with outcomes and reasons.
 * Never pass a token, code, verifier or cookie value here.
 */
export function recordAuthEvent(db: Db, at: number, type: string, opts: { sessionHash?: string; sub?: string; detail?: Record<string, unknown> } = {}): void {
  db.prepare(`INSERT INTO auth_events (at, type, session_ref, sub, detail) VALUES (?, ?, ?, ?, ?)`).run(
    at,
    type,
    opts.sessionHash ? opts.sessionHash.slice(0, 12) : null,
    opts.sub ?? null,
    opts.detail ? JSON.stringify(opts.detail) : null,
  );
}

export type Db = DatabaseSync;

export const MIGRATION_COUNT = MIGRATIONS.length;

/** `upTo` (tests only): stop after that many migrations, to build a database as an older Store left it. */
export function openDatabase(dataDir: string, opts: { upTo?: number } = {}): Db {
  let file = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    file = join(dataDir, "hcg-store.sqlite");
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = db.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined;
  let version = row?.version ?? 0;
  if (!row) db.prepare("INSERT INTO schema_version (version) VALUES (0)").run();
  while (version < (opts.upTo ?? MIGRATIONS.length)) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[version]!);
      version += 1;
      db.prepare("UPDATE schema_version SET version = ?").run(version);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return db;
}

/** Run fn inside a transaction (node:sqlite is synchronous, so this is atomic for this process). */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
