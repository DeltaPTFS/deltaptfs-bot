# Delta Airlines Bot

The main Discord bot for Delta Airlines. One command safely previews and creates the server's role and channel layout.


## Automatic welcome for new Delta Air Lines members

`deltaptfs-bot` automatically sends every non-bot user joining the **main Delta Air Lines Discord server** a welcome **DM** with our community introduction, verification instructions, SkyMiles information, and a direct link to the official roleplay website (`https://roblox-delta-web.vercel.app`). No slash command is necessary.

- Trigger: Discord `GuildMemberAdd`, main-server ID `1538738611988467782` (override with `WELCOME_GUILD_ID` only if the main server changes).
- Optional website link override: `DELTA_WEBSITE_URL`; defaults to the currently deployed website.
- Welcome uses the custom Delta and SkyTeam emoji IDs, avoids `@everyone` pings, and stays below Discord's 2,000-character message limit.
- Private DMs can be disabled by individual members. In that case delivery is logged as a warning and the normal join role assignment, audit logging and roster sync still run.
- Turn on **Server Members Intent** for this application in Discord Developer Portal → Bot → Privileged Gateway Intents; it is already part of the bot's gateway intents.
- Host runs **Node.js 20+**, build `npm install && npm run build`, start `npm start`. Restart or redeploy the running bot after merging this change.

The existing post-authentication welcome is separate: this message is sent once at **server join**, regardless of whether a member has completed Roblox verification.

## Proposed role hierarchy

Running `/setup mode:Preview only section:Roles and categories/channels` shows the complete role and channel plan without changing the server. Roles are created in this top-to-bottom hierarchy:

```text
  @Chief Executive Officer | Delta Air Lines
  @Chief Operating Officer | Delta Air Lines
  @Chief Administrative Officer | Delta Air Lines
  @Chief Flight Operations Officer | Delta Air Lines
  @Chief Human Resources Officer | Delta Air Lines
  @━━ BOARD OF DIRECTORS ━━
  @Chief of Staff | Delta Air Lines
  @Chief of Corporate Affairs | Delta Air Lines
  @Chief of Safety | Delta Air Lines
  @━━ LEADERSHIP ━━
  @Senior High Rank | Delta Air Lines
  @Lead of Cabin Crew Department | Delta Air Lines
  @Lead of Flight Deck Department | Delta Air Lines
  @Lead of ATC Department | Delta Air Lines
  @Lead of Ground Operations Department | Delta Air Lines
  @Lead of Marketing Department | Delta Air Lines
  @Lead of External Affairs Department | Delta Air Lines
  @━━ EXECUTIVES ━━
  @Operations Manager | Delta Air Lines
  @Department Manager | Delta Air Lines
  @Assistant Department Manager | Delta Air Lines
  @Supervisor | Delta Air Lines
  @━━ MIDDLE RANK ━━
  @Marketing Manager | Delta Air Lines
  @External Affairs Manager | Delta Air Lines
  @Public Relations Manager | Delta Air Lines
  @Marketing Coordinator | Delta Air Lines
  @External Affairs Coordinator | Delta Air Lines
  @Community Relations Specialist | Delta Air Lines
  @━━ MARKETING & EXTERNAL AFFAIRS ━━
  @Senior Administration | Delta Air Lines
  @Administration | Delta Air Lines
  @Senior Moderation | Delta Air Lines
  @Moderation | Delta Air Lines
  @━━ SERVER ADMINISTRATION ━━
  @Chief Pilot | Delta Air Lines
  @Captain | Delta Air Lines
  @First Officer | Delta Air Lines
  @Air Traffic Control | Delta Air Lines
  @Cabin Crew | Delta Air Lines
  @Ground Crew | Delta Air Lines
  @━━ FLIGHT OPERATIONS ━━
  @Diamond Medallion | Delta Air Lines
  @Platinum Medallion | Delta Air Lines
  @Gold Medallion | Delta Air Lines
  @Silver Medallion | Delta Air Lines
  @SkyMiles Member | Delta Air Lines
  @━━ SKYMILES MEMBERS ━━
  @Authenticated | Delta Air Lines
  @Unauthenticated | Delta Air Lines
  @Passenger | Delta Air Lines
  @Aviation Enthusiast | Delta Air Lines
  @Guest | Delta Air Lines
  @━━ COMMUNITY ━━
  @Delta Virtual Assistant | Delta Air Lines
  @━━ APPLICATION ━━
```

