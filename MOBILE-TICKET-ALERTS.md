# MT Helpdesk • phone ticket notifications

**No console setup is needed for in-app banners.** Sign in on a phone, tap the bell at the top right, then **Test in-app alert**. Android APK users should install the new release; the old APK can show the in-app banner but does not have the new native notification channel.

**To receive alerts after you close the app**, IT needs to complete the one-time setup below. You can do one platform first. Nothing in GitHub automatically changes Google Cloud, Firebase or the live Apps Script deployment.

## 1. Get the public app settings

Use the existing [ticketing-a8461 project](https://console.firebase.google.com/project/ticketing-a8461/settings/general), not a new project.

- **Android APK:** under Project settings → General → Your apps, find the Android app for `com.mountaintorq.helpdesk`. If missing, choose Add app → Android, enter that exact package and register it. Copy its **App ID** (starts with `1:679746711317:android:`). The APK initialises Firebase at runtime; no APK rebuild or uploaded JSON file is needed.
- **iPhone / Android browser:** under [Project settings → Cloud Messaging](https://console.firebase.google.com/project/ticketing-a8461/settings/cloudmessaging), find **Web Push certificates** → **Key pair**. Use the existing public key or generate a pair if there is none. Copy only the public key. Do not replace an active key.
- Confirm the **Firebase Cloud Messaging API (HTTP v1)** is enabled in this project. For web, also check the **FCM Registration API**. The Google account running the script must have permission to send FCM messages in this project, and the existing Firebase database and user lookup permissions. Do not grant these permissions to staff or to the web client.
- Do not post a private VAPID key, service-account file, private signing key, OAuth token or notification token in GitHub, chat or browser code. No service-account download or database rules change is needed. The existing database root must deny client reads and writes to `privateTicketAlertsV1`.

## 2. Update the existing Apps Script

Sign in as the **owner of the Helpdesk attachment service**. Open its existing Apps Script project. Keep a copy of the current files and note the current web app version before changing them. Keep the current email and calendar files and triggers.

1. Add a Script file called **MobilePush**. Paste [MobilePush.gs](google-apps-script/MobilePush.gs) into it.
2. In [Code.gs](google-apps-script/Code.gs), copy just the new four-action phone block (from the line containing `"phoneConfig"` through its closing brace) into the existing `doPost`, immediately before `const access = authorize_(request);`. Do not replace your Drive folder or other local settings. The sender uses the helpers in [Notifications.gs](google-apps-script/Notifications.gs); check that these are present: `ownerJson_`, `registeredEmails_`, `activeBackups_`.
3. Under Project Settings, show the manifest. In [appsscript.json](google-apps-script/appsscript.json), the new entry in the existing `oauthScopes` list is `https://www.googleapis.com/auth/firebase.messaging`. Add that one entry, preserving the others. Save.
4. In Project Settings → Script properties, **add** the properties below for the platform(s) you want. Keep the existing properties. These are public client settings and are returned to authenticated clients. Do not enter any private keys here.

| Property name | Value |
|---|---|
| `MT_ANDROID_APP_ID` | Android App ID from step 1 |
| `MT_WEB_PUSH_PUBLIC_KEY` | Web Push public key from step 1, one line, no spaces |
| `MT_ANDROID_CLIENT_API_KEY` | Optional: the Android app’s public Firebase client API key if the existing web client key is browser-restricted. Use the Android app’s `current_key` from its Firebase client configuration, not a server key. Keep API restrictions; do not loosen them. |

5. In the editor, select **setupMobileTicketAlerts** and click **Run** once. Check the project and the new messaging permission before authorising. It takes a baseline so old tickets do not all ring. A single trigger named **pollMobileTicketAlerts** should appear. If enabling the second platform later, add the missing property and run setup again.
6. Choose **Deploy → Manage deployments**. Edit the existing web app, select **New version**, and deploy. Keep the same web app URL, execution identity and access settings. Do not create a different endpoint. Confirm a photo still uploads and the current calendar still syncs.

## 3. On each phone

- **Android:** install or update the [MT Helpdesk APK](https://itlegend-co.github.io/ticketing/) from the sign-in page. Use a device with Google Play services for background push. Check that Android notifications and the **Ticket activity** channel are allowed.
- **iPhone:** use iOS 16.4 or newer. In Safari, open [MT Helpdesk](https://itlegend-co.github.io/ticketing/), tap **Share → Add to Home Screen**, select **Open as Web App** if offered, then open it from that icon. Not a regular Safari tab.
- Sign in. Tap the **bell → Enable phone alerts → Allow**. If you enabled alerts earlier, select **Retry background setup** or reopen the app. Wait for **On, including when Helpdesk is closed**, then tap **Send test notification**. This sends only to this device. A test while the status says “while Helpdesk is open” is local and does not confirm background delivery.
- For an end-to-end test, put the app in the background, lock the phone and have another authorised account submit a test ticket. Check the IT admin or active backup phone. Assign it to the technician and check their phone. Reply as the technician and check the requester. Tap an alert to open the ticket. Use non-confidential test data and confirm a signed-out phone stays quiet.

## What to expect

The sender checks about once per minute, not instantly. Short-lived changes can be combined. The Apps Script trigger, device settings, connectivity and push service can delay or prevent delivery. The app sends no ticket subject, reply, email address or attachment in the push. Open the app to see details under your normal access permissions. For an urgent outage, call IT through your internal channels as well.

IT administrators and active backups get new unassigned requests. Technicians get assignments and relevant updates. Employees and Management receive updates to their own requests. Existing calendar and upload notifications are separate. Turning off ticket alerts in the bell menu, or signing out, clears the local binding. Registrations are renewed when the app opens and expire after 60 days without renewal. The sender keeps up to eight installations per user, an owner-only change snapshot and a short retry queue. Keep Apps Script editor access limited to authorised administrators.

**Troubleshooting:** if background setup fails, check the two property names, the matching Google Cloud project, owner permissions, APIs, current deployment version, trigger and Apps Script Executions. Confirm the latest app is open; close all old Helpdesk windows and reopen, without clearing pending uploads. Do not share device tokens in screenshots. Monitor Apps Script execution and URL Fetch quotas and Firebase download usage. To pause the background sender, run **stopMobileTicketAlerts**. To roll back the web app, edit the existing deployment back to its previous version.

[Firebase Android](https://firebase.google.com/docs/android/setup) · [Web Push](https://firebase.google.com/docs/cloud-messaging/js/client) · [Apple Home Screen notifications](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) · [Apps Script deployments](https://developers.google.com/apps-script/concepts/deployments)
