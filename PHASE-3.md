
# Phase 3 — SOS
Implemented against build step 3 in NETRA_implementation_prompt.pdf. Phase 4 is not started.

## Changes
- Two-second hold with a five-second cancellable countdown and seven optional emergency types.
- Keyboard operation, modal focus containment, Escape cancellation and mobile SOS dock outside the scrolling controls.
- GPS metadata and missing-value handling. An optional GPS request never delays dispatch.
- Separate durable IndexedDB queue, priority for unsent incidents, retries while NETRA is open, and immutable incident IDs.
- Authenticated private fleet endpoint, PostgreSQL persistence, idempotent retry, device ownership checks and Command Center acknowledgement.
- False-alarm updates preserve the original incident. These records are excluded from routine road-event deduplication.
- Real receipt states in SOS status, health and the pinned event log. One video banner displays SOS above ordinary detection notices.
- Call 112, a large visible number and a configured SMS link. The user must initiate any call or message.
- Test mode is off on every load, explicitly labelled, disables call/text links and pauses live SOS network requests. Test records stay local and are excluded from the operational event log. The backend rejects test incidents.

## Setup
Use the existing private fleet stack, not the public bus feed.

1. Start Docker Desktop and run `scripts/start-fleet.sh` if the fleet service has never been configured.
2. Otherwise run `docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml up -d --build`.
3. Open the Command Center at `/?tab=command-center`, sign in and enroll the operator's bus.
4. Enter the issued device token under SOS settings on `/onboard/`. Set an optional emergency phone contact.
5. Enable SOS alert sound in the Command Center with a user gesture. Sound depends on browser permission and the tab remaining active.
6. Use HTTPS for any remote deployment. Configure the trusted reverse proxy to overwrite X-Forwarded-Proto; keep the fleet service port private. Only localhost development accepts HTTP.

Device tokens are stored on the operator's browser. Use a dedicated trusted device. Admin sessions use the existing HttpOnly cookie. No new external emergency integration is configured. A Command Center receipt does not mean emergency services have been dispatched.

## Validation
- TypeScript and production Docker build.
- API integration against disposable PostgreSQL on localhost:8101, never production records. Authentication, malformed data, missing GPS, duplicate retries, cross-device ownership, acknowledgement, false-alarm preservation, test rejection and origin checks.
- Browser SOS tests using isolated contexts and intercepted receipts. Brief tap, hold/countdown, cancellation, test mode, offline save, reload, retry, acknowledgement and false alarm.
- Command Center browser sign-in and acknowledgement against the disposable real API.
- Existing layout regression at 16 viewport sizes from 375 to 1920 px, navigation, keyboard focus, settings, GPS denial, offline edits, export, camera/fullscreen and driver recording safeguards.
- Existing detector-lane failure tests and event/deduplication unit tests.

Test commands are in `tests/sos-api.mjs`, `tests/sos-browser.cjs` and `tests/sos-command.cjs`. API and Command Center tests deliberately require a disposable server on port 8101 with the test-only credentials named in those files. They must not be pointed at a live operator database. Browser tests require Playwright and CHROMIUM_EXECUTABLE.

## Operational limits
- A closed or suspended browser cannot be relied on to retry or sound alerts. Pending incidents resume when the site is reopened.
- Real phone calls, SMS delivery, cellular loss while driving, physical GPS, background audio and a public HTTPS deployment have not been field-tested.
- No promises of dispatch, emergency response time or production safety certification are made.
- Driver monitoring remains unavailable until Phase 4. Road model accuracy is unchanged by this phase.
- SOS records are deliberately retained, rather than applying the earlier five-record cleanup request to emergency history.
