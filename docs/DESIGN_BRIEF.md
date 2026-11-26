# Design Brief — FreshBar (Coffee Shop Stock & Expiry Watch)

**Course:** AWS Cloud Computing — Week 12 Individual Project  
**Track:** Track B | Containers (`Amazon EC2 + Docker + Amazon ECR`)  

---

## 1. Use Case & Problem Statement

Independent coffee shops (*kedai kopi*) operate on tight margins with fast-moving perishable ingredients. During daily shift handovers, baristas face four recurring losses:
1. **Milk & Alt-Milk Spoilage:** Fresh milk and oat milk expire quickly (3–5 days opened) when older cartons sit behind newer stock in the chiller.
2. **House Syrup Fermentation:** House-made *Gula Aren* (palm sugar) spoils within days if not prioritized.
3. **Coffee Bean Staling:** Espresso beans lose peak aroma 3–4 weeks post-roast.
4. **Morning Rush Stockouts:** Closing shifts forget to flag low oat milk or 16oz ice cups before opening.

**FreshBar** solves this with two F&B industry rules—without AI or complex POS integration:
- **FEFO (*First Expired, First Out*):** Automatically sorts batches by closest expiry date and flags items expiring soon (`≤ 3 days` for Dairy/Syrup, `≤ 5 days` for Beans).
- **Par Level (*Safety Stock*):** Flags any item where `qty < parLevel` so baristas restock before the morning rush.

---

## 2. Chosen Track & Microservices Architecture

**Track B (`EC2 + Docker + ECR`)** was selected to match AWS Academy guardrails while decoupling the application into **two independent containerized microservices** behind an **Nginx** reverse proxy:
- **`stock-service` (Container 1, Port `3001`):** Owns all write/read CRUD operations on `/stock`.
- **`alert-service` (Container 2, Port `3002`):** Read-only analytical service evaluating FEFO and Par-Level rules on `/alerts`. If `alert-service` restarts, baristas can still log stock via `stock-service`.
- **`web` Gateway (Container 3, Port `8081` → `80`):** Serves the single-page Barista UI and routes API traffic without conflicting with existing port `80` lab services.
- **Amazon ECR + EC2 (`us-east-1`):** `linux/amd64` Docker images are encrypted (`AES-256`) in **Amazon ECR**, authenticated via temporary IAM STS tokens (`voclabs` role), and pulled onto **Amazon EC2** (`Ubuntu 20.04`) in a public VPC subnet (Security Group allowing `TCP 8081`, `80`, and `22`).

*(See `docs/architecture-diagram.svg` for the labeled component, data flow, and IAM/security diagram.)*

---

## 3. Single Data Entity (`StockBatch`)

| Field | Type | Example | Notes |
| :--- | :--- | :--- | :--- |
| `batchId` **(PK)** | `String` | `"BAT-A1B2C3"` | Auto-generated unique batch ID |
| `itemName` | `String` | `"Oatside Oat Milk 1L"` | Ingredient or packaging name |
| `category` | `String` | `"DAIRY"` | `DAIRY` \| `SYRUP` \| `BEANS` \| `PACKAGING` |
| `storageZone` | `String` | `"CHILLER"` | `CHILLER` \| `BAR` \| `DRY_STORE` |
| `qty` | `Number` | `4` | Current stock count (`>= 0`) |
| `parLevel` | `Number` | `6` | Minimum safe stock threshold (`>= 0`) |
| `unit` | `String` | `"carton"` | `carton` \| `bottle` \| `kg` \| `sleeve` |
| `expiryDate` | `String \| null` | `"2026-11-28"` | `YYYY-MM-DD` (`null` for `PACKAGING`) |
| `updatedAt` | `String` | `"2026-11-26T12:00Z"` | ISO-8601 timestamp |

---

## 4. CRUD & Alert Endpoints

| Service | Method & Path | Purpose | Status Codes |
| :--- | :--- | :--- | :--- |
| `stock-service` | `POST /stock` | Create new ingredient batch | `201`, `400` |
| `stock-service` | `GET /stock` | List batches sorted by FEFO (`?category=` filter) | `200` |
| `stock-service` | `PUT /stock/{batchId}` | Update stock count (`+1`/`-1`) or expiry date | `200`, `400`, `404` |
| `stock-service` | `DELETE /stock/{batchId}` | Dispose expired or empty batch | `200`, `404` |
| `alert-service` | `GET /alerts` | Compute `expired[]`, `fefoUseFirst[]`, `belowPar[]` | `200` |

---

## 5. Key Decisions & AWS Academy Constraints

- **Microservice Separation:** Splitting `stock-service` and `alert-service` isolates read-only alert calculations from core CRUD writes.
- **AWS Academy Guardrails:** Uses pre-provisioned EC2 compute, private ECR repositories, and STS `voclabs` session tokens within the allowed lab permissions boundary.
- **Storage Choice:** Uses a shared Docker volume (`/data/stock.json`) with read-only mount (`:ro`) on `alert-service` for strict service ownership and easy portability.