Each `━━ CATEGORY ━━` separator is a real Discord role placed below the roles in its section, as requested. Setup explicitly resets the positions on every run, so existing server roles or Discord's default role-creation position cannot accidentally move a separator above its members. Every member role and separator has its own unique, explicit hexadecimal color. Chief positions are grouped under the Board of Directors and Leadership sections; department leads are grouped under Executives. Senior Administration and Administration receive management permissions, while Senior Moderation and Moderation receive appropriately limited member-moderation permissions. Other roles are organizational and do not receive elevated Discord permissions. The bot assigns itself the `Delta Virtual Assistant | Delta Air Lines` role during setup. Discord will not allow the bot to create or assign roles above its own highest managed role, so place the bot's managed integration role near the top before applying the setup.


### Admin-managed SkyMiles ledger (website is the source of truth)

The bot includes `/skymiles-ledger` with these subcommands:

- `balance [member]`, `leaderboard` — read-only virtual miles.
- `history member` — private recent transactions (owner of account or website Admin).
- `add member amount reason` — add virtual miles.
- `deduct member amount reason` — deduct virtual miles, never below zero.
- `set member balance reason` — correct the exact account balance.
- `award-flight member amount flight-id reason` — record a flight-based award.
- `award member miles flight-id reason` — legacy signed adjustment, still supported.

**Only current Discord Founder/Owner and Staff Admin role holders** can mutate balances.
The bot checks live guild membership first, and the website independently checks
the **live main-server Discord roles** plus an active website SkyMiles account.
The Discord `Manage Server` permission alone does not grant this access.
Every write requires a reason, uses a unique Discord interaction ID to avoid
duplicate awards on retries, and records the transaction and staff audit trail
in the website PostgreSQL database. Sheets is only a downstream mirror.

The bot and website must have matching `DELTA_FLIGHT_API_SECRET` (at least
32 characters), and the bot needs `DELTA_WEBSITE_URL` set to your
site's HTTPS URL. An optional `SKYMILES_ADMIN_ROLE_IDS` overrides the bot's
local UI allowlist; keep it aligned with the website's
`OWNER_DISCORD_ROLE_IDS` and `ADMIN_DISCORD_ROLE_IDS`. The website always
enforces its own authoritative role configuration.

### Tracking SkyMiles professionally

The role ladder matches the current public Medallion order: **SkyMiles Member → Silver → Gold → Platinum → Diamond**. Million Miler is a separate lifetime recognition program, not a Medallion tier, so it is not included in this progression.

Google Sheets is the source of truth; the bot only sends approved ledger entries to the sheet and reads balances or the leaderboard back from it. Do not collect members' Delta passwords or attempt to sign in to their real accounts. Real redeemable SkyMiles and Medallion qualification are controlled by Delta and should not be copied or presented as balances issued by this virtual airline.

The repository includes a ready-to-deploy Apps Script in `integrations/google-apps-script.gs`. To connect it later:

1. Create a private Google Sheet, open **Extensions → Apps Script**, and paste the supplied script.
2. In **Project Settings → Script Properties**, add `WEBHOOK_SECRET` with a long random value.
3. Select **Deploy → New deployment → Web app**, execute it as yourself, and allow access to anyone with the URL. The shared secret still protects every operation.
4. Copy the `/exec` deployment URL into `GOOGLE_SHEETS_WEBHOOK_URL` on the bot host.
5. Put the same random value in `GOOGLE_SHEETS_WEBHOOK_SECRET` on the bot host and restart it.

The script creates a `SkyMiles Ledger` tab automatically. Each award is an append-only row containing timestamp, Discord user ID, display name, miles, flight ID, reason, and awarding staff ID. Keep the spreadsheet private and protect the ledger from manual edits.

Once connected, members can use `/skymiles balance` and `/skymiles leaderboard`. Members with **Manage Server** can use `/skymiles award` with a negative amount for an audited correction. If the two Google variables are absent, these commands return a setup message without changing anything.

When the program outgrows Sheets, move the same workflow to a dedicated website with Discord OAuth, a database-backed flight ledger, staff approval pages, and an audit history. Keep Discord roles as the display layer—not the source of truth. In either approach, label points as **virtual airline points** rather than real Delta SkyMiles unless Delta has explicitly authorized the integration.

## Proposed server layout

