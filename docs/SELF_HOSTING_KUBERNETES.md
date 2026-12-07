# Self-hosting openGym on Kubernetes

Example manifests for a small cluster, contributed from a K3s setup with the Gateway API and
cert-manager. Read [SELF_HOSTING.md](SELF_HOSTING.md) first: the passkey requirement (HTTPS,
`RP_ID`, `ORIGIN`), the settings in `.env.example` and the backup advice apply here unchanged.

openGym is pretty simple — a frontend, an API backend and its PostgreSQL. The exercise pictures
and animations are part of the web image, so nothing is downloaded at start-up. There are only a
few resources to create:

- `kubernetes/postgresql.yaml`: PostgreSQL 17 as a one-pod StatefulSet with its own PVC,
  `opengym-postgres`, and a Service only the namespace can reach. Its password comes from the
  `opengym-db` Secret, which kustomize generates from `kubernetes/postgres.env`.
- 1 PVC: `opengym-data` (the session secret and uploaded photos and videos).
- 1 Deployment running the API and the web container in a single pod, for simplicity. It stays at
  one replica with the `Recreate` strategy: the API keeps the accounts in memory between writes and
  refuses to start beside another API on the same database, and the data PVC is `ReadWriteOnce`.
- An HTTPRoute (the example uses the Gateway API; an Ingress to the `opengym` Service on port 80
  works as well), plus a cert-manager Certificate for the hostname.

```bash
git clone https://github.com/DuarteSantos8/openGym   # or https://gitlab.com/DuarteSantos8/opengym — same repo
cd openGym
# In kubernetes/deployment.yaml, set RP_ID and ORIGIN in spec.template.spec.containers[api].env
# to your hostname, and the hostname in kubernetes/httproute.yaml.
# The database password (letters and digits: it goes into the API's DATABASE_URL as it is):
cp kubernetes/postgres.env.example kubernetes/postgres.env
sed -i.bak "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" kubernetes/postgres.env
kubectl apply -k kubernetes/
```

Notes:

- **Backups** are two things, as in [SELF_HOSTING.md](SELF_HOSTING.md#6-backups): a `pg_dump` of the
  database — `kubectl exec -n fitness opengym-postgres-0 -- pg_dump -U opengym -Fc opengym >
  opengym.dump` — and the `opengym-data` volume. Never copy the `opengym-postgres` volume while the
  database runs.
- **A PostgreSQL of your own** (17 or later): leave `postgresql.yaml` and the `secretGenerator` out
  of `kustomization.yaml`, and set `DATABASE_URL` on the `api` container from a Secret of yours
  instead of the two variables that build it.
- **Upgrading from the file layout** (1.4 and earlier): apply the new manifests over the old ones,
  keeping `opengym-data`. On its first start the API imports the files it finds there into the
  empty database and leaves them as they were ([details](SELF_HOSTING.md#upgrading-from-the-file-layout)).
- The web container listens on 8080 (`NGINX_PORT`), not on the image's default 80: it runs as
  uid 101, which can bind a port below 1024 only where the runtime sets
  `net.ipv4.ip_unprivileged_port_start=0`, as Docker does and most Kubernetes runtimes do not.
  The Service still answers on port 80 and targets the container's `web` port by name. Writing
  your own manifests, keep `NGINX_PORT` at 1024 or higher, or set that sysctl on the pod.
- The manifests create and use the `fitness` namespace (`kubernetes/namespace.yaml`, set on every
  resource by `kubernetes/kustomization.yaml`; rename it in both), and a Gateway
  called `eg` in `envoy-gateway-system` with an `https` listener; change both to match your
  cluster. The Gateway has to terminate TLS; this was tested with
  [Envoy Gateway](https://gateway.envoyproxy.io) and [cert-manager](https://cert-manager.io).
- The images are the published `ghcr.io/duartesantos8/opengym-api` and `opengym-web`. The AI
  Coach with an API key works on that same API image; the Claude and Codex sign-in providers
  need the `coach` build target, which is not published — build it yourself (see
  [AI_COACH.md](AI_COACH.md)).
- The images are pinned to a release (`1.4.1`), the API and the web image always to the same
  one. To update, read the release notes, set the new version on both and apply again; pinning
  to `latest` instead means a restarted pod can come back on a version you never chose.
- Coming from a version before 1.4.0: the `media-download` initContainer and the `opengym-media`
  PVC are gone, since the media now ship in the web image. Once the new pod runs, delete the old
  claim with `kubectl delete pvc opengym-media -n fitness` (`kubectl apply -k` leaves it in place).
- Settings are environment variables on the `api` container, named as in `.env.example`. Keep
  secrets such as the push keys in a Kubernetes Secret and load them with `envFrom`.
- **Client addresses.** The web container overwrites `X-Forwarded-For` with the address it was
  reached from (see `web/nginx.conf.template`), and behind a Gateway that is the gateway's pod,
  not the visitor. So the sign-in throttle, which counts attempts per address, acts on the whole
  instance at once, and the activity log records the gateway's address. `TRUST_PROXY` is left
  off because it would not change that: the API would read the same gateway address from the
  header — and any pod that reaches port 3000 directly could put its own address there. Getting
  real visitor addresses needs the gateway to preserve them (for example
  `externalTrafficPolicy: Local` on its LoadBalancer Service) and to set a header of its own that
  overwrites whatever a client sent; pass that through with `CF_CONNECTING_IP` on the `web`
  container (as `.env.example` describes for Cloudflare), turn on `TRUST_PROXY=1` on the `api`
  container, and add a NetworkPolicy so only the web container's pod reaches port 3000.
