# InnoJavaAdvanced — Project Description

**InnoJavaAdvanced** is a project based on microservice architecture. The backend is built on Java / Spring, 
all services are orchestrated in **Kubernetes (minikube)**, and services exchange events through **Kafka**. 
The frontend is a **React 19** SPA (Vite + TypeScript) with a client cabinet and an admin panel.

---

## 1. Overall Architecture

```
                        ┌──────────────────────────┐
                        │   Frontend (React/Vite)  │
                        │   http://localhost:5173  │
                        │   /api → proxy :8080     │
                        └────────────┬─────────────┘
                                     │ /api/v1/**
                        ┌────────────▼──────────────┐
                        │   API Gateway (:8080)     │
                        │   Spring Cloud Gateway    │
                        │       + JWT filter        │
                        └──┬─────┬──────┬─────┬─────┘
                           │     │      │     │
              ┌────────────▼┐ ┌──▼───┐ ┌▼─────▼──┐ ┌───────────────┐
              │ authservice │ │ user │ │  order  │ │ paymentservice│
              │    :8081    │ │:8082 │ │  :8083  │ │     :8084     │
              │  PostgreSQL │ │ PG + │ │ Postgres│ │    MongoDB    │
              └─────────────┘ │ Redis│ └───┬─────┘ └──────┬────────┘
                              └──────┘     │              │
                              Kafka ◄──────┴──────────────┘
```

**Order flow (via Kafka):**

1. An admin creates an order → `orderservice` publishes a `CREATE_ORDER` event to the **`order-events`** topic.
2. `paymentservice` consumes the event, "processes the payment" (the status is decided randomly — see section 7), 
3. saves the payment in MongoDB and publishes an event to the **`payment-events`** topic.
4. `orderservice` consumes the event and updates the order status: `SUCCESS → PAID`, `FAILED → CANCELLED`.

---

## 2. Tech Stack

### Backend (Java 21 / Spring Boot 3)
| Service | Port | Key dependencies | Database |
|---|---|---|---|
| apigateway | 8080 | Spring Cloud Gateway (WebFlux), jjwt | — |
| authservice | 8081 | Spring Web, Security, jjwt, BCrypt, Liquibase | PostgreSQL `auth_users` |
| userservice | 8082 | Spring Web, Security, Redis Cache, Liquibase | PostgreSQL + Redis (20-min TTL) |
| orderservice | 8083 | Spring Web, Security, Spring Data JPA, Spring Kafka, Resilience4j, Liquibase | PostgreSQL |
| paymentservice | 8084 | Spring Web, Security (OAuth2 Resource Server), Spring Data MongoDB, Spring Kafka, Resilience4j, Mongock | MongoDB |

- **Kafka** (KRaft, `apache/kafka`) — topics `order-events`, `payment-events`.
- **Shared JWT secret** (HMAC-SHA256) — every service validates tokens with the same secret.
- DB migrations: **Liquibase** (PostgreSQL services), **Mongock** (paymentservice).

### Frontend
- **React 19**, **React Router 7**, **TypeScript 6**, **Vite 8**.
- **Oxlint** as linter; build `npm run build` = `tsc -b && vite build`.
- **lucide-react** icons, **@fontsource/inter** (self-hosted Inter font).
- Custom UI kit (no third-party CSS frameworks): `Button`, `Input`, `Card`, `Modal`, `ConfirmDialog`, `DataTable`, `Pagination`, `Badge`/`StatusBadge`, `StatCard`, `Avatar`, `Spinner`/`EmptyState`.
- Theming via CSS variables: **dark theme by default**, light theme toggled by the `data-theme` attribute.
- Dev server proxy: `/api → http://localhost:8080` (API Gateway), dev port 5173.

---

## 3. Project Structure

```
/Users/user/IdeaProjects/
├── apigateway/        # Spring Cloud Gateway (reactive)
├── authservice/       # registration / login / JWT
├── userservice/       # users + payment cards (+ Redis)
├── orderservice/      # orders, items, order items (+ Kafka producer/consumer)
├── paymentservice/    # payments in MongoDB (+ Kafka consumer/producer)
└── kubernetes/
    ├── deploy.sh      # build → load images → apply → port-forward → frontend
    ├── apps/          # service manifests
    └── dbs/           # DB manifests (postgres, mongodb, kafka, redis)

/Users/user/Documents/Default Project/
└── frontend/          # React SPA (Vite + TS)
```

---

## 4. Authentication & Authorization

