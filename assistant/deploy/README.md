# Assistant Launch Configuration

This directory contains launchd job definition for running the assistant API.

## Installation

To activate it:

1. Create the assistant directory:
   ```bash
   mkdir -p ~/.agentview/assistant
   ```

2. Copy the plist file to ~/Library/LaunchAgents:
   ```bash
   cp no.pradhan.assistant.plist ~/Library/LaunchAgents/
   ```

3. Load the job:
   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/no.pradhan.assistant.plist
   ```

4. Verify the API is running:
   ```bash
   curl localhost:7790/health
   ```

## Access

There are no keys. The API answers only this Mac and the peers in `netbird status`, and knows each device by its
NetBird name. To cut a device off, remove it in the NetBird dashboard.

## Backup

On one other Mac that is always on, set `hubBackup` to `true` in `~/.agentview/settings.json`.

## Restoring a backup

Get the database with `bun scripts/restore-backup.ts` on the Mac that keeps the backup, stop the hub, run
`./restore.sh <assistant.sqlite>`, then load the hub again.
[docs/assistant.md](../../docs/assistant.md) says what the script does.

## Unloading

To stop the service:
```bash
launchctl bootout gui/$(id -u) no.pradhan.assistant
```
