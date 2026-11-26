# Week 12 Deployment Plan — AWS Academy (Track B: EC2 + Docker + ECR)

## 1. Local Build & Verification (Pre-AWS)
1. Run unit tests:
   ```bash
   node --test tests/unit.test.mjs
   ```
2. Build and run multi-container stack locally (exposed on `http://localhost:8081`):
   ```bash
   docker compose build
   docker compose up -d
   curl http://localhost:8081/stock
   curl http://localhost:8081/alerts
   docker compose down
   ```

---

## 2. AWS ECR Setup & Image Push (`us-east-1`)
1. Start the **AWS Academy Lab** (`Start Lab` → green `AWS` indicator).
2. Open **AWS Details → AWS CLI → Show** and configure temporary AWS CLI session credentials (`us-east-1`).
3. Create private ECR repositories and push `linux/amd64` Docker images:
   ```bash
   ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   REGION=us-east-1

   aws ecr create-repository --repository-name freshbar-stock-service --region $REGION
   aws ecr create-repository --repository-name freshbar-alert-service --region $REGION
   aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com

   docker build --platform linux/amd64 -t freshbar-stock-service ./services/stock-service
   docker tag freshbar-stock-service:latest $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/freshbar-stock-service:latest
   docker push $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/freshbar-stock-service:latest

   docker build --platform linux/amd64 -t freshbar-alert-service ./services/alert-service
   docker tag freshbar-alert-service:latest $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/freshbar-alert-service:latest
   docker push $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com/freshbar-alert-service:latest
   ```

---

## 3. EC2 Container Deployment & Connectivity Verification
1. Open inbound `TCP 8081` on the EC2 Security Group:
   ```bash
   aws ec2 authorize-security-group-ingress --group-id <SG_ID> --protocol tcp --port 8081 --cidr 0.0.0.0/0
   ```
2. Copy `compose.yaml`, `frontend/`, and `nginx/` to EC2, authenticate Docker with **Amazon ECR**, pull both images, and start the stack:
   ```bash
   sudo docker compose up -d
   sudo docker compose ps
   ```
3. Verify live CRUD and alert endpoints over HTTP:
   ```bash
   # Create (POST)
   curl -X POST http://<EC2_PUBLIC_IP>:8081/stock \
     -H "Content-Type: application/json" \
     -d '{"itemName":"Oatside Oat Milk 1L","category":"DAIRY","storageZone":"CHILLER","qty":4,"parLevel":6,"unit":"carton","expiryDate":"2026-11-28"}'

   # Read & Alerts (GET)
   curl http://<EC2_PUBLIC_IP>:8081/stock
   curl http://<EC2_PUBLIC_IP>:8081/alerts

   # Update (PUT) & Delete (DELETE)
   curl -X PUT http://<EC2_PUBLIC_IP>:8081/stock/<BATCH_ID> -H "Content-Type: application/json" -d '{"qty":8}'
   curl -X DELETE http://<EC2_PUBLIC_IP>:8081/stock/<BATCH_ID>
   ```
4. Click **End Lab** in AWS Academy once verification and screenshots are complete to preserve lab budget.
