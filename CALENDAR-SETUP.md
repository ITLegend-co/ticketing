# IT Calendar deployment

The calendars are visible to active IT Admin, IT Technician and Management profiles. Management is read-only; employees cannot access the calendars.

## Features

- Malaysia-time month grid and daily agenda, with source and assignee filters.
- IT tasks, site visits and appointments linked to tickets the current user can access.
- Admins manage all Helpdesk events. Technicians create their own and edit/delete events currently assigned to them. Only admins reassign events.
- Existing Leave & Handover coverage appears as read-only events from the scheduled service. This does not grant leave-management permissions.
- Google → Helpdesk only. Google events are read-only; Helpdesk events are not exported. Every 5 minutes the worker refreshes a window of the past 90 days through the next 366 days. Recurring occurrences, edits, cancellations and deletions are handled by replacing a fully fetched snapshot. Failed fetches retain the prior snapshot for the same calendar and show a failure status.
- Google all-day dates are displayed as calendar dates in Malaysia; timed events use their explicit UTC offset. The sync window and last-success time appear in the UI.
- The team feed contains only active IT users' IDs/names, coverage summaries and the selected calendar's event details. It does not expose the full user directory or grant extra ticket access.

## Activation order

1. Deploy the updated `database.rules.json` to the existing Firebase project (`ticketing-a8461`) using the normal project-owner deployment process. Keep the default deny rules. `calendarFeed` must remain client-write-denied.
2. In the existing Apps Script project that contains `Code.gs` and `Notifications.gs`, add `Calendar.gs` and update `appsscript.json`. Keep the existing files and configuration. The new manifest adds only the Google Calendar events read-only scope.
3. In the Apps Script project's associated Google Cloud project, enable Google Calendar API.
4. Share the dedicated MT IT Team calendar with the Google account running the existing Apps Script service, granting permission to read event details. Keep the calendar private; do not use a public feed or a personal calendar.
5. Under Apps Script Project Settings → Script properties, set `IT_TEAM_CALENDAR_ID` to the dedicated calendar's ID. This is server configuration; no OAuth tokens are stored in browser code.
6. Run `installITCalendarSync` in the Apps Script editor as that account and approve the requested Calendar read permission. This performs the first sync and creates one 5-minute trigger. The owner also needs Firebase Database write access for the new snapshot, in addition to the existing read access.
7. Check Apps Script Executions and `/calendarFeed`: Google status should be `Connected`, with a recent `googleSyncedAt`. No web-app redeploy is needed solely for this scheduled worker; existing attachment endpoints are unchanged.
8. Deploy the web application from the reviewed branch. Sign in as admin and technician; verify the calendar. Confirm Employee/Management accounts have no calendar access.
9. In Google Calendar, create a test work event, edit it, then delete it. Verify each change appears within the next scheduled sync. Verify a multi-day all-day event and a recurring event. Delete the test event after validation.

The calendar can be used for Helpdesk events before Google is connected, once the database rules and web app are deployed. Run the worker without `IT_TEAM_CALENDAR_ID` to supply the team/leave feed only. To disconnect Google, remove that property and run `syncITCalendar`; the next snapshot removes Google events while keeping Helpdesk events intact.

## Verification

- `npx tsc --noEmit`
- `npm test`
- `npm run build`
- `npx firebase-tools emulators:exec --project demo-mtmonitor --config firebase.monitoring-tests.json --only auth,database "node tests/calendar-emulator.mjs"`

The emulator test uses only demo data. Never point it at production.

## Scope

Email/push reminders, two-way Google sync, recurring Helpdesk events, renewal tracking and historical Google events outside the rolling window are not included in this first version. Existing Helpdesk and Google reminder systems are unchanged.

## Two Google calendars

Keep `IT_TEAM_CALENDAR_ID` and add `EIZZAT_CALENDAR_ID` in Apps Script project settings. The script owner needs read access to both calendar IDs. Google Calendar sharing permissions control who can edit: IT Admin only for IT Calendar, Eizzat only for Eizzat Calendar; grant the sync account read-only access to Eizzat Calendar. Do not publish either calendar publicly. The worker stays read-only and refreshes both snapshots independently every five minutes. Helpdesk cannot write to Google Calendar. Publish the updated Realtime Database rules to allow Management read-only access. On the first launch after this update, reminder settings default to enabled for both Google calendars and 15 minutes before; device settings can be changed afterward.

### Recording leave

Use **Apply Leave** in Calendar. A full-day range includes the last date; partial-day leave uses Malaysia time. IT personnel can record their own leave; IT Admin can record and edit leave for any active IT person. Management has read-only access. Records appear immediately under Leave, without HR approval or Google sync. Choose a backup in Apply Leave to hand over reviewed, unresolved tickets when leave starts. Leave without a backup remains calendar-only. Do not add private medical information to shared notes. Publish the updated database rules before deploying the interface.


### Ticket schedules and automatic handovers

Update Calendar.gs and Notifications.gs in the existing Apps Script project after publishing the rules. The existing five-minute trigger handles automatic handovers and ticket start/deadline calendar entries; no new trigger is needed. Start and deadline are required for new assignments. Existing assigned tickets without dates remain valid. Use Save ticket changes without writing a reply; routine automatic ticket emails still apply. Ticket calendar events contain only ticket numbers and time, and follow the assigned person. The worker skips overlapping/conflicting leaves or unavailable backups, processes up to 50 transfers per run, and does not automatically return tickets when leave ends.