The same command includes this channel plan:

```text
INFORMATION CENTER
  # information (visible while unauthenticated)
  # rules
  # announcements
  # help-desk

AUTHENTICATION
  # authenticate
  # authentication-help

FLIGHT OPERATIONS (private)
  # flight-schedule
  # flight-status
  # book-a-flight
  # check-in
  # route-map

COMMUNITY
  # general
  # aviation-chat
  # photos-and-media
  # bot-commands
  🔊 Community Lounge

CREW OPERATIONS (private)
  # pilot-briefing
  # atc-coordination
  # crew-chat
  # flight-logs
  🔊 Operations Room

SUPPORT
  # suggestions

VOICE CHANNELS
  🔊 Pre-flight Briefing
  🔊 Gate A
  🔊 Gate B
```

The apply operation is idempotent: running it again skips matching channels and roles rather than duplicating them. It synchronizes private category permissions each time. Community and SkyMiles roles cannot see Flight Operations or Crew Operations; the explicitly listed board, leadership, executive, middle-rank, administration, moderation, and flight roles can see both.

Applying the channel layout removes every retired airport-frequency category and channel, removes `#roles`, `#faq`, and the old ATC tower channel, and moves the Information Center and Authentication categories to the top. Run `/bot-version` after deployment and confirm it reports **v4.7.0** before applying the layout.

## Hosting configuration

- **Build Command:** `npm install && npm run build`
- **Start Command:** `npm start`
- **Runtime:** Node.js 20 or later
- **Required:** `DISCORD_TOKEN`, `DATABASE_URL`, `ROBLOX_OAUTH_CLIENT_ID`, `ROBLOX_OAUTH_CLIENT_SECRET`, and `ROBLOX_OAUTH_REDIRECT_URI`
- **Optional guild restriction:** `GUILD_ID`. When the bot is installed in only one server, that server is accepted automatically even if this value is empty or stale. If the bot is installed in multiple servers, commands are restricted to the configured ID.
- **Optional environment fallbacks:** `AUTHENTICATED_ROLE_ID`, `UNAUTHENTICATED_ROLE_ID`, `ROBLOX_GROUP_ID`, `LOG_CHANNEL_ID`, `ROLE_MAPPINGS`, and `MANAGED_ROLE_IDS`. These non-secret settings can instead be maintained with `/authentication-config`. `UPDATE_ALLOWED_ROLE_IDS` can add more roles that may run `/update`.
- **Operations logging:** `LOG_CHANNEL_ID` receives Delta-styled join, departure, message edit/deletion, moderation, and AutoMod records. Log titles use the server's `DeltaLogo` custom emoji and never substitute a standard Unicode emoji. At midnight every Sunday in `America/New_York`, the bot posts a seven-day summary with a complete text transcript. On each deployment, the bot also replaces its prior system-update notice so the channel only shows the current update.
- **Replacing the update notice:** Members with **Manage Server** can run `/logs-update message:... title:...`. A genuinely new update deletes the previous notice before posting, while an identical update is kept and is never posted twice. Bot restarts also preserve the current notice instead of replacing it with the same startup message.
- **In-game lookup security:** `AUTHENTICATION_API_KEY`
- **Optional Sheets:** `GOOGLE_SHEETS_WEBHOOK_URL` and `GOOGLE_SHEETS_WEBHOOK_SECRET`
- **Optional banners:** the six `INFO_*_BANNER_URL` variables shown in `.env.example`

Create a Render PostgreSQL database and copy its **Internal Database URL** into the bot web service as `DATABASE_URL`, then redeploy. The bot also recognizes `POSTGRES_URL` and `POSTGRESQL_URL`, but `DATABASE_URL` is recommended. This value is a secret and intentionally cannot be entered through `/authentication-config`. On startup the bot creates `authentications`, expiring `authentication_sessions`, configuration/mapping tables, and `role_update_logs`. Discord and Roblox IDs use PostgreSQL `BIGINT`; Roblox usernames are retained only as current display metadata. Unique constraints prevent one Roblox account from being linked to multiple Discord accounts.

