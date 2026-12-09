# Delta Crew Operations — Task management

This is a Roblox roleplay crew tool. It runs inside the existing Delta Virtual Assistant, using its existing PostgreSQL connection. It is disabled unless the Crew Server ID, task leadership role IDs and database URL are set.

## Configure the bot host

- `DELTA_CREW_GUILD_ID`: Crew Server ID (already used by other bot features).
- `TASK_LEADERSHIP_ROLE_IDS`: comma-separated exact Crew Server leadership role IDs; no automatic Administrator bypass.
- `TASK_LOG_CHANNEL_ID`: private leadership-only text channel for activity.
- `TASK_REVIEW_CHANNEL_ID`: private leadership-only review channel; defaults to logs.
- `TASK_OVERDUE_CHANNEL_ID`: private leadership-only overdue channel; defaults to logs.
- `TASK_REMINDER_HOUR_ET`: local hour in America/New_York, 0–23, default 12.
- `DATABASE_URL`: reuse the bot database; the database user needs permission to create the new crew_tasks table/index.

Invite the existing bot with bot and applications.commands scopes. Give it View Channel, Send Messages and Embed Links in the private staff channels. Check that regular crew cannot view these channels; delivery is refused when @everyone has View Channel. Do not expose real credentials in GitHub.

On restart the bot registers /task only in the configured crew guild without replacing its other guild commands. Existing global commands are unchanged.

## Commands

Leadership: assign, assign-role, edit, extend, reassign, cancel, review, remind, panel.
Crew: list, history, view, complete. All interactions recheck current guild membership; staff actions recheck configured role IDs. Reviewers cannot approve or return their own assignment.

Deadlines use explicit offsets, e.g. `2026-12-06T20:00-05:00`. IDs appear as DAL-1, DAL-2, etc. DM buttons are Task Complete (submits a report for review) and LOA Status (records an availability request for leadership; does not approve leave or pause reminders). Questions go to the configured contact users. /task assign-role creates one independently tracked assignment per human member of a selected role, limited to 50 members per command. Leadership reviews by /task review with feedback; extensions use /task extend. The latest task and report are available via /task view. If DMs are blocked, records remain accessible with slash commands. Private notification delivery may fail; questions and requests are still retained in the database audit record.

Reminder scanning occurs every minute, after the configured local hour for active tasks at least 12 hours old. A database claim limits automatic reminders to one attempt per task per Eastern calendar day across instances; a crash or blocked DM after the claim may skip that day's reminder. Overdue notices are attempted once until a deadline or assignee changes. Submitted/approved/cancelled assignments stop automatic reminders; returned assignments become eligible again. All state changes are conditional on valid current status. Audit history is stored in PostgreSQL; this phase does not add a website dashboard or review buttons.

## Before production

1. Run npm ci, npm run build, npm test.
2. Test in a separate Crew test guild with a disposable database before production.
3. Assign a task to a regular member; verify DM, status, completion submission, /task list, /task view.
4. Disable DMs and assign another; verify assignment persists and delivery warning is returned.
5. Edit, extend, reassign, and cancel tasks; verify old assignee cannot submit after reassignment.
6. Submit a report, return it with feedback, resubmit, approve. Verify self-review and non-leadership management are denied.
7. Test unauthorized guild, removed roles, departed members and stale buttons.
8. Restart the bot and verify records persist, daily reminder claims do not duplicate, and overdue alerts stop after completion.
9. Verify logs/review channels are private and existing Delta bot functions still work.

The website integration is a later phase; avoid applying any website migrations until the storage/API design and authorization boundary are reviewed.

Configure TASK_CONTACT_USER_IDS as comma-separated Discord user IDs if the default crew contacts change. Test role-wide assignment, individual completion, LOA requests and duplicate LOA rejection before production.
