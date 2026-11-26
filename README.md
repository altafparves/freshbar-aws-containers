# FreshBar — Coffee Shop Stock & Expiry Watch (Track B: Containers)

**FreshBar** is a containerized microservices web application built for **AWS Cloud Computing — Week 12 (Track B: Amazon EC2 + Docker + Amazon ECR)**. It helps coffee shop (*kedai kopi*) baristas prevent ingredient spoilage (**FEFO — First Expired, First Out**) and morning-rush stockouts (**Par-Level alerts**) during daily shift handovers.

---

## Why Track B & Microservices?

- **Environment-Safe Portability:** Containerizing both services (`linux/amd64` on Node.js 20 Alpine) and storing images in **Amazon ECR** guarantees identical execution locally and on **Amazon EC2** within AWS Academy's service guardrails.
- **Fault-Isolated Microservices:**
  1. **`stock-service` (`:3001`):** Owns write/read CRUD operations (`POST`, `GET`, `PUT`, `DELETE /stock`).
  2. **`alert-service` (`:3002`):** Read-only microservice computing `expired`, `fefoUseFirst`, and `belowPar` alerts (`GET /alerts`).
  3. **`web` Gateway (`:8081 -> :80`):** Nginx reverse proxy serving the Barista Shift UI and routing `/stock` & `/alerts`.

```mermaid
flowchart LR
    U["Barista Browser"] -->|"HTTP :8081"| EC2["Amazon EC2 (Ubuntu + Docker)"]
    subgraph EC2_BOX["EC2 Docker Compose Stack"]
        NGX["Nginx Reverse Proxy + Static UI (:8081 -> :80)"]
        MS1["stock-service (:3001)"]
        MS2["alert-service (:3002)"]
        VOL[("Shared Volume /data/stock.json")]
    end
    ECR["Amazon ECR (Private Registry)"] -->|"docker pull"| EC2_BOX
    IAM["IAM STS (voclabs Role)"] -.->|"ECR Auth Token"| EC2
    NGX -->|"/stock/*"| MS1
    NGX -->|"/alerts"| MS2
    MS1 -->|"Read / Write"| VOL
    MS2 -->|"Read Only (:ro)"| VOL
```

---

## Documentation

| Document | File |
| :--- | :--- |
| **1. Architecture Diagram** | [`docs/architecture-diagram.svg`](docs/architecture-diagram.svg) |
| **2. Design Brief (1–2 Pages)** | [`docs/DESIGN_BRIEF.md`](docs/DESIGN_BRIEF.md) |
| **3. Deployment Plan** | [`docs/DEPLOYMENT_PLAN.md`](docs/DEPLOYMENT_PLAN.md) |

---

## Project Structure

```text
freshbar-aws-containers/
├── compose.yaml
├── docs/
│   ├── DESIGN_BRIEF.md
│   ├── DEPLOYMENT_PLAN.md
│   └── architecture-diagram.svg
├── frontend/
│   └── index.html
├── nginx/
│   └── default.conf
├── services/
│   ├── stock-service/
│   │   ├── Dockerfile
│   │   └── server.mjs
│   └── alert-service/
│       ├── Dockerfile
│       └── server.mjs
└── tests/
    └── unit.test.mjs
```

---

## API Endpoints (`1 Entity: StockBatch`)

| Microservice | Method & Route | Description |
| :--- | :--- | :--- |
| `stock-service` | `POST /stock` | Register a new ingredient batch (`201`) |
| `stock-service` | `GET /stock` | List batches sorted by earliest `expiryDate` (FEFO) |
| `stock-service` | `PUT /stock/{batchId}` | Update `qty`, `parLevel`, or `expiryDate` (`200`) |
| `stock-service` | `DELETE /stock/{batchId}` | Dispose/remove a batch (`200`) |
| `alert-service` | `GET /alerts` | Return `expired`, `fefoUseFirst`, and `belowPar` alerts (`200`) |

---

## Quick Start (Local Docker)

```bash
docker compose build
docker compose up -d
# Open http://localhost:8081 in your browser
```

### Example `curl` Connectivity Checks

```bash
# 1. Create a batch
curl -X POST http://localhost:8081/stock \
  -H "Content-Type: application/json" \
  -d '{"itemName":"Oatside Oat Milk 1L","category":"DAIRY","storageZone":"CHILLER","qty":4,"parLevel":6,"unit":"carton","expiryDate":"2026-11-28"}'

# 2. List batches (FEFO sorted) & check alerts
curl http://localhost:8081/stock
curl http://localhost:8081/alerts
```

## Run Unit Tests

```bash
node --test tests/unit.test.mjs
```