Create a Roblox OAuth 2.0 application with the `openid` and `profile` scopes. Its redirect URI must exactly equal `ROBLOX_OAUTH_REDIRECT_URI`, normally `https://your-render-service.onrender.com/auth/roblox/callback`. **Do not use a Discord channel/message URL:** Roblox must redirect to the bot's public Render web service so the backend can process the OAuth response. Copy the exact same HTTPS callback—including the `/auth/roblox/callback` path and with no extra slash—into both Render's `ROBLOX_OAUTH_REDIRECT_URI` environment variable and the Roblox OAuth application's allowed redirect URI, save both, and redeploy. The authorization-code flow uses a cryptographically random, single-use state and PKCE S256. Secrets belong only in the hosting environment, never in source or Roblox Studio.

If Roblox displays **“Redirect URI is invalid for this application,”** the value sent by the bot does not exactly match an allowed redirect in the Roblox OAuth application. For example, if the Render service URL is `https://delta-assistant.onrender.com`, configure `https://delta-assistant.onrender.com/auth/roblox/callback` in both places. `/authentication-config status` detects Discord URLs, non-HTTPS production URLs, and incorrect callback paths before members begin authentication.

If Roblox displays **“Scope not allowed for this application: openid,”** the redirect is no longer the problem. Open the OAuth application in Creator Hub, expand **Permissions**, add both the `openid` and `profile` scopes, and save the application. The bot needs `openid` to receive the immutable Roblox user ID and `profile` to read the current Roblox username. Publishing alone does not add missing scopes. If Roblox labels the application as a draft after the scopes and callback are saved, publish/activate it before asking other members to authenticate. After changing the OAuth app, start a fresh authentication attempt so Roblox receives a new authorization URL.

The bot starts its HTTP server immediately. `GET /` reports startup state and `GET /health` becomes HTTP 200 after Discord command registration. Configure Render's health path as `/health`. Enable Discord's privileged **Server Members Intent**, and place the bot role above Authenticated, Unauthenticated, and every mapped/managed role.

## Use

1. Start the bot and wait for its ready message.
2. Run `/setup mode:Preview only section:Roles and categories/channels` to review all roles and channels.
3. Run `/setup mode:Apply layout section:Roles and categories/channels` to create both systems in one operation.

Only members with **Manage Server** can see and run this command. Responses are private to the person running it.

## Local development

```bash
cp .env.example .env
npm install
npm run build
npm test
npm start
```

## Information sequence

Members with **Manage Server** can run `/info` in the destination channel. The bot posts six standalone public messages without replying to another public message. Each message contains its title, body, and matching banner in the same Discord message. The Flight Operations message uses the Flight Operations banner, while the Assistance message uses the SkyTeam banner. Divider instructions are never posted.

Each standalone message uses one Discord embed containing its title, existing Delta Airlines wording, and matching banner. The embed uses Delta navy (`#071D49`) for its accent color. The added divider line has been removed. Discord renders a full-width embed image after the embed description, keeping the banner and information inside the same card and message.

Information messages automatically look up the server's custom emoji by name and send Discord's complete `<:name:id>` representation, which is required for bot-authored messages. The sequence uses `information`, `rules`, `roles`, `events`, `support`, `feedback`, and the updated `skyteamlogo` name. If any custom emoji is unavailable, the bot substitutes a standard Unicode emoji so the message never shows a broken `:name:` label. The Flight Operations heading uses the renamed `support` emoji.

The command has six optional attachment fields named **welcome**, **community-rules**, **notifications**, **events**, **flight-operations**, and **skyteam**. Upload the supplied image in its matching field when running `/info`; the bot includes it in that section's embed. A command upload takes priority over a configured banner URL.

For repeat use without selecting the files each time, upload the banners somewhere Discord can display them, such as a private Discord channel/CDN link or your hosting provider's static files, then set these environment variables. To keep PRs compatible with GitHub's web editor and conflict resolver, banner image files are not committed to the repository:

```env
INFO_WELCOME_BANNER_URL=https://example.com/welcome.png
INFO_RULES_BANNER_URL=https://example.com/community-rules.png
INFO_NOTIFICATIONS_BANNER_URL=https://example.com/notifications.png
INFO_EVENTS_BANNER_URL=https://example.com/events.png
INFO_FLIGHT_OPERATIONS_BANNER_URL=https://example.com/flight-operations.png
INFO_ASSISTANCE_BANNER_URL=https://example.com/skyteam.png
```

If neither a command upload nor a banner URL is available, `/info` still posts the matching text message and privately reports which banner variables need to be added. This avoids large Base64 asset conflicts like `assets/info/welcome.png.base64` and `assets/info/skyteam.png.base64`, which GitHub often cannot resolve in the web editor.

