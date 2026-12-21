# Remote Checker Service

Stateless Node HTTP service for offloading large submissions (`CHECKER-LIMIT` on the Cloudflare Worker Durable Object) onto a dedicated host behind Cloudflare Tunnel.

It runs `analyzeProjectCodeV2(..., { limits: LOCAL_CHECKER_LIMITS })` inside a bounded `worker_threads` worker (concurrency = 1, max queue = 3, hard timeout = 10s, max body = 12 MiB) and fails closed if `REMOTE_CHECKER_TOKEN` is unset or `checkerVersion` does not match `packages/content/src/bundle-manifest.json`.

## 1. Environment file (`0600`)

Generate a strong shared secret and store it outside the repository:

```bash
sudo install -m 0600 /dev/null /etc/workshop-remote-checker.env
sudo tee /etc/workshop-remote-checker.env > /dev/null <<'EOF'
REMOTE_CHECKER_TOKEN=replace-with-32-byte-random-hex
HOST=127.0.0.1
PORT=8788
EOF
```

## 2. `systemd` service unit

Install dependencies once in the checkout (`pnpm install --frozen-lockfile`) on Node >= 26, then create `/etc/systemd/system/workshop-remote-checker.service`:

```ini
[Unit]
Description=Poem Workshop Remote Checker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=workshop
WorkingDirectory=/opt/workshop
Environment=NODE_OPTIONS=--max-old-space-size=768
EnvironmentFile=/etc/workshop-remote-checker.env
# If Node is installed via nvm/fnm rather than system PATH, replace `/usr/bin/env node` with the absolute `node` binary path.
ExecStart=/usr/bin/env node tools/remote-checker/server.mjs
MemoryMax=1536M
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Enable and verify locally:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now workshop-remote-checker
curl -sS http://127.0.0.1:8788/health
```

## 3. Cloudflare Tunnel (`cloudflared`)

Keep the service bound strictly to `127.0.0.1:8788` and expose it only through a dedicated private/service hostname in `cloudflared` (never open port 8788 on the public firewall):

```yaml
# /etc/cloudflared/config.yml
tunnel: <tunnel-id>
credentials-file: /etc/cloudflared/<tunnel-id>.json

ingress:
  - hostname: remote-checker.internal.example.com
    service: http://127.0.0.1:8788
  - service: http_status:404
```

Verify over HTTPS:

```bash
curl -sS https://remote-checker.internal.example.com/health
```

## 4. Configure Cloudflare Worker secrets

Set the Worker secrets for the target environment (for example `production`):

```bash
pnpm --filter @workshop/worker exec wrangler secret put REMOTE_CHECKER_URL --env production
# Enter: https://remote-checker.internal.example.com

pnpm --filter @workshop/worker exec wrangler secret put REMOTE_CHECKER_TOKEN --env production
# Enter: <same token as /etc/workshop-remote-checker.env>
```

If either secret is unset, or if the remote checker is unreachable, busy (`503`), timed out (`504`), or mismatched (`409`), the Worker safely degrades to `needs_human` with the original DO report.

## 5. Updating on production `v*` tags

The service enforces exact `checkerVersion` parity (`409 checker_version_mismatch` on drift). Always deploy the remote checker from the same `v*` production tag used by `deploy-production.yml`—do **not** track `main` on the production VPS, otherwise staging checker changes on `main` will cause `409` mismatches against production:

```bash
cd /opt/workshop
git fetch --tags origin
git checkout --detach vX.Y.Z
pnpm install --frozen-lockfile
sudo systemctl restart workshop-remote-checker
curl -sS http://127.0.0.1:8788/health
```

Before considering the rollout complete, compare the running service's `checkerVersion` from `/health`
with `revision` in `packages/content/src/bundle-manifest.json` at the exact Worker release tag. A healthy
HTTP status or an unchanged `review-checker.mjs` hash is not enough: a browser-checker-only change
can also change the aggregate revision. Do the same version check for both services after a rollback.
