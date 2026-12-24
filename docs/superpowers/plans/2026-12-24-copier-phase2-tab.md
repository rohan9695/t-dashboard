# Copier Phase 2: Dashboard Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a new `/copier` page where the trader sets up copy groups and sends arm, disarm and flatten commands. It sits behind a flag that is off in production, and it is proven against a sandbox fake addon.

**Architecture:**
- **Pure logic.** `lib/copier/logic.ts` has no imports, so it can be unit tested with plain `node --test`. It ports the phase 1 C# `ConfigValidator` rules and the flatten-target rules.
- **API routes.** Four routes under `app/api/copier/`, each guarded by `copierEnabled()`, which returns 404 when the flag is off. They read and write three Supabase tables plus a single-row config document.
- **Test mocks.** The mock Supabase gains a copier module with a fake addon. It applies or refuses commands after a delay, so pending, applied, rejected and "not applied" can all be seen without NinjaTrader.

**Tech Stack:** Next.js 15 App Router, React client components, Tailwind, Supabase PostgREST via `createServiceClient`, node:test, and Playwright (the existing `test/browser.mjs` helpers).

**Spec:** `docs/superpowers/specs/2026-12-23-trade-copier-design.md` (§5, §7.2, §7.3, §7.5, §7.6, §7.7 point 3, §9.4, §10 phase 2).

## Global Constraints

- **Leave the current dashboard alone.** No existing file under `app/`, `components/`, `lib/` or `middleware.ts` is modified, with one exception. Allowed edits to existing files are only:
  - `app/page.tsx`: the "Copier →" entry button the user asked for on 2026-12-24 (Task 2). It renders **only** when `copierEnabled(...)` is true, so with the flag off the main page's HTML is unchanged.
  - `test/mocks/supabase.mjs`: one import line and one delegate line.
  - The copier's own `.github/workflows/copier.yml` and `docs/superpowers/**`.

  Enforced by `scripts/check-copier-isolation.mjs` (Task 2).
- **Flag:**
  - `COPIER_ENABLED` must be `'1'` to switch the feature on, and it is unset in production.
  - With the flag off, `/copier` and every `/api/copier/*` route return **404**.
  - A sandbox-only override is the cookie `td_copier_sandbox=1`. It counts only when `SANDBOX_MODE === '1'`, which no deploy ever sets.
- **Runtime:** no `export const runtime = 'edge'` on any copier route (CLAUDE.md rule 6).
- **Supabase:**
  - `supabase/migrations/008_copier.sql` is written in this phase and **not applied** (rule 14). Nothing in production calls these routes while the flag is off.
  - No anon access: enable RLS and add no policies.
- **Auth:** `/api/copier/*` is already behind `middleware.ts` (session cookie or API key). The page is wrapped in the existing `WebAuthnGate`.
- **Config limits:** these match C# `ConfigValidator` exactly.
  - Multiplier is a whole number from 1 to 10. Max qty is a whole number from 1 to 100.
  - A follower can't follow itself or appear twice in one group.
  - An account may lead only one **enabled** group.
  - An account may follow many groups. That's allowed: A→B,C plus B→C, and C gets one copy.