## Discord ↔ Roblox authentication and role management

### `/authentication-config`

Members with **Manage Server** can configure authentication without editing role IDs on Render:

- `/authentication-config status` checks whether PostgreSQL is reachable and whether the required Roblox OAuth environment variables exist.
- `/authentication-config set` sets the Authenticated role, Unauthenticated role, Roblox group ID, and optional staff log channel.
- `/authentication-config mapping-add` maps a Roblox group-role ID to a Discord role.
- `/authentication-config mapping-remove` removes one or all mappings for a Roblox group role.
- `/authentication-config view` displays the current configuration and mappings.

OAuth client credentials and `DATABASE_URL` remain environment-only secrets and are never accepted through Discord commands.

### `/authenticate roblox-username:Name`

After the member supplies a Roblox username, the bot opens a private RP-name prompt asking **“What would you like your RP name to be?”** The top of the modal states that the last initial must end in a period. The member must enter the initial and period together (for example, `S.`), and must type `CONFIRMED` to confirm the RP name is not their real name. Missing periods are rejected. Valid RP names use a format such as `Jordan S.`.

The bot then resolves the Roblox username to an immutable Roblox user ID, rejects existing Discord or Roblox links, and returns a private **Continue with Roblox** OAuth button. Typing a username is not proof: the record is created only after Roblox OAuth returns the same user ID that was originally resolved. PostgreSQL stores the Discord ID, Roblox ID, current Roblox username, RP name, authentication time, and last-update time. A successful callback grants Authenticated, removes Unauthenticated, sets the server nickname to `Jordan S. (@RobloxUsername)`, attempts configured group-role synchronization, and privately confirms the result. RP names cannot be changed through `/authenticate` after authentication; the bot restores the stored formatted nickname if an authenticated member changes it. Members must open a support ticket for a leadership-approved change. A future support bot should update `authentications.rp_name` before applying the approved nickname.

### `/authentication-panel`

Members with **Manage Server** can run `/authentication-panel` in the authentication channel. Before posting, the bot downloads the configured banner URLs and uploads their actual PNG bytes to Discord. This makes Discord render each banner as a visible image rather than showing a CDN link or attachment placeholder. The welcome and middle banners are standalone image messages, each instruction message has the bottom banner attached, and the single primary **Authenticate** button remains on the fifth and final message. The command also accepts optional `welcome-banner`, `middle-banner`, and `bottom-banner` uploads; use these when a signed Discord CDN URL expires. Server custom emojis are resolved by name, and the button continues into the existing authentication flow.

The command acknowledges Discord before posting the five-message sequence, preventing the interaction from timing out while Discord processes the images. The bot refreshes the server emoji cache before composing the messages. It needs **View Channel**, **Send Messages**, **Attach Files**, and **Use External Emojis** in the destination channel; if Discord rejects a post, the private command response reports the actual error.

### `/getrole`

Only a Discord account with a stored authentication may synchronize. The bot retrieves the saved Roblox user ID, refreshes the current username, reads current group membership, maps the Roblox group-role ID through `ROLE_MAPPINGS`, adds missing mapped roles, and removes obsolete roles only from `MANAGED_ROLE_IDS`. All unrelated Discord roles remain untouched.

### `/update user:@Member action:Add role role:@Role`

The minimum threshold is the configured Executives role (default ID `1533718284615291042`). Authorization compares positions, so any highest role at or above Executives qualifies. Members holding role `1539005023995043880` or `1539005027748945971` may also run `/update`; more exceptions can be supplied through `UPDATE_ALLOWED_ROLE_IDS`. All callers still cannot add or remove a role equal to or above their own highest role. Validation rejects the wrong guild, `@everyone`, managed integration roles, roles equal to or above the caller, roles equal to or above the bot, and invalid no-change requests.

To remove a role, run `/update user:@Member action:Remove role`. You may select a role directly, or omit `role` to receive a private dropdown containing roles the member currently has and that both you and the bot are permitted to remove. Selecting an entry rechecks Executive access and both role hierarchies before removing it. Unrelated roles are left untouched. Every successful add or removal is written to `role_update_logs`, printed to the service log, and—when `LOG_CHANNEL_ID` is configured—posted as an embed.

