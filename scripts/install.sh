#!/bin/bash
set -e

# Interactive RelayKit installer. Prompts for the owner npub + instance domain,
# auto-generates JWT/admin secrets, writes .env, starts the prod stack, and runs auth setup.
# Re-run any time to change the domain or owner npub (existing values are offered as defaults).

# Must be run from repo root (directory containing docker-compose.yml)
if [ ! -f docker-compose.yml ]; then
  echo "Error: run this from the project root (directory containing docker-compose.yml)"
  exit 1
fi

# Preflight: the stack runs on docker compose — install it via the official convenience
# script when missing, fail loudly only if that's not possible.
ensure_docker() {
  command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 && return 0
  echo "docker (with compose) not found — installing via https://get.docker.com ..."
  if [ "$(id -u)" -eq 0 ]; then
    curl -fsSL https://get.docker.com | sh
  elif command -v sudo >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sudo sh
  else
    echo "Error: docker is missing and neither root nor sudo is available." >&2
    return 1
  fi
  command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1
}
ensure_docker || { echo "Error: docker install failed — install it manually and re-run: curl -fsSL https://get.docker.com | sh"; exit 1; }

# Small servers (the stack runs dokploy + postgres + traefik alongside relaykit) need
# headroom: create 2G swap when RAM < 2G and there's none yet — dokploy on a swapless
# 1G box starves and stops answering mid-install.
if [ "$(id -u)" -eq 0 ] && [ "$(free -m | awk '/^Mem:/ {print $2}')" -lt 2048 ] && [ "$(free -m | awk '/^Swap:/ {print $2}')" -lt 1024 ]; then
  if [ ! -f /swapfile ]; then
    if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
      grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
      echo "✓ created 2G swap (small server)"
    else
      rm -f /swapfile
      echo "Warning: could not create swap — a 1G server may be too small for the stack." >&2
    fi
  fi
fi

# Read an existing .env value (for re-runs / defaults)
env_val() { [ -f .env ] && grep -E "^$1=" .env | head -1 | cut -d= -f2- || true; }

# Prompt with a default (env var wins for non-interactive use)
ask() { # ask VAR "prompt" "default"
  local var="$1" prompt="$2" def="$3" cur
  eval "cur=\${$var:-}"
  if [ -n "$cur" ]; then return; fi
  if [ -n "$def" ]; then read -rp "$prompt [$def]: " val; val="${val:-$def}"; else read -rp "$prompt: " val; fi
  eval "$var=\$val"
}

OWNER_NPUB="${OWNER_NPUB:-}"
RELAYKIT_HOST="${RELAYKIT_HOST:-}"

ask OWNER_NPUB    "Owner npub (only this key can log in)" "$(env_val OWNER_NPUB)"
ask RELAYKIT_HOST "Instance domain (e.g. rkit.example.com)" "$(env_val RELAYKIT_HOST)"

case "$OWNER_NPUB" in npub1*) ;; *) echo "Error: OWNER_NPUB must start with npub1"; exit 1;; esac
[ -n "$RELAYKIT_HOST" ] || { echo "Error: instance domain is required"; exit 1; }

# Reuse existing secrets or generate new ones. ADMIN_PASSWORD persists in .env so re-runs
# sign in with the same credentials the account was created with.
JWT_SECRET="$(env_val JWT_SECRET)"; [ -n "$JWT_SECRET" ] && [ "$JWT_SECRET" != "your-secret-here" ] || JWT_SECRET="$(openssl rand -base64 32)"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-$(env_val ADMIN_PASSWORD)}"
BETTER_AUTH_SECRET="$(env_val BETTER_AUTH_SECRET)"; [ -n "$BETTER_AUTH_SECRET" ] && [ "$BETTER_AUTH_SECRET" != "generate-with-openssl-rand-base64-32" ] || BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-$(openssl rand -base64 18)}"
DEPLOY_HOST="$(env_val DEPLOY_HOST)"
DEPLOY_PATH="$(env_val DEPLOY_PATH)"

# Write .env (preserving deploy settings if present)
{
  echo "JWT_SECRET=$JWT_SECRET"
  echo "BETTER_AUTH_SECRET=$BETTER_AUTH_SECRET"
  echo "RELAYKIT_HOST=$RELAYKIT_HOST"
  echo "OWNER_NPUB=$OWNER_NPUB"
  echo "ADMIN_PASSWORD=$ADMIN_PASSWORD"
  [ -n "$DEPLOY_HOST" ] && echo "DEPLOY_HOST=$DEPLOY_HOST"
  [ -n "$DEPLOY_PATH" ] && echo "DEPLOY_PATH=$DEPLOY_PATH"
} > .env
echo "✓ wrote .env (owner=$OWNER_NPUB, domain=$RELAYKIT_HOST)"

# dokploy-network is declared external in the compose file (it's the shared network the
# stack's services and dokploy deployments attach to) — nothing creates it on a fresh
# server, and compose validates external networks before starting anything.
docker network inspect dokploy-network >/dev/null 2>&1 || docker network create dokploy-network

echo "Starting RelayKit (prod)..."
docker compose --profile prod up -d --remove-orphans

echo "Waiting for Dokploy..."
until curl -sf http://localhost:3020/ > /dev/null 2>&1; do sleep 2; done

# Traefik starts before dokploy has written traefik.yml and cannot hot-reload entrypoints,
# so on a fresh install it runs with defaults (port 80 only, no providers). Restart it now
# that the config exists.
docker compose --profile prod restart dokploy-traefik-prod
echo "✓ Dokploy is up; traefik reloaded"

# Open the apps port block when the host firewall is active (idempotent).
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
  ufw allow 24500:24563/tcp >/dev/null
fi

# Sync the owner npub into the running instance (makes re-runs able to change the owner)
docker compose exec -T relaykit-prod sh -lc "mkdir -p /app/.relaykit && printf '%s' '$OWNER_NPUB' > /app/.relaykit/owner-npub"
echo "✓ owner npub synced"

OWNER_NPUB="$OWNER_NPUB" ADMIN_PASSWORD="$ADMIN_PASSWORD" ./scripts/setup-relaykit-auth.sh

echo ""
echo "Done. RelayKit will be live at https://$RELAYKIT_HOST once Traefik issues the cert (~30s)."
echo "Each app gets its own address on https://$RELAYKIT_HOST (ports 24500-24563, assigned automatically)."
echo "Owner: $OWNER_NPUB"
