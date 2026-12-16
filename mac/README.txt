SLV Command Center Astra 2.2.0 for Mac

1. Stop V2 by pressing Control+C in its Terminal window. Both versions use port 8798.
2. Extract the ZIP. Keep the app folder beside Install-Astra.command.
3. Double-click Install-Astra.command once. Allow Terminal access to Documents and Desktop if prompted.
4. Astra opens your browser at http://127.0.0.1:8798. Keep Terminal open while using the dashboard.
5. Next time, double-click Astra.command on your Desktop. Press Control+C in Terminal to stop it.

This is an unsigned local script. If macOS blocks it, review the files and verify their source before deciding whether to approve the launch. No administrator password is required.

The installer leaves Desktop/V2.command and Documents/Codex/SLV-Trader-V2 untouched. It creates Documents/Codex/SLV-Trader-Astra, copying your V2 .env and local state once if present. Treat both folders as private. Settings and history stay separate after installation. Live feeds require configured credentials. Confirm the version, account, positions and feed status before relying on the display.

Astra uses the Node.js runtime in Codex first, then looks for a local Node.js 22 or newer. No extra packages are downloaded.
