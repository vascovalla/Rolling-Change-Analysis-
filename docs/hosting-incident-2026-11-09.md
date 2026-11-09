# Rolling Analysis outage investigation: 9 November 2026

## Confirmed findings

- The public Rolling Analysis ngrok tunnel was registered and pointed to port 8798, but a local request was refused because no application listener was running. The immediate failure was the local app, rather than Bloomberg or the tunnel.
- The active master watchdog supervised other dashboards but omitted Rolling Analysis from both app checks and required tunnel checks. The standalone hosting script was a one-time launcher. An exited app therefore stayed down.
- The machine had not rebooted since 12 October. The retained app logs had no terminal traceback, and queried Windows Application/System events had no matching Python crash or restart record. The precise trigger of the original exit remains unknown. Missing supervision explains why it stayed down, not why it originally exited.
- OneDrive had also rolled the active Git branch back to `d1ea375`. Its conflict branch `main-MCHSO-D1` still held the approved latest commit `f2be585`; all six conflicting source/test files matched that commit exactly. A full Git bundle was saved under `outputs/hosting-investigation-2026-11-09/before-recovery.bundle`, then the active branch was fast-forwarded to the preserved approved commit. Conflict copies were retained. This confirms version drift, but does not establish that OneDrive terminated the app.

## Changes

Added a dedicated Windows task, `JCAP-RollingAnalysis-Hosting`, independent of the chat and shared dashboard supervision. It checks every 15 seconds, starts at sign-in, and has an indefinite one-minute repeating trigger plus restart settings. It ignores overlapping instances and has no runtime limit. It runs under the signed-in user's interactive token.

The watchdog restarts a missing app, gives startup a grace period, tolerates transient HTTP failures, and only stops an unresponsive owner whose command matches this Uvicorn app and exact port. It logs database health separately and restores only a missing Rolling Analysis tunnel through the existing agent API. It does not restart the shared ngrok agent or other dashboards.

Scheduled launches using a new LocalAppData script path failed during validation. The installed task uses the verified project script and explicit `logs/hosting` path, without a scheduler working-directory override. The actual scheduler-owned process and its logs were verified before recovery testing. Timestamped app stdout/stderr files and five-minute watchdog heartbeats now retain evidence for future incidents.

## Verification

- Isolated Windows PowerShell tests passed for healthy preservation, absent-app launch, startup grace, the four-failure threshold, exact-port/owner guards and isolated tunnel restoration.
- Controlled app-stop test: watchdog PID 114356 replaced app PID 148084 with PID 82268, and `/health` returned 200 in 12.0 seconds.
- Controlled watchdog-stop test: Windows replaced watchdog PID 114356 with PID 73500 in 3.4 seconds in that test. The app remained healthy. This observed delay depends on trigger timing and is not a guaranteed restart time.
- Local database health and public HTTP checks returned 200 after recovery.

Hosting remains dependent on this PC being powered on and the user signed in. The new task is process recovery, not an external cloud deployment.
