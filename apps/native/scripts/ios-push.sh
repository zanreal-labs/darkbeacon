#!/usr/bin/env bash
# Adds APNs (aps-environment: production, or APS_ENVIRONMENT=development for a dev build) to the
# iOS app's entitlements, after `tauri ios init`
# made the Xcode project in src-tauri/gen/apple (docs/native.md). Run it again after every init.
# On the Mac only (PlistBuddy).
set -euo pipefail
env=${APS_ENVIRONMENT:-production}

cd "$(dirname "$0")/../src-tauri/gen/apple" 2>/dev/null || {
  echo "No src-tauri/gen/apple: run 'npm run tauri -- ios init' first." >&2
  exit 1
}
buddy=/usr/libexec/PlistBuddy
file=$(find . -maxdepth 2 -name '*_iOS.entitlements' | head -1)
if [ -z "$file" ]; then
  echo "No *_iOS.entitlements in gen/apple. In Xcode: target › Signing & Capabilities › + Push Notifications." >&2
  exit 1
fi
if "$buddy" -c 'Print :aps-environment' "$file" >/dev/null 2>&1; then
  "$buddy" -c "Set :aps-environment $env" "$file"
else
  "$buddy" -c "Add :aps-environment string $env" "$file"
fi
# The project must point its signing at this file, or the entitlement never reaches the app.
if ! grep -q "$(basename "$file")" project.yml project.pbxproj */project.pbxproj 2>/dev/null; then
  echo "Warning: the Xcode project does not name $file; add Push Notifications in Xcode instead." >&2
fi
echo "APNs ($env) in $file:"
"$buddy" -c 'Print' "$file"