- **Command kinds** (exact C# enum names): `ArmGroup`, `DisarmGroup`, `DisarmAll`, `ArmFollower`, `DisarmFollower`, `Flatten`, `FlattenAll`, `FlattenPA`.
- **Display timing:**
  - A command still `pending` after **10 s** is shown as **"not applied"**, never as done.
  - Command expiry (60 s, flatten 15 s) is the addon's job. The tab shows `expired` only when the row says so.
- **Real-money account:**
  - An account whose id contains `PINNED_ACCOUNT` (`'2330283'`, from `lib/account-groups.ts`) shows a "REAL MONEY" label.
  - **Arming** it needs a second confirm. **Disarming** it is one tap.
- **Flatten:**
  - **FlattenAll** closes the leaders and all followers of **enabled** groups. **FlattenPA** closes every non-hidden account whose `groupOf(id).key === 'PA'`.
  - Both leave out the `skipFlattenAll` list, which is empty by default, and their confirm prompt names every skipped account.
  - Per-account Flatten ignores the skip list.
- **Scale:** the page must stay usable with 100 accounts. Status comes from **one** GET per poll, never one request per account.
- **Polling:** the page polls `GET /api/copier/state` every 3 s and skips a tick if the last one is still in flight (same rule as `RealtimeProvider`).

## Review Focus

1. **Two browser tabs editing config at once.** The second save must get a 409 with "config changed elsewhere, reload". It must not silently overwrite the first (Task 3 test `config_save_conflict_409`).
2. **The addon is silent (PC off).** Commands go from pending to "not applied" after 10 s, and the header says the copier is offline when the heartbeat is older than 2 minutes. It must never show "applied" (Task 5 test `silent_addon_shows_not_applied`).
3. **Account names with odd case or spaces.** For example `apex…089` typed against `APEX…089`. Matching is case-insensitive like C# `Acct.Cmp`, and whitespace is trimmed (Task 1 test `validate_case_insensitive_duplicates`).
4. **A flatten confirm opened, then the config changes before you tap OK.** The command is sent by kind, and the addon recomputes the targets, so the confirm list is only a preview. The confirm text says "as of now" (Task 5 test `flatten_all_confirm_lists_and_skips`).
5. **A malformed config row in the DB** (empty, or missing `groups`). `GET /state` returns an empty config plus a visible `configError`, never a 500 or a blank page (Task 3 test `state_bad_config_row_reports_error`).

---

### Task 1: Pure copier logic

**Files:**
- Create: `lib/copier/logic.ts`
- Test: `test/unit/copier-logic.test.mjs`

**Interfaces:**
- Produces (all exported from `lib/copier/logic.ts`, no imports in the file):
  - `type Mode = 'off' | 'shadow' | 'live'`
  - `interface Member { account: string; multiplier: number; maxQty: number; enabled: boolean }`
  - `interface Group { id: string; name: string; leader: string; enabled: boolean; mode: Mode; followers: Member[] }`
  - `interface CopierConfig { groups: Group[]; skipFlattenAll: string[] }`
  - `const EMPTY_CONFIG: CopierConfig`
  - `const COMMAND_KINDS` (the 8 names, as a readonly tuple); `type CommandKind`
  - `const LIMITS = { minMultiplier: 1, maxMultiplier: 10, minMaxQty: 1, maxMaxQty: 100, maxGroups: 20, maxFollowers: 100, maxName: 40 }`
  - `sameAccount(a: string, b: string): boolean`: trimmed, case-insensitive
  - `validateConfig(c: unknown): string[]`: an empty list means valid
  - `normalizeConfig(c: CopierConfig): CopierConfig`: trims account ids and names
  - `groupsFollowing(config: CopierConfig, account: string): Group[]`: enabled groups the account follows
  - `flattenTargets(kind: 'FlattenAll' | 'FlattenPA', config: CopierConfig, liveAccounts: string[], isPA: (id: string) => boolean): { close: string[]; skipped: string[] }`
  - `isRealMoney(account: string, pinned: string): boolean`
  - `type ShownStatus = 'pending' | 'applied' | 'rejected' | 'expired' | 'not applied'`
  - `shownStatus(cmd: { status: string; created_at: string }, nowMs: number): ShownStatus`
  - `const NOT_APPLIED_AFTER_MS = 10_000`

- [ ] **Step 1: Write the failing tests**

```js
import { groupOf, PINNED_ACCOUNT } from '../../lib/account-groups.ts'
import { validateConfig, flattenTargets, shownStatus, groupsFollowing, isRealMoney, sameAccount, EMPTY_CONFIG } from '../../lib/copier/logic.ts'
const m = (account, o = {}) => ({ account, multiplier: 1, maxQty: 10, enabled: true, ...o })
const g = (id, leader, followers, o = {}) => ({ id, name: id, leader, enabled: true, mode: 'off', followers, ...o })

test('valid_two_groups_sharing_a_follower')        // A→B,C + B→C : validateConfig(...) deepEqual []
test('validate_self_follow')                        // errors includes 'A cannot follow itself in group g1'
test('validate_case_insensitive_duplicates')        // followers 'apex1',' APEX1 ' → includes 'APEX1 is in group g1 twice' (trimmed, case-insensitive match)
test('validate_multiplier_bounds')                  // 0 and 11 → 'B multiplier 0 must be 1-10' / '… 11 must be 1-10'; 2.5 → 'B multiplier 2.5 must be a whole number'
test('validate_maxqty_bounds')                      // 0 and 101 → 'B max qty 0 must be 1-100'
test('validate_two_enabled_groups_same_leader')     // includes 'A leads more than one enabled group (g1, g2)'; with g2.enabled=false → []
test('validate_bad_mode_and_shape')                 // mode 'turbo' → 'group g1 mode must be off, shadow or live'; validateConfig(null) → ['config is empty']; {groups:'x'} → ['config is empty']
test('validate_duplicate_group_id_and_missing_leader') // 'group id g1 is used twice', 'group g2 has no leader'
test('flatten_all_enabled_groups_minus_skip')       // groups g1(A→B,C) g2 disabled (D→E); skip [C] → close [A,B], skipped [C]; D,E absent
test('flatten_pa_uses_live_accounts')               // live ['PAAPEX1','PAAPEX2','APEX3'], skip ['PAAPEX2'] → close ['PAAPEX1'], skipped ['PAAPEX2'] (isPA = id => groupOf(id).key === 'PA')
test('shown_status_not_applied_after_10s')          // pending at t → 'pending' at t+9999, 'not applied' at t+10000; 'applied'/'rejected'/'expired' pass through regardless of age
test('groups_following_only_enabled')               // C follows g1 (enabled) and g2 (disabled) → ['g1']
test('real_money_match')                            // isRealMoney('APEX-2330283-x', PINNED_ACCOUNT) true; 'APEX1' false
```

Error strings copy the C# ones verbatim (`nt8/copier/core/Config.cs`) plus three new ones: the "whole number" one, the mode one, and `'too many groups (max 20)'`, `'group g1 has more than 100 followers'`, `'group g1 name is longer than 40 characters'`. In error strings, accounts are written exactly as typed but trimmed.

- [ ] **Step 2: Run to verify fail**

Run: `node --test test/unit/copier-logic.test.mjs`
Expected: FAIL, "Cannot find module … lib/copier/logic.ts"

- [ ] **Step 3: Implement `lib/copier/logic.ts`** with the interface above. Only erasable TypeScript syntax (no enums, no namespaces), because the tests run it through Node's type stripping. `flattenTargets` returns lists de-duplicated case-insensitively, in first-seen order.

- [ ] **Step 4: Run to verify pass**

Run: `node --test test/unit/copier-logic.test.mjs` then `npx tsc --noEmit`
Expected: all pass; tsc clean

- [ ] **Step 5: Commit** `git commit -m "Add copier config logic for the dashboard tab"`

---

### Task 2: Flag, 404 gate, page shell, isolation check

**Files:**
- Create: `lib/copier/flag.ts`, `app/copier/page.tsx`, `app/api/copier/sandbox-on/route.ts`, `scripts/check-copier-isolation.mjs`, `.github/workflows/copier-isolation.yml`
- Modify: `app/page.tsx`. Next to the existing "Daily summary →" link, add `{copierOn && <Link href="/copier" prefetch={false} …same classes…>Copier →</Link>}`. Here `copierOn = copierEnabled(cookieStore.get(COPIER_COOKIE)?.value)` is computed in `DashboardPage`. Nothing else in the file changes.
- Test: `test/integration/copier-gate.test.mjs`

**Interfaces:**
- Produces:
  - `copierEnabled(cookieValue: string | undefined): boolean` in `lib/copier/flag.ts`. It returns `process.env.COPIER_ENABLED === '1' || (process.env.SANDBOX_MODE === '1' && cookieValue === '1')`.
  - `const COPIER_COOKIE = 'td_copier_sandbox'`.
  - Every copier route and the page call `copierEnabled(<cookie td_copier_sandbox>)` first and call `notFound()` (page) or return `new NextResponse('Not Found', { status: 404 })` (routes).
- `app/copier/page.tsx`: a server component. After the flag check it renders `<WebAuthnGate><CopierTab /></WebAuthnGate>`. In this task `CopierTab` is a placeholder `<h1>Copier</h1>`; Task 4 replaces it with `components/copier/CopierTab.tsx`.
- `GET /api/copier/sandbox-on`:
  - Returns 404 unless `SANDBOX_MODE === '1'` **and** the caller is on a private or loopback address (same rule as `app/api/auth/sandbox-login`, copied into the route because that helper isn't exported).
  - Otherwise it sets cookie `td_copier_sandbox=1` (path `/`, httpOnly, sameSite lax) and redirects to `/copier`.
  - This route does **not** call `copierEnabled` itself, since it is what turns the flag on.
- `scripts/check-copier-isolation.mjs <baseRef>`:
  - Lists the files that `git diff --name-only --diff-filter=MDR <baseRef>...HEAD` reports.
  - Exits 1 and names any file outside the allowlist: `app/page.tsx`, `test/mocks/supabase.mjs`, `.github/workflows/copier.yml`, `.github/workflows/copier-isolation.yml`, `docs/superpowers/**`, `nt8/copier/**`.
- `copier-isolation.yml`:
  - Runs on `pull_request` only, with `fetch-depth: 0`, and runs `node scripts/check-copier-isolation.mjs origin/${{ github.base_ref }}`.
  - Permissions: `contents: read`.
  - Job `if:` limits it to head branches starting with `copier-`, so other PRs (like deploy fixes) are not judged by the copier rule.

- [ ] **Step 1: Write the failing tests** (`copier-gate.test.mjs`, using `APP`, `getJson`, `postJson` from `test/helpers.mjs`):

```js
test('flag_off_page_404')            // fetch(`${APP}/copier`) with a valid td_session cookie → 404
test('flag_off_api_404')             // getJson('/api/copier/state') → 404; postJson('/api/copier/command', {kind:'DisarmAll'}) → 404; PUT /api/copier/config → 404
test('flag_off_main_page_has_no_copier_link') // GET / html does not include 'href="/copier"'
test('flag_on_main_page_has_copier_button') // with the sandbox cookie, GET / html includes 'href="/copier"' and 'Copier →'
test('sandbox_cookie_turns_it_on')   // same requests with Cookie 'td_copier_sandbox=1' + session → page 200 and contains 'Copier'
test('sandbox_on_route_sets_cookie') // GET /api/copier/sandbox-on (session cookie, redirect:'manual') → 307/308, set-cookie includes 'td_copier_sandbox=1'
```

Also add `test/unit/copier-isolation.test.mjs`. It runs the script logic as an exported `outsideAllowlist(files: string[]): string[]`:
- `['app/page.tsx']` → `['app/page.tsx']`
- `['nt8/copier/core/Engine.cs', 'test/mocks/supabase.mjs']` → `[]`

- [ ] **Step 2: Run to verify fail**

Run: `npm run test:quick -- --test-name-pattern=flag_` (if the runner doesn't forward the pattern, run `npm run test:quick` and read the copier-gate lines)
Expected: `sandbox_cookie_turns_it_on` and `sandbox_on_route_sets_cookie` FAIL (404). The flag-off tests already pass, because nothing exists yet. That is expected: they are the regression gate.

- [ ] **Step 3: Implement** the files above.

- [ ] **Step 4: Run to verify pass**

Run: `npm run test:unit && npm run test:quick` then `node scripts/check-copier-isolation.mjs origin/main`
Expected: all green; isolation prints `ok: N files, all inside the copier allowlist`

- [ ] **Step 5: Commit** `git commit -m "Add copier feature flag, 404 gate and isolation check"`

---

### Task 3: Storage, mock with fake addon, API routes

**Files:**
- Create: `supabase/migrations/008_copier.sql`, `lib/copier/store.ts`, `app/api/copier/state/route.ts`, `app/api/copier/config/route.ts`, `app/api/copier/command/route.ts`, `app/api/copier/alerts/route.ts`, `test/mocks/copier.mjs`
- Modify: `test/mocks/supabase.mjs`. Add `import { handleCopier } from './copier.mjs'` and, first line inside the request handler: `if (await handleCopier(req, res, url, send, readBody)) return`.
- Test: `test/integration/copier-api.test.mjs`

**Schema (`008_copier.sql`):** a ruling against spec §7.2. The config is **one JSONB document** instead of the separate `copier_groups` and `copier_members` tables. One row means one write, so the save is atomic, it versions cleanly, and the addon reads a single row. All tables get `enable row level security` and no policies.

- `copier_config (id int primary key check (id = 1), version bigint not null, config jsonb not null, updated_at timestamptz not null default now())`. Seed it with `(1, 0, '{"groups":[],"skipFlattenAll":[]}')`.
- `copier_heartbeat (id int primary key check (id = 1), seen_at timestamptz, applied_version bigint, mode_note text)`. Only the addon writes it.
- `copier_state (account_id text primary key, armed bool, expected_pos int, actual_pos int, working_orders int, flatten_status text, last_error text, updated_at timestamptz)`. Only the addon writes it.
- `copier_commands (id uuid primary key default gen_random_uuid(), kind text not null check (kind in (<8 kinds>)), group_id text, account_id text, created_at timestamptz not null default now(), status text not null default 'pending' check (status in ('pending','applied','rejected','expired')), reason text, applied_at timestamptz)`, plus an index on `created_at desc`.
- `copier_alerts (id bigserial primary key, kind text not null, account_id text, message text not null, urgent bool not null default false, created_at timestamptz not null default now(), read_at timestamptz)`.
- `copier_log (id bigserial primary key, at timestamptz not null default now(), kind text not null, account_id text, group_id text, detail jsonb)`. Phase 3 writes it; the tab doesn't read it yet.

**Interfaces:**
- Consumes: `CopierConfig`, `validateConfig`, `normalizeConfig`, `EMPTY_CONFIG`, `COMMAND_KINDS` (Task 1), `copierEnabled`, `COPIER_COOKIE` (Task 2), `createServiceClient` (`lib/supabase/server.ts`).
- Produces (JSON shapes the UI relies on):
  - `GET /api/copier/state` → `{ config: CopierConfig, version: number, configError: string | null, accounts: { account_id: string }[], state: CopierStateRow[], heartbeat: { seen_at: string | null, applied_version: number | null } | null, commands: CommandRow[], alerts: AlertRow[], now: string }`.
    - `accounts` = non-hidden rows of `accounts`, ordered by id, `select=account_id`.
    - `commands` = the latest 50.
    - `alerts` = unread only (`read_at is null`), newest first, max 100.
  - `PUT /api/copier/config` with body `{ version: number, config: CopierConfig }` →
    - `400 { errors: string[] }` if invalid.
    - `409 { error: 'config changed elsewhere, reload' }` if `version` isn't current. Do it as a conditional `update … eq('id',1).eq('version', version)` returning rows: 0 rows means 409.
    - `200 { version: number }` on success (old + 1).
  - `POST /api/copier/command` with body `{ kind, groupId?, account? }` → `400 { error }` when:
    - the kind is unknown;
    - `groupId` is missing for `ArmGroup`, `DisarmGroup`, `ArmFollower` or `DisarmFollower`;
    - `account` is missing for `ArmFollower`, `DisarmFollower` or `Flatten`.

    Otherwise `200 { id }`. `created_at` is set by the database, not the client.
  - `POST /api/copier/alerts` with body `{ ids: number[] }` (empty means all) → `200 { read: number }`. Sets `read_at = now()`.
  - Types `CopierStateRow`, `CommandRow` and `AlertRow` are exported from `lib/copier/store.ts` and mirror the columns.
- `test/mocks/copier.mjs`:
  - Holds the copier tables in memory and implements exactly the PostgREST calls above, including `version=eq.N` on PATCH, `read_at=is.null`, and `order`/`limit`.
  - `/__reset` clears it and returns `false`, so the main mock's reset still runs.
  - Control routes:
    - `/__copier/addon?mode=apply|reject|silent` (default `apply`)
    - `/__copier/seed` (POST `{ state?, alerts?, heartbeat?, configRow? }`)
    - `/__copier/commands` (GET, for asserting)
  - **Fake addon:**
    - When a command is inserted and the mode is `apply` or `reject`, after **800 ms** it sets status `applied`, or `rejected` with reason `'sandbox: refused'`. In `silent` it does nothing.
    - After a config save in a non-silent mode, after 800 ms it sets `heartbeat = { seen_at: now, applied_version: version }`.
    - It also refreshes `heartbeat.seen_at` on every state GET unless silent.

- [ ] **Step 1: Write the failing tests** (`copier-api.test.mjs`; all requests send the `td_copier_sandbox=1` cookie plus the `X-Api-Key`):

```js
test('state_empty_defaults')                 // GET state → config deepEqual {groups:[],skipFlattenAll:[]}, version 0, configError null
test('config_save_valid_bumps_version')      // PUT {version:0, config:A→B} → 200 {version:1}; GET state → version 1, config.groups[0].leader 'A'
test('config_save_invalid_400')              // A follows A → 400, errors includes 'A cannot follow itself in group g1'; version unchanged
test('config_save_conflict_409')             // two PUTs both with version 0 → first 200, second 409 'config changed elsewhere, reload'
test('command_insert_and_fake_addon_applies')// POST {kind:'DisarmAll'} → {id}; after 1500ms GET state → commands[0] {id, status:'applied'}
test('command_rejected_mode')                // /__copier/addon?mode=reject → status 'rejected', reason 'sandbox: refused'
test('command_validation')                   // {kind:'Nuke'} → 400; {kind:'Flatten'} (no account) → 400; {kind:'ArmGroup'} → 400
test('alerts_unread_and_mark_read')          // seed 2 alerts → state.alerts length 2; POST alerts {ids:[first]} → length 1; POST {ids:[]} → 0
test('state_bad_config_row_reports_error')   // seed configRow {config:{}} → 200, config EMPTY_CONFIG, configError 'stored config is invalid: config is empty'
test('state_lists_live_accounts_only')       // seed accounts X (hidden:true), Y → accounts [{account_id:'Y'}]
```

- [ ] **Step 2: Run to verify fail**

Run: `npm run test:quick`
Expected: copier-api tests FAIL (404 from routes that don't exist yet); every other suite green.

- [ ] **Step 3: Implement** the migration, `store.ts` (data access only, so the routes stay thin), the four routes and the mock. In the routes, a Supabase error returns `502 { error: <message> }`, never a silent `[]` (CLAUDE.md rule 11).

- [ ] **Step 4: Run to verify pass**

Run: `npm run test:quick && npx tsc --noEmit && npm run build`
Expected: all green, build succeeds

- [ ] **Step 5: Commit** `git commit -m "Add copier storage, API routes and sandbox fake addon"`

---

### Task 4: Groups and followers UI

**Files:**
- Create: `components/copier/CopierTab.tsx` (owns polling and state), `components/copier/GroupTabs.tsx`, `components/copier/GroupPanel.tsx`, `components/copier/AddAccounts.tsx`, `components/copier/useCopierState.ts`
- Modify: `app/copier/page.tsx`. Swap the placeholder for `<CopierTab />`. This file is ours, from Task 2.
- Test: `test/integration/copier.ui.test.mjs`

**Interfaces:**
- Consumes: the Task 3 JSON shapes; `validateConfig`, `groupsFollowing`, `isRealMoney`, `LIMITS` (Task 1); `PINNED_ACCOUNT`, `shortId`, `groupOf` (`lib/account-groups.ts`).
- Produces:
  - `useCopierState(): { data: StateResponse | null; error: string | null; refresh(): Promise<void>; saveConfig(next: CopierConfig): Promise<{ ok: true } | { ok: false; errors: string[] }>; send(cmd: { kind: CommandKind; groupId?: string; account?: string }): Promise<string | null> }`
  - `saveConfig` validates on the client first with `validateConfig` and shows those errors without calling the server. On 409 it refreshes and returns `errors: ['config changed elsewhere, reload']`.
- Layout follows the §7.3 sketch:
  - Group tabs, plus "+ New group".
  - Leader picker (a select of `accounts`), Mode `off | shadow | live`, and an On/Off switch.
  - The follower list. Each row shows the `shortId`, ×multiplier (select 1–10), max (number 1–100), state (`synced`, `MISMATCH` when `expected_pos !== actual_pos`, or `no data`), and `[×]`.
- **"+ Add accounts"** opens a sheet:
  - A search box, prefix chips `All | PA | APEX | LUCID` (from `groupOf(id).key`), and "Select all shown".
  - The leader and the existing followers are hidden.
  - An account in other enabled groups shows grey text "also in <group names>" but **stays selectable** (multi-group following is allowed).
  - "Add N" saves once.
- **"×"** on a follower opens a confirm. If `state.actual_pos !== 0`, the confirm says: "<id> holds <n>. Removing it stops copying — its position stays open."
- Every change calls `saveConfig` once. While saving, the panel shows "Saving…". Afterwards it shows "Waiting for copier…" until `heartbeat.applied_version >= version`, and "Not applied — copier offline?" after 10 s.
- Use `data-testid` on: `group-tab-<id>`, `new-group`, `leader-select`, `mode-<mode>`, `group-enabled`, `follower-row-<account>`, `add-accounts`, `add-search`, `add-chip-<KEY>`, `add-select-all`, `add-confirm`, `remove-<account>`, `config-status`, `config-errors`, `real-money-<account>`.

- [ ] **Step 1: Write the failing tests** (Playwright via `openDashboard`, then set cookie `td_copier_sandbox=1` and go to `${APP}/copier`):

```js
test('create_group_and_add_followers')     // seed accounts A,B,C; new group → leader A → add B,C → rows follower-row-B/C visible; config-status ends 'Applied' (fake addon)
test('hundred_accounts_select_all_pa')     // seed 60 PAAPEX + 40 APEX; add sheet, chip PA, select all, confirm → 60 follower rows; one GET /api/copier/state per poll tick (count requests over 7s ≤ 3)
test('invalid_multiplier_never_saved')     // set max qty to 0 → config-errors shows 'max qty 0 must be 1-100'; /__copier config version unchanged
test('remove_follower_holding_warns')      // seed state B actual_pos 2; remove B → confirm text includes 'holds 2' and 'position stays open'
test('follower_in_other_group_greyed_but_selectable') // g1 A→C exists; in g2 (leader B) add sheet shows C with 'also in g1' and C can be added
test('real_money_label')                   // account 'APEX2330283X' row shows real-money-APEX2330283X 'REAL MONEY'
test('second_tab_conflict_message')        // save via API behind the page's back, then edit in page → config-errors 'config changed elsewhere, reload'
```

- [ ] **Step 2: Run to verify fail.** Run: `npm run test:quick`. Expected: copier.ui tests FAIL (placeholder page).

- [ ] **Step 3: Implement** the components. Phone first, at a 390 px width: rows are a single line, with tap targets of at least 36 px (matching the existing `min-h-[36px]`).

- [ ] **Step 4: Run to verify pass.** Run: `npm run test:quick && npx tsc --noEmit`. Expected: green.

- [ ] **Step 5: Commit** `git commit -m "Add copier groups and followers UI"`

---

### Task 5: Arm, disarm and flatten controls with command status

**Files:**
- Create: `components/copier/Controls.tsx`, `components/copier/ConfirmSheet.tsx`, `components/copier/CommandStatus.tsx`
- Modify: `components/copier/GroupPanel.tsx`, `components/copier/CopierTab.tsx` (ours, Task 4)
- Test: `test/integration/copier.ui.test.mjs` (add to it)

**Interfaces:**
- Consumes: `send`, `data` (Task 4); `flattenTargets`, `shownStatus`, `isRealMoney` (Task 1); `groupOf`, `PINNED_ACCOUNT`.
- **Top of the tab, pinned:**
  - If any live account `isRealMoney`, show a red "Flatten <shortId> (REAL MONEY)" button (`data-testid="flatten-real"`).
  - Then **Flatten all** (`flatten-all`) and **Flatten all PA** (`flatten-pa`), then **Stop copying all** (`disarm-all`, kind `DisarmAll`).
- **Per group:** "Arm group" or "Disarm group" (`arm-group` / `disarm-group`).
- **Per follower row:**
  - An Arm/Disarm toggle (`arm-<account>`), kinds `ArmFollower` / `DisarmFollower`.
  - A Flatten button (`flatten-<account>`), kind `Flatten`. The confirm says: "Close <id>'s position and cancel its orders? This also disarms it."
  - A "Skip in flatten all" switch (`skip-<account>`). It is a config edit to `skipFlattenAll`, OFF by default.
- **Confirms:** each confirm shows exact text. Required strings:
  - **Flatten all:** "Close these N accounts (as of now):" followed by the list, then "Skipping: …" if anything is skipped.
  - **Flatten PA:** the same pattern, with "PA accounts".
  - **Arming a real-money account:** a second confirm, "This is a REAL MONEY account. Arm it anyway?" This applies to ArmFollower for it, and to ArmGroup when the group's followers or leader include it.
  - **Disarming:** never a confirm.
- `CommandStatus` lists the last 5 commands sent from this page with `shownStatus(…)`:
  - `pending` is grey, `applied` green, `rejected` red with the reason, `not applied` amber with "copier didn't answer", and `expired` amber.
  - Test ids are `cmd-<id>`, with text containing the shown status.
- **Header copier line** (`copier-online`):
  - "Copier online" when `heartbeat.seen_at` is within 2 min of `now`. Otherwise "Copier offline — last seen <relative time>", or "Copier never connected" when it's null.
  - Commands are still sent when offline: the addon decides about expiry.
- **Ruling, approved by the user 2026-12-24:** spec §7.3 asks for Face ID on arming, going live and stop-all. This phase uses confirm sheets only. Face ID step-up is a new auth flow, and the user has asked for auth changes to be thought through separately. Nothing acts on these commands until phase 3, so it's added before phase 3 can act on anything.

- [ ] **Step 1: Write the failing tests:**

```js
test('flatten_all_confirm_lists_and_skips')   // g1 A→B,C, skip C → confirm text includes 'Close these 2 accounts (as of now)', 'A','B', 'Skipping: C'; OK → cmd row shows 'applied'
test('flatten_pa_confirm_lists_pa_only')      // live PAAPEX1, PAAPEX2, APEX3 → confirm lists 2 PA, not APEX3
test('pinned_real_money_flatten_button')      // live APEX2330283X → flatten-real visible at top; tap+OK → POST {kind:'Flatten', account:'APEX2330283X'}
test('arm_real_money_needs_second_confirm')   // follower APEX2330283X: arm → first confirm → second 'REAL MONEY' confirm → command sent; disarm → sent with no confirm
test('silent_addon_shows_not_applied')        // addon silent; DisarmAll → 'pending' then, after 10s, 'not applied'; never 'applied'
test('rejected_shows_reason')                 // addon reject → cmd shows 'rejected' and 'sandbox: refused'
test('offline_header')                        // addon silent + seed heartbeat seen_at 5 min ago → copier-online text starts 'Copier offline'
test('skip_toggle_default_off_and_saves')     // skip-B unchecked by default; toggle → config.skipFlattenAll ['B']
```

- [ ] **Step 2: Run to verify fail.** Run: `npm run test:quick`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass.** Run: `npm run test:quick && npx tsc --noEmit`. Expected: green.
- [ ] **Step 5: Commit** `git commit -m "Add copier arm, disarm and flatten controls"`

---

### Task 6: Unread alerts list, docs, full gate

**Files:**
- Create: `components/copier/AlertsList.tsx`, `nt8/copier/PHASE2-REPORT.md`
- Modify: `components/copier/CopierTab.tsx` (ours); `docs/superpowers/specs/2026-12-23-trade-copier-design.md`
  - §10 phase 3 row: "NT8, Sim accounts" becomes "NT8, combine/eval accounts (user decision 2026-12-24), smallest size". Record this under §11 as answered too.
  - §7.2: note the single-JSONB config ruling.
- Modify: `.github/workflows/copier.yml`. Add the copier web paths to its `paths:` filter: `lib/copier/**`, `app/copier/**`, `app/api/copier/**`, `components/copier/**`, `test/**/copier*`, `test/mocks/copier.mjs`. No new jobs are needed: `ci.yml` already runs every `test/integration/*.test.mjs`.
- Test: `test/integration/copier.ui.test.mjs` (add to it)

**Interfaces:**
- `AlertsList` sits at the top of the tab, above the flatten buttons, and shows `data.alerts`:
  - The urgent ones in red first. Each shows the message, account and relative time.
  - "Mark read" on each item (`alert-read-<id>`) and "Mark all read" (`alerts-read-all`).
  - The heading shows the count: "Unread alerts (N)".
  - It is hidden when there are none.
- `PHASE2-REPORT.md`, in short plain words:
  - What's built and the test counts.
  - The phone click-through steps: `npm run sandbox`, open `http://<lan>:3100/api/auth/sandbox-login`, then `http://<lan>:3100/api/copier/sandbox-on`.
  - What's deferred (Face ID step-up, applying migration 008).
  - The rulings.

- [ ] **Step 1: Write the failing tests:**

```js
test('alerts_unread_list_urgent_first')   // seed alerts normal(older) + urgent(newer, account B) → first item urgent; heading 'Unread alerts (2)'
test('alerts_mark_read_and_all')          // mark one → '(1)'; mark all → list hidden
test('flag_off_still_404_after_all_tasks')// re-run the Task 2 flag-off assertions in this file's describe (guards later regressions)
```

- [ ] **Step 2: Run to verify fail.** Run: `npm run test:quick`. Expected: the alerts tests FAIL.
- [ ] **Step 3: Implement**, then write the report and the spec edits.
- [ ] **Step 4: Full gate:**
  - Run: `npm test` (the full suite, including the build).
  - Run: `npm run cf:build`. This touches API routes, per CLAUDE.md rule 8.
  - Run: `node scripts/check-copier-isolation.mjs origin/main`.
  - Run: `powershell -NoProfile -ExecutionPolicy Bypass -File nt8/copier/run-tests.ps1`.

  Expected: everything green; isolation ok; C# suite still 151/151.
- [ ] **Step 5: Commit** `git commit -m "Add copier unread alerts list and phase 2 report"`

---

## Not in this phase (spec items placed elsewhere on purpose)

- **Applying `008_copier.sql` to production.** That happens before phase 3, when the addon first writes these tables (rule 14).
- **Face ID step-up on arm, live and stop-all.** See the Task 5 ruling: it's added before phase 3.
- **Watchdog, daily test alert and ntfy sending (§7.7 points 4–6).** These are addon or server work, in phase 3.
