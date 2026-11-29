#!/bin/bash
set -e

# One linear flow: wait for dokploy → if the bootstrap key already exists, done →
# otherwise register-or-sign-in the system account, promote it, create + verify the
# bootstrap API key. Safe to re-run: the key check is the only branch.
#
# Usage: OWNER_NPUB=your_npub ADMIN_PASSWORD=generated_by_install ./scripts/setup-relaykit-auth.sh

DOKPLOY_BASE_URL="${DOKPLOY_BASE_URL:-http://localhost:3020}"

if [ -z "$OWNER_NPUB" ] || [ -z "$ADMIN_PASSWORD" ]; then
  echo "Error: OWNER_NPUB and ADMIN_PASSWORD environment variables are required"
  exit 1
fi

SYSTEM_EMAIL="system@relaykit.local"
SYSTEM_PASSWORD="$ADMIN_PASSWORD"

echo "Waiting for Dokploy to be ready..."
until curl -sf "$DOKPLOY_BASE_URL/" > /dev/null 2>&1; do sleep 2; done

# Prefer the dev service locally, prod on servers.
if docker compose ps --status running --services | grep -qx "relaykit-dev"; then
  RELAYKIT_SERVICE="relaykit-dev"
elif docker compose ps --status running --services | grep -qx "relaykit-prod"; then
  RELAYKIT_SERVICE="relaykit-prod"
else
  echo "Error: No running relaykit service found."
  exit 1
fi

# Already provisioned? Then there is nothing to do.
BOOTSTRAP_KEY=$(docker compose exec -T "$RELAYKIT_SERVICE" sh -lc "cat /app/.relaykit/bootstrap-key 2>/dev/null || true" | tr -d '\r\n')
if [ -n "$BOOTSTRAP_KEY" ]; then
  echo "✓ Already set up — bootstrap key present"
  exit 0
fi

# Provision the system account + verified API key. Always push the repo's copy of the
# script first — the image's baked copy can be older than the repo, and setup fixes
# must not wait for an image release.
docker compose cp scripts/automate-dokploy-setup.js "$RELAYKIT_SERVICE":/app/scripts/automate-dokploy-setup.js
docker compose exec -T \
  -e SYSTEM_EMAIL="$SYSTEM_EMAIL" -e SYSTEM_PASSWORD="$SYSTEM_PASSWORD" -e OWNER_NPUB="$OWNER_NPUB" \
  "$RELAYKIT_SERVICE" node /app/scripts/automate-dokploy-setup.js

# The account is created by the step above (role "user"); promote it after so the live
# role applies to every request the key makes.
docker compose exec -T dokploy-postgres psql -U dokploy -d dokploy -c "UPDATE \"user\" SET role = 'admin' WHERE email = '$SYSTEM_EMAIL';" > /dev/null 2>&1
echo "✓ System account promoted to admin"

echo "✓ RelayKit setup complete"
