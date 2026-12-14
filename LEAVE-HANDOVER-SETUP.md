# Leave coverage and ticket handover

IT Admin → Leave & Handover provides two separate actions:

- Schedule an active IT Technician as backup for an administrator's leave. Dates use Malaysia time. During coverage, new unassigned tickets appear in the backup's queue, with temporary review/assignment access and notifications. This makes tickets available for triage; it does not silently assign every incoming ticket.
- Hand over up to 50 selected reviewed, unresolved tickets immediately to an active IT person. A required handover note appears in each ticket. The assignment, note and immutable audit record are saved atomically. Another active administrator can perform an emergency handover.

The backup keeps their IT Technician role. Coverage does not grant user administration, reports, reminder administration or ticket deletion. Future, expired, cancelled coverage and coverage from a suspended administrator do not grant additional server access. Tickets already assigned to a technician remain assigned after coverage ends. Existing administrator notifications continue.

## Publish the required backend changes

1. In Firebase Console → ticketing-a8461 → Realtime Database → Rules, back up the currently deployed rules, then replace them with the complete `database.rules.json` from this change and publish. Do not paste rules into the Data tab. The monitoring/reminder download copies contain the same rules.
2. In the existing Google Apps Script project, update `Code.gs` and `Notifications.gs` from `google-apps-script/`. Keep the existing project, script properties and mail-state file; do not reset notification state.
3. Save the script. Under Deploy → Manage deployments, edit the existing web-app deployment, choose a new version and deploy. Updating the existing deployment preserves its URL. The scheduled notification trigger uses the saved notification code.
4. Reload the website/desktop app. Schedule a short test period, submit a test request and confirm the backup can review and assign it. End coverage and confirm temporary review access disappears while assigned tickets remain available.

The Windows software loads the hosted website, so this feature does not change the installer, collector or enrollment credentials. No production tickets, users, assignments or schedules were changed while developing or testing this feature.

## Photo-service diagnosis (separate, awaiting approval)

The attachment endpoint currently configured by the website returned a Google access-denied / “You need permission to access this item” page during a read-only check. This is consistent with the screenshot's “Failed to fetch”, but the exact deployment setting needs confirmation in the owner's Apps Script account. Check the intended deployment URL, web-app access settings and any Workspace restrictions. No deployment settings were changed during diagnosis.

Two code-confirmed photo-panel issues remain unchanged pending approval:

- A failed list request still shows “No photos attached”, which can incorrectly imply the ticket has no photos.
- Direct “Add photos” clears the selected input and does not use the retained-file/stable-upload-ID retry path used by ticket/reply submission. A failed upload cannot be retried from that selection; an uncertain upload can be duplicated if manually selected again.

These findings are a targeted source/deployment review, not a guarantee that all production devices, email delivery or third-party settings are fault-free.


## Calendar-linked automatic handovers

Apply Leave in Calendar and optionally select an active IT backup. The existing five-minute calendar trigger transfers reviewed unresolved tickets to the backup during the recorded leave, retaining their priority and dates, and writes a ticket-history note. Tickets stay assigned to the backup after leave. For an administrator on leave, an IT technician backup also receives temporary unassigned queue/review access; a staff leave does not elevate permissions. Edit or cancel the calendar leave to change linked coverage. Manual Leave & Handover coverage remains separate. Overlapping leave or a backup who is also on leave is skipped; resolve conflicting records before leave starts.

Publish the rules first, then save the updated Calendar.gs and Notifications.gs in the existing Apps Script project. Do not reset trigger or mail state.
