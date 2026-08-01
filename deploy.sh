#!/bin/bash

set -e

# Automatically detects the shared parent directory: /Users/user/IdeaProjects
IDEAPROJECTS_DIR="$(cd "$(dirname "${BASH_SOURCE}")/.." && pwd)"

# Frontend directory (override with: FRONTEND_DIR=/path/to/frontend ./deploy.sh)
FRONTEND_DIR="${FRONTEND_DIR:-"$IDEAPROJECTS_DIR/frontend"}"

# Directory for logs of background processes (port-forwards, frontend)
LOG_DIR="$IDEAPROJECTS_DIR/kubernetes/logs"
mkdir -p "$LOG_DIR"

echo "=== 1. Checking Minikube Status ==="
if ! minikube status &> /dev/null; then
    echo "❌ Minikube is not running. Please start it using: minikube start"
    exit 1
fi

echo "=== 2. Building Docker Images on the Host Machine ==="
docker build -t apigateway:1.0.0 "$IDEAPROJECTS_DIR/apigateway"
docker build -t authservice:1.0.0 "$IDEAPROJECTS_DIR/authservice"
docker build -t orderservice:1.0.0 "$IDEAPROJECTS_DIR/orderservice"
docker build -t paymentservice:1.0.0 "$IDEAPROJECTS_DIR/paymentservice"
docker build -t userservice:1.0.0 "$IDEAPROJECTS_DIR/userservice"

echo "=== 3. Loading Images into the Minikube Cluster ==="
minikube image load apigateway:1.0.0
minikube image load authservice:1.0.0
minikube image load orderservice:1.0.0
minikube image load paymentservice:1.0.0
minikube image load userservice:1.0.0

echo "=== 4. Applying Manifests via Kustomize ==="
kubectl apply -k .

echo "=== 5. Verifying Pod Status ==="
echo "Waiting for all deployments to roll out..."
for deploy in apigateway authservice orderservice paymentservice userservice; do
    kubectl rollout status "deploy/$deploy" --timeout=300s
done

echo "Waiting for all statefulsets to roll out..."
for sts in authservice-postgres orderservice-postgres userservice-postgres \
           paymentservice-mongodb userservice-redis kafka; do
    kubectl rollout status "sts/$sts" --timeout=300s
done

echo "All resources are ready:"
kubectl get pods

echo "=== 6. Starting Port-Forwards ==="
# Kill stale port-forwards from previous runs to avoid "address already in use"
pkill -f "kubectl port-forward svc/" 2>/dev/null || true
sleep 1

start_port_forward() {
    local svc="$1"
    local local_port="$2"
    local remote_port="$3"
    local label="$4"
    nohup kubectl port-forward "svc/$svc" "$local_port:$remote_port" \
        > "$LOG_DIR/port-forward-$label.log" 2>&1 &
    echo "  $label: http://localhost:$local_port (pid $!)"
}

start_port_forward apigateway 8080 8080 "API Gateway"
start_port_forward authservice-postgres 5431 5432 "AuthService Postgres"
start_port_forward orderservice-postgres 5433 5432 "OrderService Postgres"
start_port_forward userservice-postgres 5434 5432 "UserService Postgres"
start_port_forward paymentservice-mongodb 27018 27017 "PaymentService MongoDB"

echo "=== 7. Starting Frontend ==="
if [ ! -d "$FRONTEND_DIR/node_modules" ]; then
    echo "  Installing frontend dependencies (npm install)..."
    (cd "$FRONTEND_DIR" && npm install)
fi
(cd "$FRONTEND_DIR" && nohup npm run dev > "$LOG_DIR/frontend.log" 2>&1 &)
echo "  Frontend (Vite) → http://localhost:5173 (log: $LOG_DIR/frontend.log)"

echo
echo "=== Deploy finished ==="
echo "  API Gateway:      http://localhost:8080"
echo "  Frontend:         http://localhost:5173"
echo "  Postgres Auth:    localhost:5431  (svc/authservice-postgres)"
echo "  Postgres Orders:  localhost:5433  (svc/orderservice-postgres)"
echo "  Postgres Users:   localhost:5434  (svc/userservice-postgres)"
echo "  MongoDB Payments: localhost:27018 (svc/paymentservice-mongodb)"
echo
echo "Logs are in $LOG_DIR"
echo "To stop background processes: pkill -f 'kubectl port-forward svc/'; pkill -f 'vite'"