- Registration/login go through **authservice** only. Passwords are stored with BCrypt.
- **Access token** — 1 hour; **Refresh token** — 24 hours. Tokens are returned **in the JSON response body** (no cookies).
- Access-token JWT claims: `sub` (login), `id` (userId), `role`, `type: access`.
- The **gateway** validates `Authorization: Bearer <access>` and forwards the `X-User-Id` / `X-User-Role` headers downstream.
- Roles: **`USER`**, **`ADMIN`** (an admin can promote a user via `POST /api/v1/auth/promote/{id}`).
- The frontend stores tokens in `localStorage` and auto-refreshes the access token 60 seconds before expiry and on a `401` (`POST /api/v1/auth/refresh`).

**permitAll (no token):** `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `/actuator/**`. All other endpoints require an access token.

---

## 5. Event-Driven Model (Kafka)

| Topic | Producer | Consumer | Purpose |
|---|---|---|---|
| `order-events` | orderservice | paymentservice (group `payment-group`) | "Order created" → create a payment |
| `payment-events` | paymentservice | orderservice (group `order-group`) | "Payment processed" → change order status |

The `order-events` publication happens **after the transaction commit** (`@TransactionalEventListener(AFTER_COMMIT)`). Payment and order statuses change only through events.

---

## 6. API Endpoints

All paths go through the **API Gateway** at `http://localhost:8080`. Auth header: `Authorization: Bearer <accessToken>` (except endpoints marked "public").

### 6.1 Authentication — `POST /api/v1/auth/*`

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/api/v1/auth/register` | **public** | Register. Body: `login, name, surname, birthDate, email, password`. Response: `userId, login, role, accessToken` |
| POST | `/api/v1/auth/login` | **public** | Login. Body: `login, password`. Response: `accessToken, refreshToken` |
| POST | `/api/v1/auth/refresh` | **public** | Refresh tokens. Body: `refreshToken`. Response: new `accessToken + refreshToken` |
| POST | `/api/v1/auth/promote/{id}` | **ADMIN** | Promote a user to admin |

### 6.2 Users — `GET|POST|PUT|PATCH|DELETE /api/v1/users/**`

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/api/v1/users` | **ADMIN** | List (pagination, `name`/`surname` filters) |
| GET | `/api/v1/users/{id}` | **ADMIN** or **owner** | Get a user |
| POST | `/api/v1/users` | **ADMIN** | Create a profile |
| PUT | `/api/v1/users/{id}` | **ADMIN** or **owner** | Update a profile |
| PATCH | `/api/v1/users/{id}/activation` | **ADMIN** | Activate |
| PATCH | `/api/v1/users/{id}/deactivation` | **ADMIN** | Deactivate |
| DELETE | `/api/v1/users/{id}` | **ADMIN** | Delete |
| POST | `/api/v1/users/internal` | **internal** (header `X-Internal-Key`) | Create user used by authservice during registration |
| DELETE | `/api/v1/users/internal/{id}` | **internal** (header `X-Internal-Key`) | Compensate on registration rollback |

### 6.3 Payment Cards — `GET|POST|PUT|PATCH|DELETE /api/v1/cards/**`

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/api/v1/cards` | **ADMIN** | All cards (pagination, `holder` filter) |
| GET | `/api/v1/cards/{cardId}` | **ADMIN** | Card by id |
| POST | `/api/v1/cards/{userId}` | **ADMIN** | Create a card for a user (max 5 per user) |
| GET | `/api/v1/cards/user/{userId}` | **ADMIN** or **owner** | A user's cards |
| PUT | `/api/v1/cards/{cardId}` | **ADMIN** | Update a card |
| PATCH | `/api/v1/cards/{cardId}/activation` | **ADMIN** | Activate |
| PATCH | `/api/v1/cards/{cardId}/deactivation` | **ADMIN** | Deactivate |
| DELETE | `/api/v1/cards/{cardId}` | **ADMIN** | Delete |

### 6.4 Items — `GET|POST|PUT|DELETE /api/v1/items/**`

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/api/v1/items` | **USER / ADMIN** | Product catalog |
| GET | `/api/v1/items/{id}` | **USER / ADMIN** | Item by id |
| POST | `/api/v1/items` | **ADMIN** | Create an item. Body: `name, price` |
| PUT | `/api/v1/items/{id}` | **ADMIN** | Update an item |
| DELETE | `/api/v1/items/{id}` | **ADMIN** | Delete (soft-delete) |

### 6.5 Orders — `GET|POST|PUT|DELETE /api/v1/orders/**`

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/api/v1/orders` | **ADMIN** | List (pagination, `createdFrom`/`createdTo`/`statuses` filters) |
| GET | `/api/v1/orders/{id}` | **ADMIN** or **owner** | Order by id |
| POST | `/api/v1/orders` | **ADMIN** | Create an order. Body: `userId, orderStatus, orderItems[{itemId, quantity}]`. Publishes `order-events` |
| GET | `/api/v1/orders/user/{userId}` | **ADMIN** or **owner** | A user's orders |
| PUT | `/api/v1/orders/{id}` | **ADMIN** | Update an order |
| DELETE | `/api/v1/orders/{id}` | **ADMIN** | Delete (soft-delete) |

**Order statuses:** `NEW → PAID | CANCELLED` (via Kafka); `IN_PROGRESS` and `COMPLETED` also exist.

### 6.6 Order Items — `GET|POST|PUT|DELETE /api/v1/order-items/**`

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/api/v1/order-items` | **ADMIN** | All order items |
| GET | `/api/v1/order-items/{id}` | **ADMIN** | Order item by id |
| POST | `/api/v1/order-items` | **ADMIN** | Create. Body: `orderId, itemId, quantity` |
| PUT | `/api/v1/order-items/{id}` | **ADMIN** | Update |
| DELETE | `/api/v1/order-items/{id}` | **ADMIN** | Delete |

### 6.7 Payments — `GET|POST /api/v1/payments/**`

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/api/v1/payments` | **USER / ADMIN** | Process a payment for an order (202). Body: `orderId, totalAmount`. Response: `paymentId, userId, orderId, status, timestamp, totalAmount` |
| GET | `/api/v1/payments` | **USER / ADMIN** | List. Non-admin automatically sees only their own (`userId` from JWT). Filters: `userId, orderId, status` |
| GET | `/api/v1/payments/{paymentId}` | **USER / ADMIN** | Payment by id (non-admin: own only) |
| GET | `/api/v1/payments/users/{userId}/summary` | **USER / ADMIN** | Total successful amount for a user (optional `from`/`to`) |
| GET | `/api/v1/payments/summary` | **ADMIN** | Total successful amount for all (optional `from`/`to`) |

**Payment statuses:** `PENDING`, `SUCCESS`, `FAILED`.

---

## 7. How the Payment Status Is Decided

`paymentservice` calls **random.org** (`GET https://random.org/integers/?num=1&min=1&max=100`) and derives the status from the number:

- even number → `SUCCESS`;
- odd number → `FAILED`.

The call is wrapped in a **Resilience4j Circuit Breaker** (`randomOrgApi`): when random.org is unreachable, a local `ThreadLocalRandom` generator is used as a fallback. Failure threshold — 50% in a window of 10 calls, open state — 15 s, half-open — 3 calls.

---

## 8. Frontend Features

### Guest
- Landing page (hero section, stack description, feature cards).
- Registration and login (after login — redirect to the cabinet or the admin panel based on the role).

### User (`USER`)
- **Showcase `/catalog`** — product catalog with name search (requires login).
- **Dashboard `/app`** — stats: number of orders, saved cards, total of successful payments + the latest 5 orders.
- **Profile `/app/profile`** — view and edit own data (name, surname, birth date, email).
- **Cards `/app/cards`** — view own payment cards (max 5, rendered as visual bank cards; created by an admin).
- **Orders `/app/orders`** — own orders with statuses and line items; a **"Pay"** button for `NEW`/`IN_PROGRESS` orders opens a payment modal (`POST /api/v1/payments`).
- **Payments `/app/payments`** — own payment history (pagination) + total successfully paid.

### Admin (`ADMIN`)
- **Dashboard `/admin`** — global stats (users, items, orders, total accepted payments) + recent orders and payments.
- **Users `/admin/users`** — list/search, create, edit, promote to admin, activate/deactivate, delete.
- **Items `/admin/items`** — catalog CRUD (create, edit, delete).
- **Orders `/admin/orders`** — pagination + status filter, view, create/edit (pick a user, a status, line items with quantities and a live-computed total), delete.
- **Cards `/admin/cards`** — all cards, create for any user (16-digit number validation, expiry date in the future), activate/deactivate, delete.
- **Payments `/admin/payments`** — all payments (status and order-id filters) + the all-time accepted total.

---

## 9. Deployment & Local Run

### Deploy to minikube

```bash
cd /Users/user/IdeaProjects/kubernetes
./deploy.sh
```

The script automatically:

1. Checks the minikube status (it must be running: `minikube start`).
2. Builds Docker images for all 5 services.
3. Loads the images into minikube.
4. Applies the manifests (kustomize).
5. Waits for all deployments and statefulsets to be ready.
6. **Starts port-forwards** (in the background):

| Host port | Service | Purpose |
|---|---|---|
| 8080 → 8080 | `svc/apigateway` | API (requests through the gateway) |
| 5431 → 5432 | `svc/authservice-postgres` | authservice DB |
| 5433 → 5432 | `svc/orderservice-postgres` | orderservice DB |
| 5434 → 5432 | `svc/userservice-postgres` | userservice DB |
| 27018 → 27017 | `svc/paymentservice-mongodb` | paymentservice DB |

7. **Starts the frontend** (`npm run dev`, port 5173, log in `kubernetes/logs/frontend.log`).

Background-process logs are in `kubernetes/logs/`. To stop: `pkill -f 'kubectl port-forward svc/'; pkill -f 'vite'`.

### Entry points after startup
- Frontend: **http://localhost:5173**
- API Gateway: **http://localhost:8080** (e.g., `POST /api/v1/auth/login`)
- Databases for direct inspection: PostgreSQL `localhost:5431` / `5433` / `5434`, MongoDB `localhost:27018`

### Notes
- The `/catalog` showcase formally requires authentication (JWT) — items are visible only to signed-in users.
- Cards are created for a user by an admin; a client cannot create a card on their own.
- Order creation (and therefore the payment events) is admin-only; a client can only "pay" an order with the button.
- `POST /api/v1/auth/validate` is open inside authservice, but through the gateway it is reachable only with a token (`anyExchange().authenticated()`).

---

## 10. Load Testing

Tool — **k6** (`brew install k6`). Scripts live in `kubernetes/loadtest/`:

| File | Purpose |
|---|---|
| `smoke.js` | Smoke test covering all endpoint groups (auth, users, items, orders, payments) + write flow (order → Kafka → payment). ~2 VUs |
| `load.js` | Ramp test 10→200 VUs with a batch of 9 GET requests + a write stream |
| `limit.js` | Limit measurement; parametrized via `VUS`/`DURATION`/`BASE` |
| `limit-matrix.js` | Matrix of VU levels (20/40/80/120) in a single run |

### Methodology notes
- Almost every endpoint requires a JWT; in `setup()` k6 registers a new user and logs in as the admin (`Sid`).
- For fair measurements k6 runs **inside the cluster** (a `grafana/k6` pod targeting `http://apigateway:8080`) — a local `kubectl port-forward` is itself a bottleneck and breaks under high concurrency (`Timeout occurred`).
- Tokens are generated once in `setup()` and reused by all VUs.

### Results (read-only, batch of 9 endpoints, 2 gateway replicas)

| VUs | RPS | avg | med | p(95) | max | errors |
|---|---|---|---|---|---|---|
| 20 | 144 | 421 ms | 351 ms | 1.0 s | 2.1 s | 0% |
| 40 | 193 | 646 ms | 546 ms | 1.5 s | 3.3 s | 0% |
| 80 | 215 | 1.06 s | 653 ms | 3.0 s | 7.9 s | 0% |
| 120 | 227 | 1.47 s | 768 ms | 4.2 s | 11.4 s | 0% |
| 160 | 241 | 1.70 s | 812 ms | 5.0 s | 13.7 s | 0% |

### Conclusions
- **Throughput ceiling ≈ 230–240 req/s** — from ~80 VUs onward it stops growing while latency grows linearly (CPU saturation).
- **No errors even at 160 VUs** — graceful degradation (requests queue up; the app does not crash).
- **Comfort zone:** ≤40 VUs (p95 < 1.5 s); already at 80 VUs p95 ≈ 3 s.
- **Bottleneck — host CPU:** all services and databases share one minikube (Docker driver) on the laptop. Hottest under load: orderservice (joins + Kafka + WebClient), gateway, userservice (Postgres + Redis), paymentservice (Mongo + random.org). Databases are lightly loaded.
- Write flow (order → Kafka → payment): 5/5 in the smoke test; in the heavy ramp test 94% of orders + 100% of payments (3 order failures at peak).
- `kubectl top` shows ~120–180m CPU on gateway/orderservice/userservice under load; no restarts or errors.

### Scaling recommendations
1. Horizontal scaling — more `orderservice`/`gateway` replicas, enable HPA.
2. Add CPU requests/limits to the manifests (currently the pods run without limits).
3. Cache hot reads: the `/items` catalog and the `/payments/summary` aggregation (userservice already has a Redis cache).
4. For production-accurate numbers — run on a multi-node cluster.
