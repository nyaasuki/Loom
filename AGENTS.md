# Loom

Loom is a self-hosted AI gateway: our console and balance system on top of LiteLLM. Read `README.md` and `docs/development.md` first.

- `web/` is the console, `server/` is its backend, `deploy/` builds the image, and `upstream/` is LiteLLM's source at the release named in `deploy/Dockerfile`.
- Build features in `server/` and `web/`. Change `upstream/` only when there is no other way, keep the change small, and list the file in `PATCHES.md`, which `scripts/upstream.py check` enforces. `upstream/AGENTS.md` holds LiteLLM's own code rules.
- Only `server/loom_server/upstream.py` may import LiteLLM internals, and only `web/src/lib/data.ts` may name its HTTP endpoints. Upgrades break there first.
- Prefer an existing LiteLLM endpoint over a new one. Add a `/loom/api` route only for what LiteLLM does not offer.
- Balance is LiteLLM's own user budget. Never keep a second copy of it. Changes go through `balance.change_balance` or `redeem.redeem`, which write the ledger row in the same SQL statement.
- Show users `/loom/api/me/models`, never `/model_group/info`: LiteLLM's own list leaves out the markup and the group ratio they pay.
- Channels are for administrators. Nothing a user can read may name a channel, provider, address or deployment: send their logs and usage through `requests.py` or `usage.py`, and extend `privacy.py` when LiteLLM adds a route or header that tells. What users read about a failed request comes from `failures.py`, with its Chinese wording in `web/src/lib/failures.ts`.
- Only `routing.py` decides which group and channel serve a request and what the group charges. Groups are checked there on every request, so a page that hides one is never the only guard.
- Background work goes in `jobs.py`. Every worker runs its loop, so claim the job with `_due` unless running it twice is harmless.
- Document every `/loom/api` route the console uses in `docs/api.md`.
- `keys.change_own_key` acts with the master key for a signed-in user. Keep its field list closed, and its ownership check in place.
- `/loom/api/registration` and `/loom/api/register` are the only routes open to visitors. Registration acts with the master key, so never pass on a field the visitor chose beyond email, password and code.
- Loom's tables live in the `loom` Postgres schema. Change them by adding a numbered file to `server/loom_server/migrations/`, never by editing one that has shipped.
- LiteLLM refuses unknown routes to non-admins. User routes depend on `current_user`, admin routes on `require_admin`.
- The interface is in Chinese and opens in light mode, whatever the system setting. Dark mode is only for users who switch to it. Amounts are in US dollars, prices per million tokens.
- New interface work uses shadcn/ui components with our own look. The current hand-written components in `web/src/ui/` stay until the planned redesign.
- Write commit messages as Conventional Commits.
- After an upgrade or a change to either side, run the live tests and the browser test in `docs/development.md`.
