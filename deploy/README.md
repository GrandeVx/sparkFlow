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

# 5. The LLM's Start and Stop: the services file runs `docker start` / `docker stop` on the container the user
#    already uses (qwen38-flash-next-tf-fp4-ab, FP4 weights). ascentgx10 is in the docker group, so no sudo rule is
#    needed; to leave the controls out, remove `start`, `stop` and `startTimeoutSec` from the file. The same file
#    lists the video engine LTX-2.5 (`video`, see "LTX-2.5" below); a file that is only a list of LLMs still works.
sudo install -m 0644 -o root -g root deploy/llm-providers.spark.json /etc/spark-flow-llm.json
#    and set LLM_PROVIDERS_FILE=/etc/spark-flow-llm.json in /etc/spark-flow.env.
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
docker ps --filter name=qwen38-flash-next-tf-fp4-ab   # the LLM container
curl -sI http://gx10-spark:7880/flows | head -1            # HTTP/1.1 200 OK (the app's page)
```

Exit code 78 in the journal means the environment or the providers file is invalid; the service is not restarted until fixed.

## LTX-2.5

A second video engine for the Video node: LTX-2.5 (community "Uncensored Turbo v1.1" weights, about 36.5 GB) in its
own ComfyUI, read-only in `/opt/ai/comfyui-ltx25`, on `127.0.0.1:8188`, with its folders under `/srv/ai/spark-flow/ltx/`.
It takes about 57 GB while loaded: it does not fit beside Studio's loaded models or the LLM. Spark Flow starts it from
a Video node (Start), after checking that Studio and our runs are idle and the LLM is stopped, and after releasing
Studio's idle memory; while it is loading or loaded, Spark Flow sends Studio no work and the LLM cannot start. Its
clips are saved in `/srv/ai/spark-flow/data/media` (`@media/ltx-….mp4`); ComfyUI keeps its own copy in
`/srv/ai/spark-flow/ltx/output/video`, which nothing removes.

```sh
# The unit (not enabled: started and stopped from the UI only) and the sudo rule for exactly its start and stop
sudo install -m 0644 -o root -g root deploy/spark-flow-ltx.service /etc/systemd/system/spark-flow-ltx.service
sudo systemctl daemon-reload
sudo install -m 0440 -o root -g root deploy/spark-flow-ltx.sudoers /etc/sudoers.d/spark-flow-ltx
sudo visudo -cf /etc/sudoers.d/spark-flow-ltx             # "parsed OK"
sudo -u ascentgx10 sudo -n -l /usr/bin/systemctl start spark-flow-ltx.service   # prints the command: allowed
# The services file needs the `video` entry of deploy/llm-providers.spark.json (copy it again if it is in /etc)
sudo systemctl restart spark-flow
curl -s http://gx10-spark:7880/app-api/engines             # [{"id":"ltx25",...,"service":{"state":"stopped",...}}]
```

To leave LTX-2.5 out, remove the `video` entry from the services file and restart Spark Flow.

### Model packages

The Models page installs other LTX-2.5 builds (the official int8 one, gated: it needs a Hugging Face token of an
account that accepted the licence; the community GGUF Q8 one) into `/srv/ai/spark-flow/data/models/<package>/`, and
chooses the one the engine runs on (`models/active.json`; without it, the uncensored build above). The token is kept
in `/srv/ai/spark-flow/data/hf-token` (mode 0600). The uncensored build stays where it is, root-owned: the page cannot
delete it (`sudo rm -r /opt/ai/ltx25-lab/community/split` does, once another build is active).

LTX-2.5's ComfyUI finds the packages through `/srv/ai/spark-flow/data/models/extra_model_paths.yaml`
(`--extra-model-paths-config` in the unit, beside its own `extra_model_paths.yaml`). Spark Flow writes that file at
each start, and ComfyUI does not start without it: after installing the updated unit, restart Spark Flow once before
starting LTX-2.5.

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
sudo rm /etc/systemd/system/spark-flow.service /etc/spark-flow.env /etc/spark-flow-llm.json
sudo systemctl stop spark-flow-ltx; sudo rm /etc/systemd/system/spark-flow-ltx.service /etc/sudoers.d/spark-flow-ltx
sudo systemctl daemon-reload
```
