#!/bin/bash

set -e

# Automatically detects the shared parent directory: /Users/user/IdeaProjects
IDEAPROJECTS_DIR="$(cd "$(dirname "${BASH_SOURCE}")/.." && pwd)"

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
echo "Waiting for all containers to roll out..."
kubectl get pods -w
