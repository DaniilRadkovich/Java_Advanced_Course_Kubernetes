# Kubernetes Infrastructure & Deployment Guide

This repository contains the Kubernetes manifests and automation scripts required to deploy 
the microservices architecture on a local development cluster using **Minikube**.

## System Architecture Prerequisites

Before deploying, ensure that all application source code repositories and this Kubernetes
repository are cloned under the same parent directory (`IdeaProjects`):

```text
IdeaProjects/
├── kubernetes/               # This repository
├── apigateway/
├── authservice/
├── orderservice/
├── paymentservice/
└── userservice/
```

### Core Requirements
* [Minikube](https://k8s.io) installed and configured.
* [Docker Desktop](https://docker.com) or Docker Engine installed on the host machine.
* `kubectl` CLI tool installed.

---

## Local Deployment Strategy (Minikube Flow)

To guarantee reproducible builds and avoid mutable state issues on clean clusters, this project
uses **immutable image tags (`v1.0.0`)** combined with the `minikube image load` strategy.
Images are built natively via the host Docker daemon and then securely loaded directly into 
the Minikube cluster cache.

### Automated Deployment

An automation script is provided to handle the entire chain: checking prerequisites, building
project source code, copying images into Kubernetes, and applying manifests in the correct order.

1. Navigate to the kubernetes project folder:
   ```bash
   cd /Users/user/IdeaProjects/kubernetes
   ```

2. Grant execution permissions to the script:
   ```bash
   chmod +x deploy.sh
   ```

3. Run the automated script:
   ```bash
   ./deploy.sh
   ```

---

## Manual Step-by-Step Deployment


### 1. Start the Local Cluster
```bash
minikube start
```

### 2. Build App Images
Build individual components from their respective workspace roots with localized tags:
```bash
docker build -t apigateway:1.0.0 ../apigateway
docker build -t authservice:1.0.0 ../authservice
docker build -t orderservice:1.0.0 ../orderservice
docker build -t paymentservice:1.0.0 ../paymentservice
docker build -t userservice:1.0.0 ../userservice
```

### 3. Load Images into Minikube
Push the locally compiled images into the local Minikube container runtime environment:
```bash
minikube image load apigateway:1.0.0
minikube image load authservice:1.0.0
minikube image load orderservice:1.0.0
minikube image load paymentservice:1.0.0
minikube image load userservice:1.0.0
```
*To verify that the images have successfully cached inside the cluster, run:* 
`minikube image ls --format=table`

### 4. Deploy Infrastructure and Apps via Kustomize
Instead of applying manifests individually, use the native Kubernetes Kustomize engine to inject
configurations, update image tags, and deploy everything in a single declaration:
```bash
kubectl apply -k .
```

*Note: If your `kustomization.yaml` file is located inside a specific directory like `apps/`, 
change the command to `kubectl apply -k apps/`.*

### 5. Cleaning up the Cluster
To delete all application tracks managed by Kustomize cleanly from your environment:
```bash
kubectl delete -k .
```

---

## Verification & Operations


### Check Deployment Rollout
Monitor cluster pod statuses in real time until all containers transition to the `Running` phase:
```bash
kubectl get pods -w
```

### Cleaning or Updating the Cluster
If you modify your Java source code, rerun the `deploy.sh` script to rebuild images and update
the active pods. If you ever need to purge the deployment cache to start over completely on 
a clean environment, execute:
```bash
kubectl delete -f apps/ --recursive
```