After `/update` changes an authenticated member, the bot immediately reads that member's current Roblox group rank and synchronizes its mapped Discord roles. Roles explicitly added through `/update` are stored as leadership-managed assignments, so later `/getrole` runs preserve them instead of treating them as obsolete Roblox roles. Removing one through `/update` also removes that protection. This synchronizes Discord against the Roblox group; it does not attempt to modify Roblox group ranks through unsupported credentials.

The bot remembers the Roblox rank seen at authentication and after every sync. If a member is subsequently demoted from another rank to **Delta Basic**, the next `/update` or `/getrole` clears the stored authentication, removes authentication-managed roles, clears leadership-role protections, grants the Unauthenticated role, and requires one fresh `/authenticate`. Authentication records the new Delta Basic baseline, so the member is not trapped in a reauthentication loop. Other ranks keep their authentication and manually updated roles, including roles leadership assigned before the member authenticated.

`/authentication-config view` paginates role mappings across full-size fields and additional private messages. It no longer truncates the mapping list after the first 1,024 characters, so mappings below Talent Acquisition Officer remain visible.

### `/create-button`

Only the configured Delta Leadership role (`1539005030189891684`) can use `/create-button message-id:... label:... link:https://... hex:#071D49 emoji:🔗`. The command fetches an existing message in the current channel and adds the link button without posting a replacement message. Discord only permits bots to edit messages they authored, so the selected message must have been sent by this bot. Existing buttons are preserved up to Discord's component limits.

The command validates HTTPS links, six-digit hex colors, Unicode emoji, and server custom emoji. Discord does not support custom hex colors on buttons themselves; link buttons use Discord's fixed link style. The required `hex` option applies the requested color to the existing message's embed accent.

### `/reaction-role`

Use `/reaction-role create role:@Role emoji:✅ message:... hex:#071D49` to post a persistent reaction-role panel. Adding the configured reaction grants the role and removing the reaction removes it. `/reaction-role list` shows stored mappings, while `/reaction-role remove message-id:... emoji:...` disables a mapping without deleting the original message. Mappings are stored in PostgreSQL and survive restarts. The bot role must be above every reaction role and needs **Manage Roles**, **Add Reactions**, **Read Message History**, and access to the panel channel.

### Moderation commands

Delta Leadership, Board of Directors, and Delta Founders may use `/timeout user:@Member duration:... reason:...` and `/kick user:@Member reason:...`. Only members holding **Delta Founder | Delta Air Lines** may use `/ban user:@Member reason:...` and `/delete messages user:@Member amount:...`. Every command enforces the caller/member Discord hierarchy, blocks self-moderation and moderation of the server owner, checks the bot hierarchy, returns a private confirmation, and writes to the configured audit log.

`/delete messages` searches the latest 100 messages in the current channel and deletes up to the requested number from the selected member. Discord bulk deletion excludes messages older than 14 days. The bot requires **Moderate Members**, **Kick Members**, **Ban Members**, **Manage Messages**, and **Read Message History** as applicable.

The moderation defaults are connected to Delta Leadership (`1539005030189891684`) and Delta Founder (`1539005297417519205`). `MODERATION_LEADERSHIP_ROLE_ID` acts as a hierarchy threshold, while `MODERATION_FOUNDER_ROLE_ID` requires direct membership for founder-only commands. You can override either environment variable if those server roles are replaced. If a configured role is temporarily unavailable, the bot falls back to the generated `Delta Leadership | Delta Air Lines` and `Delta Founder | Delta Air Lines` role names instead of locking authorized staff out.

### `/unlink user:@Member`

Members who hold Delta Leadership (`1539005030189891684`) may remove a stored connection. Unlink removes only `MANAGED_ROLE_IDS` and the configured Authenticated role, grants `<@&1539005067523395614>`, deletes the database record so both accounts may authenticate again, and creates an audit record/log-channel embed. Unrelated staff and community roles are preserved.

If `/unlink user:@Member` cannot find a record under that Discord ID, it still repairs the member's Discord authentication roles instead of stopping. It also checks a Roblox username stored in the member's formatted nickname. For a stale or mismatched connection, Leadership can run `/unlink user:@Member roblox-username:ExactRobloxUsername`; the bot resolves the immutable Roblox ID, removes the database record even when it points at a different old Discord ID, and frees both accounts to authenticate again.

### Server activity logs and invite protection

