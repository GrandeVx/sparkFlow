# Deploying Spark Flow on the Spark

The server runs as the systemd service `spark-flow` on port 7880, user `ascentgx10`. Code in `/opt/ai/spark-flow`, data in `/srv/ai/spark-flow/data`, environment in `/etc/spark-flow.env`. The server runs TypeScript through `tsx`; only the web app is built. Each step is run by hand.

## Install

On the Mac, from the repository (everything committed):

```sh
git archive --format=tar.gz -o /tmp/spark-flow.tar.gz HEAD
scp /tmp/spark-flow.tar.gz gx10-spark:/tmp/
```

On the Spark:

```sh
# 1. Node.js 24 from the official tarball (linux-arm64), unpacked to /opt/node, linked into /usr/local/bin;
#    pnpm through corepack
sudo ln -sf /opt/node/bin/node /usr/local/bin/node
sudo ln -sf /opt/node/bin/corepack /usr/local/bin/corepack
node --version                                            # v24.x; the unit runs /usr/local/bin/node
sudo corepack enable --install-directory /usr/local/bin   # pnpm at the version in package.json

# 2. Code and data folders
sudo mkdir -p /opt/ai/spark-flow /srv/ai/spark-flow/data
sudo chown ascentgx10:ascentgx10 /opt/ai/spark-flow /srv/ai/spark-flow/data
tar -xzf /tmp/spark-flow.tar.gz -C /opt/ai/spark-flow

# 3. Dependencies and the web build
cd /opt/ai/spark-flow
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile
pnpm --filter @spark-flow/web build  # writes apps/web/dist

# 4. Environment: set HOST to `tailscale ip -4`, and ALLOWED_HOSTS to every name the browser uses. Recommended: the
#    full ts.net name (`tailscale status --self --json | jq -r .Self.DNSName`, without its final dot) and the IP.
#    The short name gx10-spark is convenient but relies on Tailscale DNS on each client: your choice.
#    Who may reach port 7880 at all (the owner's devices only) is set in the Tailscale ACL, not here.
sudo install -m 0644 -o root -g root deploy/spark-flow.env.example /etc/spark-flow.env
sudo nano /etc/spark-flow.env

# 5. The LLM's Start and Stop (skip to leave them out: then remove `start`, `stop`, `startTimeoutSec` and `unit` from
#    deploy/llm-providers.spark.json). Start is `systemctl restart` of the supervisor: a oneshot with
#    RemainAfterExit=yes and a no-op ExecStop stays "active" after a stop, so `start` would do nothing. Stop is a
#    root oneshot unit running stop.sh, so no script runs inside Spark Flow's service. Check the comment in
#    qwen38-flash-stop.service about Environment= lines first.
#    ascentgx10 is in the docker group, which is already root-equivalent here: the sudoers rule only keeps the
#    service from widening that.
sudo install -m 0644 -o root -g root deploy/qwen38-flash-stop.service /etc/systemd/system/qwen38-flash-stop.service
sudo systemctl daemon-reload
sudo install -m 0440 -o root -g root deploy/spark-flow.sudoers /etc/sudoers.d/spark-flow
sudo visudo -c
sudo -u ascentgx10 sudo -n -l /usr/bin/systemctl restart qwen38-flash-supervisor.service   # prints it: allowed
sudo -u ascentgx10 sudo -n -l /usr/bin/systemctl start qwen38-flash-stop.service           # prints it: allowed

# 6. The service
sudo install -m 0644 -o root -g root deploy/spark-flow.service /etc/systemd/system/spark-flow.service
sudo systemctl daemon-reload
sudo systemctl enable --now spark-flow
```

Verify, on the Spark and from the Mac:

```sh
systemctl status spark-flow --no-pager
journalctl -u spark-flow -n 50 --no-pager                 # "spark-flow server on http://<HOST>:7880 ... serving ..."
curl -s http://gx10-spark:7880/health                      # {"version":"0.0.0","studio":{"reachable":true,...}}
curl -s http://gx10-spark:7880/app-api/llm/providers       # qwen38 with "service":{"state":...}
systemctl show -p ActiveState --value qwen38-flash-supervisor.service   # what the server reads for its state
curl -sI http://gx10-spark:7880/flows | head -1            # HTTP/1.1 200 OK (the app's page)
```

Exit code 78 in the journal means the environment or the providers file is invalid; the service is not restarted until fixed.

## Update

Before an update, keep the running copy:

```sh
sudo systemctl stop spark-flow
sudo rm -rf /opt/ai/spark-flow.prev && sudo cp -a /opt/ai/spark-flow /opt/ai/spark-flow.prev
rm -rf /opt/ai/spark-flow/* && tar -xzf /tmp/spark-flow.tar.gz -C /opt/ai/spark-flow
cd /opt/ai/spark-flow && COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile && pnpm --filter @spark-flow/web build
sudo systemctl start spark-flow
```

## Roll back

To the previous copy (flow files in `/srv/ai/spark-flow/data` are kept):

```sh
sudo systemctl stop spark-flow
sudo rm -rf /opt/ai/spark-flow && sudo mv /opt/ai/spark-flow.prev /opt/ai/spark-flow
sudo systemctl start spark-flow
```

To remove the service entirely (Studio and the LLM are untouched; data stays in `/srv/ai/spark-flow/data`):

```sh
sudo systemctl disable --now spark-flow
sudo rm /etc/systemd/system/spark-flow.service /etc/systemd/system/qwen38-flash-stop.service /etc/spark-flow.env /etc/sudoers.d/spark-flow
sudo systemctl daemon-reload
```
