# FreshBar: Coffee Shop Stock & Expiry Watch

**Cloud Computing Final Project, Track B (Containers on AWS)**

| | |
| :-- | :-- |
| **Student** | Altaf Parves Shua Ilham |
| **NIU** | 24/536741/TK/59565 |
| **Course** | Cloud Computing, AWS Learner Lab (Week 14 final submission) |
| **Region** | `us-east-1` |

**FreshBar** is a containerized microservices web app for coffee-shop baristas. It stops spoilage with **FEFO (First Expired, First Out)** ordering and stops stockouts with **par-level alerts**. It runs on **Amazon EC2 + Docker Compose**, and its images live in **Amazon ECR**.

| Link | Where |
| :-- | :-- |
| **Demo video** (4:51, YouTube unlisted) | https://youtu.be/5GFpUoXUIaQ |
| **Source code** | this repository |
| **Testing evidence** | [`docs/evidence/`](docs/evidence/) |

## Evaluator quick map

Where to find each grading criterion in under a minute.

| Criterion (points) | What was done | Where to look |
| :-- | :-- | :-- |
| **AWS Deployment (25)** | 2 images in private ECR, `t2.micro` EC2 running the stack from `compose.prod.yaml`, Security Group with only ports 22 (my IP) and 8081, 3 containers `Up (healthy)` | [AWS services](#aws-services-used), [Deploy](#deploy-to-aws-ec2--ecr), screenshots `01` to `05`, video 1:35 to 2:41 |
| **Architecture Design (20)** | As-built diagram, request flow, trust boundaries, service choices with rejected alternatives and trade-offs | [Architecture](#as-built-architecture), [AWS services](#aws-services-used), video 0:00 to 1:35 |
| **Application Functionality (20)** | Full CRUD on `StockBatch`, FEFO ordering, par and expiry alerts, Shift PIN flow, health indicators, degraded mode | [API endpoints](#api-endpoints-entity-stockbatch), video 2:41 to 3:23 |
| **Security & Testing (15)** | 29 automated checks (API, security, persistence, failure/recovery), 10 unit tests, EC2 reboot test | [Testing](#testing-and-evidence), `docs/evidence/` |
| **Documentation (10)** | This README, as-built diagram, API table, deploy and cleanup steps, evidence folder | You are here |
| **Demo & Understanding (10)** | 4:51 video: live app, AWS Console walkthrough, design rationale and trade-offs | [Video](https://youtu.be/5GFpUoXUIaQ) |

## As-built architecture

![As-built architecture](docs/architecture-diagram.png)

Source: [`docs/architecture-diagram.svg`](docs/architecture-diagram.svg)

**Request flow:** browser → Nginx gateway (`:8081`) → `stock-service` (`:3001`, read/write) or `alert-service` (`:3002`, read-only).

- **Storage:** both services share one Docker named volume holding `stock.json` (read-write for `stock-service`, `:ro` for `alert-service`). Writes are atomic (temp file + rename).
- **Network:** backends sit on a private bridge network (`freshbar-internal`) and are **not** published to the host. Only Nginx is reachable.
- **Why two services:** if `alert-service` goes down, stock reads and writes keep working (shown in the video at 3:23).

## AWS services used

| Service | Role in this project | Why / trade-off |
| :-- | :-- | :-- |
| **Amazon EC2** (`t2.micro`, Ubuntu 20.04) | Runs Docker Engine + Compose | Track B requirement; the same containers run locally and in the cloud. Trade-off: single instance, no high availability, manual patching. The lab provides a pre-provisioned instance (renamed `freshbar-w14-server`). |
| **Amazon ECR** (private) | Stores `freshbar-stock-service` and `freshbar-alert-service` (`linux/amd64`) | Managed registry, AES-256 at rest. Trade-off: login needs AWS credentials. |
| **VPC + Security Group** | Network boundary | Inbound only TCP 22 (my IP `/32`) and TCP 8081. Ports 3001 and 3002 are never opened. |
| **IAM (Learner Lab `voclabs`)** | Authenticates the ECR login | Short-lived lab credentials were used once for `aws ecr get-login-password`, then removed. No instance role is attached because the lab restricts it (a role would be better practice). |

**Not used, and why:** ECS/Fargate and Lambda (more moving parts than one small stack needs), RDS/DynamoDB (one entity; a JSON file on a volume keeps cost and setup low).

## API endpoints (entity: `StockBatch`)

Through the Nginx gateway at `http://<host>:8081`. Write routes need the header `X-API-Key: <Shift PIN>`.

| Method & route | Service | Auth | Success | Errors |
| :-- | :-- | :-- | :-- | :-- |
| `POST /stock` | stock | PIN | `201` | `400` invalid input, `401`, `413` body over 16 KB |
| `GET /stock` (`?category=`) | stock | none | `200` (FEFO order) | none |
| `PUT /stock/{batchId}` | stock | PIN | `200` | `400`, `401`, `404` |
| `DELETE /stock/{batchId}` | stock | PIN | `200` | `401`, `404` |
| `GET /alerts` | alert | none | `200` (`expired`, `fefoUseFirst`, `belowPar`) | `502` if alert-service is down |
| `GET /health/stock`, `GET /health/alerts` | both | none | `200` | `502` if the service is down |

Nginx also applies rate limiting (10 req/s per IP, burst 20, then `429`) and security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, CSP).

## Security highlights

- Write routes protected by a Shift PIN (`X-API-Key`), compared in constant time (`crypto.timingSafeEqual`).
- Strict input validation (`400`) and a 16 KB body cap (`413`).
- Containers run as non-root (`USER node`) with native `HEALTHCHECK`s.
- Nginx hides its version, rate-limits per IP, and sends a CSP plus security headers.
- Security Group exposes only 22 (my IP) and 8081. Verified from outside: ports 3001 and 3002 time out.
- No credentials in the repo. `.env` and `*.pem` are git-ignored, and ECR login used short-lived credentials that were removed afterwards.

### Why a Shift PIN instead of user login?

FreshBar runs on one shared tablet behind the counter, used by whoever is on shift. Full login (Amazon Cognito or a user table) would add a user store, token handling and a sign-in screen that slows a barista during a rush, for a single-entity app in a lab with a fixed budget. The PIN is a shared secret checked in constant time (`crypto.timingSafeEqual`) on every write, kept in `.env` (never in git), and reads stay public so the queue is always visible.

- **Trade-off:** no per-person audit trail, and the PIN travels over HTTP in this lab.
- **Upgrade path:** a Cognito user pool behind an ALB with ACM TLS, so each barista signs in and every write is attributable.

## Dependencies and configuration

| Item | Detail |
| :-- | :-- |
| **npm packages** | None. Both services use only Node.js built-ins (`node:http`, `node:fs`, `node:path`, `node:crypto`), so there is no `package.json` to install. |
| **Runtime images** | `node:20-alpine` (services), `nginx:1.27-alpine` (gateway) |
| **Tools needed** | Docker Engine + Compose plugin, Node.js 20 (only for unit tests), AWS CLI (only for ECR push and login) |
| **Config files** | `compose.yaml` (local), `compose.prod.yaml` (EC2 + ECR), `.env.example`, `nginx/default.conf` |

## Run locally

```bash
cp .env.example .env            # optional; SHIFT_API_KEY defaults to "freshbar-dev-pin" locally
docker compose up -d --build
# open http://localhost:8081
node --test tests/unit.test.mjs # unit tests (10)
```

## Deploy to AWS (EC2 + ECR)

1. **Start the Learner Lab** and copy the temporary AWS CLI credentials from *AWS Details*. Export them in your shell only, never in a file in the repo.
2. **Create the ECR repos and push `linux/amd64` images** (from your machine):
   ```bash
   REGION=us-east-1
   ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   ECR=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
   aws ecr create-repository --repository-name freshbar-stock-service --region $REGION
   aws ecr create-repository --repository-name freshbar-alert-service --region $REGION
   aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ECR
   for s in stock alert; do
     docker build --platform linux/amd64 -t $ECR/freshbar-$s-service:latest ./services/$s-service
     docker push $ECR/freshbar-$s-service:latest
   done
   ```
3. **Security Group:** on the instance's group allow only TCP `22` from your IP (`/32`) and TCP `8081`. Do not open 3001 or 3002.
4. **SSH to the EC2 instance** and clone the repo: `git clone https://github.com/altafparves/freshbar-aws-containers.git && cd freshbar-aws-containers`. Install Docker Engine and the Compose plugin if missing.
5. **Configure `.env`** (never commit it): copy `.env.example`, then set `SHIFT_API_KEY` (a throwaway PIN), `ECR_REGISTRY=<account>.dkr.ecr.us-east-1.amazonaws.com`, `IMAGE_TAG=latest`, `HOST_PORT=8081`.
6. **Log in to ECR and start the stack** (with the temporary credentials available in that shell):
   ```bash
   aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin "$ECR_REGISTRY"
   docker compose -f compose.prod.yaml up -d
   docker compose -f compose.prod.yaml ps      # 3 containers Up (healthy)
   docker logout "$ECR_REGISTRY"
   ```
7. Open `http://<EC2_PUBLIC_IP>:8081`.

## Testing and evidence

```bash
# on the EC2 instance (or locally against compose.yaml)
COMPOSE_FILE=compose.prod.yaml ./scripts/verify-w14.sh http://127.0.0.1:8081 "$SHIFT_API_KEY"
```

`scripts/verify-w14.sh` runs **29 checks in four suites** and writes `w14-verification-log.txt`. Result on EC2: **29 passed, 0 failed**. Unit tests: **10/10 passed**.

| Suite | What it proves | Evidence |
| :-- | :-- | :-- |
| **A. API & Alerts** | `201/200/200/200/404` on CRUD, `/alerts` payload | [`06-suite-a-api-alerts.png`](docs/evidence/06-suite-a-api-alerts.png) |
| **B. Security** | `401` without or with a wrong key, `400` on bad input, security headers, Nginx version hidden, containers run as `node`, ports 3001 and 3002 not published | [`07-suite-b-security.png`](docs/evidence/07-suite-b-security.png) |
| **C. Persistence** | Data survives `docker compose restart` and `down` + `up -d` (volume kept) | [`08-suite-c-persistence.png`](docs/evidence/08-suite-c-persistence.png) |
| **D. Failure/Recovery** | alert-service stopped: alerts return `502`, gateway stays up, stock writes still `201`; after `start` everything recovers | [`09-suite-d-failure-recovery.png`](docs/evidence/09-suite-d-failure-recovery.png) |
| **EC2 reboot** (manual) | After `sudo reboot` all 3 containers return `Up (healthy)` via `restart: unless-stopped`, data intact | [`10-reboot-recovery.png`](docs/evidence/10-reboot-recovery.png) |

### Deployment proof

| What | Screenshot |
| :-- | :-- |
| ECR: two private repos, `linux/amd64`, AES-256 | [`01-ecr-repositories.png`](docs/evidence/01-ecr-repositories.png) |
| EC2 instance `freshbar-w14-server`, `t2.micro` | [`02-ec2-instance-details.png`](docs/evidence/02-ec2-instance-details.png) |
| Security Group: only 22 (my IP) and 8081 | [`03-ec2-security-group.png`](docs/evidence/03-ec2-security-group.png) |
| `docker compose ps`: 3 containers healthy, images from ECR | [`04-compose-ps-healthy.png`](docs/evidence/04-compose-ps-healthy.png) |
| Live app on port 8081 | [`05-live-app.png`](docs/evidence/05-live-app.png) |
| Cleanup done: ECR repos deleted, instance stopped | [`11-cleanup.png`](docs/evidence/11-cleanup.png) |

Raw outputs: [`w14-verification-log.txt`](docs/evidence/w14-verification-log.txt) and [`node-test-output.txt`](docs/evidence/node-test-output.txt).

## AWS cleanup

1. On EC2: `docker compose -f compose.prod.yaml down -v`, delete `.env`, clear shell history, `docker logout`.
2. Delete both ECR repositories.
3. **Stop** the pre-provisioned instance (do not terminate it; the lab may not give you another). Remove any local `.pem` key you no longer need.
4. Make sure no AWS credentials remain in any file, then **End Lab**.

All of this was done after the evidence and the video were captured (see `11-cleanup.png`).

## Known limitations

- **HTTP only, no TLS:** Learner Lab has no domain or certificate, so the Shift PIN travels in clear text. Production would use an ALB + ACM.
- **Single instance:** no high availability; data lives on one instance's disk and is removed at cleanup.
- **No instance IAM role:** ECR login used short-lived lab credentials; an instance profile would be better practice.
- **Shared PIN, not user accounts:** no per-barista audit trail (see [why a PIN](#why-a-shift-pin-instead-of-user-login)).

## Project structure

```text
freshbar-aws-containers/
├── compose.yaml              # local stack (builds images)
├── compose.prod.yaml         # EC2 stack (pulls images from ECR)
├── .env.example
├── frontend/                 # static UI served by Nginx
├── nginx/default.conf        # gateway: routing, rate limit, security headers
├── services/
│   ├── stock-service/        # CRUD service (Dockerfile, server.mjs)
│   └── alert-service/        # read-only FEFO / par alerts
├── scripts/verify-w14.sh     # automated test suites A to D
├── tests/unit.test.mjs       # unit tests
└── docs/                     # architecture diagram, deployment plan, evidence/
```

---

Author: **Altaf Parves Shua Ilham** (NIU 24/536741/TK/59565)