The bot sends moderation actions, deleted messages, edited messages, revoked unauthorized invites, member departures, kicks, and bans to `<#1539005101941850274>`. Kick and ban logs ping `<@&1539005030189891684>`. The bot also needs **View Audit Log**, **Manage Messages**, and **Manage Server** to identify kicks and revoke unauthorized server invites.

The bot requests **Server Members Intent** so every new member can immediately receive `<@&1539005067523395614>`, and **Message Content Intent** so deleted and edited message logs contain the actual text. Enable both switches under **Discord Developer Portal → Bot → Privileged Gateway Intents**. The bot keeps an in-memory snapshot of the latest 10,000 messages it observes, allowing a deletion event to recover the text even when Discord supplies a partial deleted-message object. Messages deleted before the bot observed them—or while the bot was offline—cannot be recovered from Discord. Logs identify the executor from Discord's audit log when one exists; self-edits identify the author, self-deletions fall back to the author, and automatic invite enforcement identifies the bot.

Login failures do not cause a rapid Render restart loop: the health endpoint retains the actual Discord error and the bot retries rejected connections every 15 seconds. There is intentionally no artificial login deadline, because Render or Discord can take longer than 30 seconds to establish the gateway connection.

Members whose highest role is below `<@&1539005067523395614>` cannot post Discord invite links or create server invites outside ticket channels. A channel is treated as a ticket when its channel name or category name contains `ticket`. Unauthorized invite messages are deleted and logged; invites created through Discord are revoked and logged.

Successful authentication permanently grants `<@&1539005066512572568>` as the configured Authenticated role and removes the onboarding role `<@&1539005067523395614>`. Subsequent `/getrole` synchronization never removes the Authenticated role, even if it accidentally appears in `MANAGED_ROLE_IDS`; only an authorized `/unlink` or the Delta Basic reauthentication reset can remove it.

After authentication succeeds, the bot sends the member a normal-message welcome DM using the configured Heart and Wing Pin custom emojis, the Delta postal address, server exploration guidance, and SkyTeam closing provided by Leadership. If the member has DMs disabled, authentication still completes successfully.

Roblox API and OAuth requests automatically honor `Retry-After` and retry temporary HTTP 429 and server failures with bounded backoff. Username results are cached for five minutes, group results for 15 seconds, and simultaneous identical lookups share one request instead of repeatedly calling Roblox. The OAuth callback uses the authenticated Roblox profile's username directly rather than making a redundant user lookup. If Roblox remains rate limited after five attempts, the member receives a clear wait-and-retry message rather than a misleading account-link result.

### `/newsletter message:...`

