SLV Command Center Astra 2.3.0 for Mac

Install or update

1. Press Control+C in the Terminal running V2 or Astra. Both versions use port 8798.
2. Extract the entire ZIP. Keep the app folder beside Install-Astra.command.
3. Double-click Install-Astra.command. Allow Terminal to access Documents and Desktop if prompted.
4. Look for V2.3.0 in the dashboard at http://127.0.0.1:8798. Keep Terminal open while using Astra.
5. Next time, double-click Astra.command on your Desktop. Press Control+C in Terminal to stop.

If macOS cannot verify the unsigned installer, first check that you trust the download and that the files are intact. After trying to open Install-Astra.command, go to System Settings → Privacy & Security. Scroll down to Open Anyway for Install-Astra.command and confirm Open. Stop if your Mac reports malware or damage.
Apple guidance https://support.apple.com/en-us/102445

Your existing files

V2.command and SLV-Trader-V2 stay in place. A first install copies your V2 .env, saved state and journal files if available. An update keeps Astra’s own settings and history. Upgrading from Astra 2.2 also saves a separate copy of V2’s data under SLV-Trader-Astra/local_app/data/legacy-v2 when available. Look in Documents/Codex for SLV-Trader-Astra and the dated backup of your previous version. Keep these folders private.

To restore the previous version, stop Astra. Rename SLV-Trader-Astra to keep its latest data, then rename the dated backup to SLV-Trader-Astra. Replace the Desktop shortcut with a copy of Astra.command from the restored folder’s mac subfolder. The restored app shows history up to the backup time.

Astra uses Codex’s Node.js runtime or a local Node.js 22 or newer. Live feeds require configured credentials.
