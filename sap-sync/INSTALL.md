# SAP → Fleet Tracker scheduled task (on the SAP server)

Same setup as `refresh_crm.ps1`: a PowerShell job in Task Scheduler, every 15 minutes, reading SAP Business One read-only
and sending the data to https://fleet.bharatsteels.in.

## 1. File
Copy `refresh_fleet.ps1` to `C:\scripts\`.

## 2. config.ini
Add two lines to `C:\scripts\config.ini` (server, database, username, password stay as they are):

    fleet_url=https://fleet.bharatsteels.in
    fleet_push_secret=<long random text — the SAME value as SAP_PUSH_SECRET in the Fleet Tracker's Vercel settings>

Make a secret in PowerShell: `[Convert]::ToBase64String((1..36 | % {Get-Random -Max 256}))`
If config.ini has `crm_db_user` / `crm_db_password` (the read-only login), the fleet task uses it too.

## 3. First run by hand
PowerShell (not cmd):

    powershell -ExecutionPolicy Bypass -File C:\scripts\refresh_fleet.ps1

Watch `C:\scripts\refresh_fleet.log`. A good run lists the vehicles, the number of trips (sales + pickups) and vehicle
postings, and ends with `Done.` If a query fails, the log names the SAP column — send that line over.
The vehicle list and each vehicle's SAP expense account come from the app (Vehicles & drivers), so set those first.

## 4. Schedule every 15 minutes
Administrator Command Prompt (one line):

    schtasks /Create /TN "BSC Fleet Refresh" /RU SYSTEM /RL HIGHEST /SC MINUTE /MO 15 /F /TR "powershell -NoProfile -ExecutionPolicy Bypass -File C:\scripts\refresh_fleet.ps1"

Run it now: `schtasks /Run /TN "BSC Fleet Refresh"`.

## Checks
- The app header shows the time of the last SAP update; if the task stops for 45 minutes or a run fails, the dashboard shows a warning.
- Stop: `schtasks /End /TN "BSC Fleet Refresh"`. Remove: `schtasks /Delete /TN "BSC Fleet Refresh" /F`.
