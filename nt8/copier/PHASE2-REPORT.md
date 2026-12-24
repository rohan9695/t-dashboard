# Trade copier — Phase 2 report (dashboard tab)

Branch `copier-phase2`. The new **Copier** tab is built and tested against a fake copier.

**Nothing changes on the live site.** The tab is behind a switch (`COPIER_ENABLED`) that is off in production. With it off:
- `/copier` and every `/api/copier/*` address answer "not found";
- the main dashboard has no Copier button, and its page is exactly as before.

A test checks this on every run.

## What's on the tab

- **Unread alerts** at the top, urgent ones first. "Mark read" and "Mark all read".
- **Flatten buttons:**
  - a red **Flatten 2330283 (REAL MONEY)** button pinned at the top;
  - **Flatten all** and **Flatten all PA**. Each one lists exactly which accounts it will close, and names any it will skip.
- **Stop copying all.** One tap, no question. Turning risk off is never slowed down.
- **Copy groups** as tabs, plus **+ New group**. New groups start OFF.
- **Per group:** leader, mode (off / shadow / live), an ON/OFF switch, and Arm group / Disarm group.
- **Per follower, one clean line:** Arm, the account and its status (synced / MISMATCH / no data), and Flatten.
  - Size (×1–10), max qty, "skip in flatten all" and Remove sit behind the row's **⋯** button.
- **+ Add accounts:** search, PA / APEX / LUCID filters and "select all shown". Adding 60 accounts takes about 4 taps.
- **Confirms:**
  - arming asks once, and asks again for the real-money account;
  - disarming never asks;
  - removing a follower that holds a position warns that the position stays open.
- **Command status:** each button press shows pending, then applied, rejected (with the reason), or **"not applied — copier didn't answer"** after 10 seconds. It is never shown as done when nobody answered.
- **Copier online / offline / never connected**, and whether your latest settings were applied.
- **Two screens open:** if an old page tries to save over newer settings, it says "changed elsewhere, reload" instead of overwriting.

## Tests

| Check | Result |
|---|---|
| Whole dashboard suite (old tests + new copier tests) | 200 passed, 0 failed (run locally; CI runs it again on the PR) |
| Copier tab tests (browser, phone-sized screen) | 28 (including one more switch-off check) |
| Copier API tests | 16 |
| Switch-off gate tests | 6 |
| Copier rules (unit) | 19, plus 2 for the isolation check |
| Phase 1 C# copier tests | still 151 / 151 |
| Cloudflare build | passes |
| Only allowed existing files changed | yes: `app/page.tsx` (the switch-gated button), `test/mocks/supabase.mjs` (2 lines), the design doc |

## Try it on your phone

The tab runs on this PC against fake data, with a fake copier that answers every button after about 1 second. Ask Claude to "start the copier sandbox". Then, on your phone, on the same Wi-Fi:

1. Open `http://<this PC's address>:3100/api/auth/sandbox-login`. This gets you past Face ID, for the sandbox only.
2. Open `http://<this PC's address>:3100/api/copier/sandbox-on`. This turns the tab on for your phone and opens it.

## Not done yet (on purpose)

- **Face ID on arm and flatten.** You agreed to add it before NinjaTrader is connected (phase 3).
- **Database tables.** They're written (`supabase/migrations/008_copier.sql`) but **not created** in the real database yet. That happens just before phase 3, then gets checked.
- **The real copier** that applies these buttons, sends ntfy alerts, runs the watchdog and the daily test alert is phase 3.

## Decisions I made (with what each costs if wrong)

