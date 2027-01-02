# Loom

Loom is a self-hosted AI gateway: our console and balance system on top of LiteLLM. Read `README.md` and `docs/development.md` first.

- `web/` is the console, `server/` is its backend, `deploy/` builds the image, and `upstream/` is LiteLLM's source at the release named in `deploy/Dockerfile`.
- Build features in `server/` and `web/`. Change `upstream/` only when there is no other way, keep the change small, and list the file in `PATCHES.md`, which `scripts/upstream.py check` enforces. `upstream/AGENTS.md` holds LiteLLM's own code rules.
- Only `server/loom_server/upstream.py` may import LiteLLM internals, and only `web/src/lib/data.ts` may name its HTTP endpoints. Upgrades break there first.
- Prefer an existing LiteLLM endpoint over a new one. Add a `/loom/api` route only for what LiteLLM does not offer.
- Balance is LiteLLM's own user or team budget. Never keep a second copy of it. Changes go through `balance.py`, `redeem.redeem` or `payments.py`, which write the ledger row in the same SQL statement.
- Never credit a payment because a browser or webhook says so. `payments.py` asks Stripe first, every time.
- Do not turn on or work around LiteLLM's enterprise features. Team roles and the record of administrators' changes are our own, in `teams.py` and `operations.py`.
- A team's key has no LiteLLM user, or the member would pay as well. Its metadata names who made it, and group access follows that person.
- Show users `/loom/api/me/models`, never `/model_group/info`: LiteLLM's own list leaves out the markup and the group ratio they pay.
- Channels are for administrators. Nothing a user can read may name a channel, provider, address or deployment: send their logs and usage through `requests.py` or `usage.py`, and extend `privacy.py` when LiteLLM adds a route or header that tells. What users read about a failed request comes from `failures.py`, with its Chinese wording in `web/src/lib/failures.ts`.
- `following.py` changes a channel's models without anyone asking. It may add models and switch them off or on again, but never deletes one, never sells one without a price, and never overrules an administrator.
- `official.py` prices a model bought through a relay by its maker's row. Only an exact name counts: a model without a price is better than one with a wrong price.
- `off_peak_pricing` in the price table lowers a price at certain hours. Loom leaves it out unless an administrator turned it on, and then every page that shows a price shows both.
- A model has at most one tag, the first in `tags.py`'s list whose keyword is in its name. Tags carry the markup, and a key orders its groups for each tag. Never store which tags a group has: they follow from its models.
- Only `routing.py` decides which group and channel serve a request and what the group charges. A request tries each channel once, so a group that adds no channel is no backup: tell that by `sources`, which must never name a channel. Groups are checked there on every request, so a page that hides one is never the only guard.
- LiteLLM has several request formats, and each keeps what Loom needs in another place. After touching billing or the request trail, check chat, `/v1/messages`, `/v1/responses`, Google's format and decisions, streamed too. Never read the deployment that sets the price from metadata, which a caller can write.
- Background work goes in `jobs.py`. Every worker runs its loop, so claim the job with `_due` unless running it twice is harmless.
- Document every `/loom/api` route the console uses in `docs/api.md`.
- `keys.change_own_key` acts with the master key for a signed-in user. Keep its field list closed, and its ownership check in place.
- Routes open to visitors: `/features`, `/registration`, `/register`, `/register/email-code`, `/password/forgot`, `/password/reset` and `/payments/stripe`. Registration acts with the master key, so never pass on a field the visitor chose beyond email, password and code. Limit how often each can be called, and never let an answer tell whether an account exists.
- `operations.py` records only the values of fields listed in `_SAFE`. Add a field there only if it can never hold a secret.
- Loom's tables live in the `loom` Postgres schema. Change them by adding a numbered file to `server/loom_server/migrations/`, never by editing one that has shipped.
- LiteLLM refuses unknown routes to non-admins. User routes depend on `current_user`, admin routes on `require_admin`.
- The interface is in Chinese and opens in light mode, whatever the system setting. Dark mode is only for users who switch to it. Amounts are in US dollars, prices per million tokens.
- The interface is made of dots. `web/src/dots/` draws them on one canvas behind the page, `web/src/pictures/` turns data into them, and `Stage` or `Meter` puts them on a page. Every picture needs a label in words, and must also work with motion turned off.
- `web/src/components/ui/` holds shadcn/ui components with our own look, written by hand in its conventions. `web/src/ui/` and `web/src/components/` build on them. Use these before adding another component, and `Glyph` for marks, not an icon set.
- Words in the interface are short, plain and professional. Do not explain what a label already says. Explain only what costs money, loses data, affects security or is needed to fill in a field.
- A page opens with one sentence that says the most important fact. Saving sits at the foot of a sheet, and deleting has its own row that asks once more (`Danger`).
- Write commit messages as Conventional Commits.
- After an upgrade or a change to either side, run the live tests and the browser test in `docs/development.md`.