Only members who directly hold Delta Founder (`1539005297417519205`) can run `/newsletter`. The command privately DMs the supplied message (up to Discord's 2,000-character limit) to every non-bot member in the server, processes deliveries sequentially through Discord's rate limiter, prevents overlapping newsletter runs, and returns delivered/failed totals. Members with closed DMs count as failed without stopping the remaining delivery. The completion summary and executor are also written to the server log channel.

### Roblox server-side lookup API

Roblox server scripts may call `GET /api/authentication/{roblox_user_id}` with `x-api-key: <AUTHENTICATION_API_KEY>` from server-side `HttpService`. The endpoint returns only authentication state and the linked IDs. Missing or incorrect credentials receive HTTP 401. Never place the Discord token, database URL, OAuth client secret, or other private credentials in Roblox Studio; only the dedicated lookup API key should be used, and only from server scripts.

### Authentication visibility

New members automatically receive `Unauthenticated | Delta Air Lines`. That role can see only `#information`, `#authenticate`, and `#authentication-help`. Authenticated members have Unauthenticated removed. Discord administrators inherently bypass channel permission overwrites.


## Delta Air Lines website + both Discord servers + Google Sheets

The authoritative public website is [DeltaPTFS/Roblox-delta-web](https://github.com/DeltaPTFS/Roblox-delta-web). This bot integrates with that repo only. **Do not connect the separate `delta-bot` repository.**

The `/flight-host` command accepts number, departure, destination, UTC time, aircraft, optional gate and remarks. It posts a flight to the website, creates the published flight fillout if missing, and announces both the Discord-only fillout link and SkyMiles booking link. Web admin flight creation uses the same records and sync outbox.

The `/sync-roster` command imports member identities and role IDs from both configured Discord servers. The bot mirrors joins/role changes and reconciles all rosters every six hours.

SkyMiles commands use website PostgreSQL as the **only** authoritative balance database. Google Sheets is a mirror. A user who has not registered for SkyMiles cannot have their balance changed by this bot; they can still submit website forms with Discord-only login.

### Bot deployment environment

```env
DELTA_WEBSITE_URL=https://your-website.example
DELTA_FLIGHT_API_SECRET=long-random-secret-matching-website
DELTA_CREW_GUILD_ID=the-second-discord-server-id
GOOGLE_SHEETS_WEBHOOK_URL=your-deployed-google-apps-script-web-app-url
GOOGLE_SHEETS_WEBHOOK_SECRET=script-property-WEBHOOK_SECRET
WEBSITE_SYNC_SECRET=long-random-secret-matching-website-DELTA_BOT_INTERNAL_SECRET
```

The Google Apps Script code is **`integrations/google-apps-script.gs`**. Bind it to the [Delta Air Lines tracking workbook](https://docs.google.com/spreadsheets/d/1vQF-dzH9Pun-K02GgJ6dbCEuMC9PkyhKbAWavTu-PQg/edit), set its `WEBHOOK_SECRET` Script Property and deploy it as a web app. Set the website's `DELTA_BOT_INTERNAL_URL` to this bot's HTTPS service origin. The bot receives signed, deduplicated event envelopes on `/internal/website-sync` and forwards them to the workbook. The website retries failed deliveries from its durable outbox.

**Both guild IDs and permissions must be configured.** The bot needs the Guild Members privileged intent and access to each server so role-gated forms remain accurate.

See [the site integration manual](https://github.com/DeltaPTFS/Roblox-delta-web/blob/feat/unified-community-forms-flights/DELTA_AIR_LINES_INTEGRATION.md) for migrations, forms permissions, images, and the release checklist.


## SkyMiles signup announcement

Run **`/skymiles`** in the main Delta Air Lines Discord server to post the SkyMiles signup guide. This requires **Manage Server** and posts the formatted message with a **Join Delta SkyMiles** blue-purple (Discord Primary) button using the ExternalLink emoji. Optionally upload a `top-banner` and `bottom-banner` image (up to 8 MB each). When the bottom banner is provided, the blue-purple button appears **immediately beneath that image**. If it is omitted, the button appears beneath the guide. Discord's colored buttons cannot directly open URLs, so clicking opens a private message containing the official website link.

The existing balance, leaderboard, and award tools are preserved under **`/skymiles-ledger balance`**, **`/skymiles-ledger leaderboard`**, and **`/skymiles-ledger award`**. The website's registration welcome DM and this bot's Authenticated-role welcome DM have not been changed. The Crew bot no longer owns the signup command. Restart or deploy both bots so Discord command registrations update.


## Website ownership and release notifications

This repository (`deltaptfs-bot`) is the main Delta community and website integration bot. All Roblox Delta website news, flights, SkyMiles, roster/forms synchronization and website deployment monitoring belong here, never in the separate `delta-bot` HelpDesk repository. The release monitor checks the public production endpoint every five minutes, skips preview builds and previously announced commits, and sends to Discord channel `1539005101941850274` in the main guild. It needs View Channel, Read Message History and Send Messages permissions. Restart the HelpDesk on its website-free version before enabling the main bot monitor, to avoid overlap. A deployment superseded between checks may not be announced individually.


### Delta Crew security (Crew and Partnerships)
Set `DELTA_PARTNERSHIP_GUILD_ID` to the exact authorized partnership server ID. Crew is always protected; Main remains the responsibility of delta-bot. Each server has an independent raid guard. Set `PARTNERSHIP_SECURITY_LOG_CHANNEL_ID` and `CREW_SECURITY_LOG_CHANNEL_ID` to private log channels in their respective guilds (private named security/server/audit/raid logs are discovered as a fallback). Invite the bot with View Audit Log, Manage Webhooks, Manage Messages, Moderate Members, Manage Server and Ban Members, and place its role above targets. Security review DMs include the source server, sanitized evidence, Yes/No reactions and backup buttons. Either verified founder may approve or decline an ordinary ban. Once confirmed, both DMs are locked and the approving founder is logged. Leadership accounts receive ban reviews too. Discord prohibits banning the server owner or users above the bot's role. Audit-confirmed webhook creators are auto-banned when permitted. Review votes are logged and reactions on unrelated messages are ignored. Restart the hosting service after setting the environment variable.