- Task 1: Ruling: added tests normalize_trims, flatten_all_dedupes_shared_follower, validate_limits, same_account_and_kinds beyond the brief's list — cover normalizeConfig/LIMITS/sameAccount which the brief produces but didn't test — none
- Task 1: Ruling: validateConfig also reports '<acct> <field> must be a number' for non-numbers and 'skip list must be a list' — the API takes untrusted JSON; brief only covered numeric bounds — a stricter message than C#, never a looser rule
- Task 2: Ruling: main-page button placed with no wrapper element (ml-auto on the new Link) — with the flag off the row's markup is identical to before; a wrapper div would have changed the live page's HTML — layout nit on flag-on only
- Task 2: Ruling: gate tests check '/copier' anywhere in the response, not 'href="/copier"' — WebAuthnGate renders the dashboard client-side so the link lives in the RSC payload; the plan's assertion would have passed vacuously for flag-off — none
- Task 2: Ruling: isolation workflow runs only for head branches named copier-* — other PRs (deploy fixes) aren't copier work — a copier PR on a differently named branch skips the check
- Task 3: Ruling: validateConfig now also requires group/follower 'enabled' to be a real boolean, and normalizeConfig copies only known fields — the config route takes untrusted JSON and "false" as text would read as on — none
- Task 3: Ruling: hidden accounts are filtered in store.ts after selecting account_id,hidden, not in the query — a null hidden counts as live and the mock (which ignores unknown filters) and real DB agree — reads 100 tiny rows instead of fewer
- Task 3: Ruling: added lib/copier/route-guard.ts (copierOff/storeFailure/jsonBody) shared by the 4 routes — removes 4x duplicated flag + error handling — none
- Task 3: Ruling: added tests config_save_trims_and_drops_extra_fields, config_save_bad_body_400, fake_addon_confirms_config, command_silent_mode_stays_pending, alerts_bad_ids_400, state_includes_per_account_state beyond the brief — cover code paths the brief produces but didn't test — none
- Task 4: Ruling: new-group form's leader picker is testid new-group-leader (panel keeps leader-select) — two selects can't share one testid — none
- Task 4: Ruling: new groups start enabled=false, mode off — nothing copies until the trader switches a group on; spec silent — one extra tap
- Task 4: Ruling: ConfirmSheet built in Task 4 (plan put it in Task 5) — follower removal needs it — none
- Task 4: Ruling: account labels show prefix + last four (PA …0007), and the real-money account shows …2330283 — plain shortId collides across PA/APEX at 100 accounts; screenshot showed 'APEX …3001' unrecognisable for the real account — none
- Task 4: Ruling: 100-account add list is a plain scrolling list, not virtualised — 100 checkbox rows render instantly; spec allowed 'virtualized or paginated' — revisit only past a few hundred accounts
- Task 4: Ruling: added tests multiplier_change_saves, mode_and_enabled_save, config_status_not_applied_when_addon_silent beyond the brief — cover edits the brief's list didn't exercise — none
- Task 4: Ruling: renamed brief test invalid_multiplier_never_saved → invalid_maxqty_never_saved — its own body edits max qty (multiplier is a 1-10 select, can't be set invalid) — none
- Task 5: Ruling: 'Stop copying all', Disarm group and Disarm follower send immediately with no confirm — user: turning off must always be one tap; spec's Face ID on stop-all is deferred with the rest of Face ID — an accidental tap disarms (safe direction)
- Task 5: Ruling: every arm (group or follower) asks once; arming when real money is involved (leader or any follower for ArmGroup) asks a second time — plan said 'second confirm', implying a first — one extra tap per arm
- Task 5: Ruling: config saves are now optimistic (shown before the PUT returns, refreshed from server on any failure) — a controlled checkbox snapped back while saving, which looks broken on a phone; found by skip_toggle test — a failed save shows the change for ~1 poll before the error and server state appear
- Task 5: Ruling: a refused max-qty entry resets the box to the saved value — the box kept showing 0 while 10 was saved; assertion added to invalid_maxqty_never_saved (RED→GREEN) — none
- Task 5: Ruling: added tests flatten_cancel_sends_nothing, follower_flatten_sends_flatten, arm_group_confirms_and_disarm_group_does_not, never_connected_header beyond the brief — cover paths the brief's list didn't — none
- Task 6: Ruling: user asked mid-task for a cleaner, smaller layout — follower settings (size, max, skip, remove) moved behind a per-row ⋯; Arm and Flatten stay one tap; buttons shrunk (top safety buttons 34-38px, row buttons 30px) — user request; tests updated with openRow helper + new test row_is_compact_until_opened (RED→GREEN) — smaller tap targets, still ≥28px
- Task 6: Ruling: copier.yml path filter NOT widened to the web files — that workflow only runs the C# tests; ci.yml already runs every copier web test on every push, and copier-isolation.yml guards the web changes — none
- Task 6: Ruling: spec records phase 3 on combine/eval accounts as the user's decision; 'smallest size' marked as the builder's recommendation, not the user's — none
