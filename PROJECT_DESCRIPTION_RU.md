# InnoJavaAdvanced — Описание проекта

**InnoJavaAdvanced** — проект на микросервисной архитектуре. Бэкенд построен на Java / Spring, все сервисы оркестрируются
в **Kubernetes (minikube)**, между сервисами работает обмен событиями через **Kafka**.
Фронтенд — SPA на **React 19** (Vite + TypeScript) с личным кабинетом пользователя и панелью администратора.

---

## 1. Общая архитектура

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
                        │       + JWT-фильтр        │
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

**Поток заказа (через Kafka):**

1. Администратор создаёт заказ → `orderservice` публикует событие `CREATE_ORDER` в топик **`order-events`**.
2. `paymentservice` потребляет событие, «проводит платёж» (статус определяется случайно — см. раздел 7),
3. сохраняет платёж в MongoDB и публикует событие в топик **`payment-events`**.
4. `orderservice` потребляет событие и меняет статус заказа: `SUCCESS → PAID`, `FAILED → CANCELLED`.

---

## 2. Стек технологий

### Бэкенд (Java 21 / Spring Boot 3)
| Сервис | Порт | Ключевые зависимости | БД |
|---|---|---|---|
| apigateway | 8080 | Spring Cloud Gateway (WebFlux), jjwt | — |
| authservice | 8081 | Spring Web, Security, jjwt, BCrypt, Liquibase | PostgreSQL `auth_users` |
| userservice | 8082 | Spring Web, Security, Redis Cache, Liquibase | PostgreSQL + Redis (TTL 20 мин) |
| orderservice | 8083 | Spring Web, Security, Spring Data JPA, Spring Kafka, Resilience4j, Liquibase | PostgreSQL |
| paymentservice | 8084 | Spring Web, Security (OAuth2 Resource Server), Spring Data MongoDB, Spring Kafka, Resilience4j, Mongock | MongoDB |

- **Kafka** (KRaft, `apache/kafka`) — топики `order-events`, `payment-events`.
- **Общий секрет JWT** (HMAC-SHA256) — токены валидируются всеми сервисами.
- Миграции БД: **Liquibase** (PostgreSQL-сервисы), **Mongock** (paymentservice).

### Фронтенд
- **React 19**, **React Router 7**, **TypeScript 6**, **Vite 8**.
- **Oxlint** — линтер; сборка `npm run build` = `tsc -b && vite build`.
- **lucide-react** — иконки, **@fontsource/inter** — шрифт Inter (self-hosted).
- Собственный UI-kit (без сторонних CSS-фреймворков): `Button`, `Input`, `Card`, `Modal`, `ConfirmDialog`, `DataTable`, `Pagination`, `Badge`/`StatusBadge`, `StatCard`, `Avatar`, `Spinner`/`EmptyState`.
- Темизация через CSS-переменные: **тёмная тема по умолчанию**, светлая переключается атрибутом `data-theme`.
- Прокси dev-сервера: `/api → http://localhost:8080` (API Gateway), dev-порт 5173.

---

## 3. Структура проектов

```
/Users/user/IdeaProjects/
├── apigateway/        # Spring Cloud Gateway (реактивный)
├── authservice/       # регистрация/логин/JWT
├── userservice/       # пользователи + платёжные карты (+ Redis)
├── orderservice/      # заказы, товары, позиции заказа (+ Kafka producer/consumer)
├── paymentservice/    # платежи в MongoDB (+ Kafka consumer/producer)
└── kubernetes/
    ├── deploy.sh      # сборка → загрузка образов → apply → port-forward → фронтенд
    ├── apps/          # манифесты сервисов
    └── dbs/           # манифесты БД (postgres, mongodb, kafka, redis)

/Users/user/IdeaProjects/
└── frontend/          # React SPA (Vite + TS)
```

---

## 4. Аутентификация и авторизация

- Регистрация/логин — только через **authservice**. Пароли хранятся в BCrypt.
- **Access-токен** — 1 час; **Refresh-токен** — 24 часа. Токены передаются **в теле JSON-ответа** (без cookies).
- JWT claims access-токена: `sub` (login), `id` (userId), `role`, `type: access`.
- **Gateway** проверяет `Authorization: Bearer <access>` и прокидывает вниз заголовки `X-User-Id` / `X-User-Role`.
- Роли: **`USER`**, **`ADMIN`** (администратор может повышать пользователя через `POST /api/v1/auth/promote/{id}`).
- Фронтенд хранит токены в `localStorage`, автоматически обновляет access-токен за 60 секунд до истечения и при получении 401 (`POST /api/v1/auth/refresh`).

**permitAll (без токена):** `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `/actuator/**`. Остальные эндпоинты требуют access-токен.

---

## 5. Событийная модель (Kafka)

| Топик | Производитель | Потребитель | Назначение |
|---|---|---|---|
| `order-events` | orderservice | paymentservice (группа `payment-group`) | «Заказ создан» → создать платёж |
| `payment-events` | paymentservice | orderservice (группа `order-group`) | «Платёж проведён» → сменить статус заказа |

Публикация `order-events` выполняется **после коммита транзакции** (`@TransactionalEventListener(AFTER_COMMIT)`). Статусы платежа и заказа меняются только через события.

---

## 6. Эндпоинты API

Все пути — через **API Gateway** на `http://localhost:8080`. Формат токена: заголовок `Authorization: Bearer <accessToken>` (кроме отмеченных `permitAll`).

### 6.1 Аутентификация — `POST /api/v1/auth/*`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| POST | `/api/v1/auth/register` | **открытый** | Регистрация. Тело: `login, name, surname, birthDate, email, password`. Ответ: `userId, login, role, accessToken` |
| POST | `/api/v1/auth/login` | **открытый** | Вход. Тело: `login, password`. Ответ: `accessToken, refreshToken` |
| POST | `/api/v1/auth/refresh` | **открытый** | Обновление токенов. Тело: `refreshToken`. Ответ: новый `accessToken + refreshToken` |
| POST | `/api/v1/auth/promote/{id}` | **ADMIN** | Назначить пользователя администратором |

### 6.2 Пользователи — `GET|POST|PUT|PATCH|DELETE /api/v1/users/**`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| GET | `/api/v1/users` | **ADMIN** | Список (пагинация, фильтр `name`, `surname`) |
| GET | `/api/v1/users/{id}` | **ADMIN** или **владелец** | Данные пользователя |
| POST | `/api/v1/users` | **ADMIN** | Создать профиль |
| PUT | `/api/v1/users/{id}` | **ADMIN** или **владелец** | Обновить профиль |
| PATCH | `/api/v1/users/{id}/activation` | **ADMIN** | Активировать |
| PATCH | `/api/v1/users/{id}/deactivation` | **ADMIN** | Деактивировать |
| DELETE | `/api/v1/users/{id}` | **ADMIN** | Удалить |
| POST | `/api/v1/users/internal` | **внутренний** (header `X-Internal-Key`) | Создание пользователя authservice при регистрации |
| DELETE | `/api/v1/users/internal/{id}` | **внутренний** (header `X-Internal-Key`) | Компенсация при откате регистрации |

### 6.3 Платёжные карты — `GET|POST|PUT|PATCH|DELETE /api/v1/cards/**`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| GET | `/api/v1/cards` | **ADMIN** | Все карты (пагинация, фильтр `holder`) |
| GET | `/api/v1/cards/{cardId}` | **ADMIN** | Карта по id |
| POST | `/api/v1/cards/{userId}` | **ADMIN** | Создать карту для пользователя (не более 5) |
| GET | `/api/v1/cards/user/{userId}` | **ADMIN** или **владелец** | Карты пользователя |
| PUT | `/api/v1/cards/{cardId}` | **ADMIN** | Обновить карту |
| PATCH | `/api/v1/cards/{cardId}/activation` | **ADMIN** | Активировать |
| PATCH | `/api/v1/cards/{cardId}/deactivation` | **ADMIN** | Деактивировать |
| DELETE | `/api/v1/cards/{cardId}` | **ADMIN** | Удалить |

### 6.4 Товары — `GET|POST|PUT|DELETE /api/v1/items/**`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| GET | `/api/v1/items` | **USER / ADMIN** | Каталог товаров |
| GET | `/api/v1/items/{id}` | **USER / ADMIN** | Товар по id |
| POST | `/api/v1/items` | **ADMIN** | Создать товар. Тело: `name, price` |
| PUT | `/api/v1/items/{id}` | **ADMIN** | Обновить товар |
| DELETE | `/api/v1/items/{id}` | **ADMIN** | Удалить (soft-delete) |

### 6.5 Заказы — `GET|POST|PUT|DELETE /api/v1/orders/**`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| GET | `/api/v1/orders` | **ADMIN** | Список (пагинация, фильтр `createdFrom`/`createdTo`/`statuses`) |
| GET | `/api/v1/orders/{id}` | **ADMIN** или **владелец** | Заказ по id |
| POST | `/api/v1/orders` | **ADMIN** | Создать заказ. Тело: `userId, orderStatus, orderItems[{itemId, quantity}]`. Публикует `order-events` |
| GET | `/api/v1/orders/user/{userId}` | **ADMIN** или **владелец** | Заказы пользователя |
| PUT | `/api/v1/orders/{id}` | **ADMIN** | Обновить заказ |
| DELETE | `/api/v1/orders/{id}` | **ADMIN** | Удалить (soft-delete) |

**Статусы заказа:** `NEW → PAID | CANCELLED` (через Kafka), также существуют `IN_PROGRESS`, `COMPLETED`.

### 6.6 Позиции заказа — `GET|POST|PUT|DELETE /api/v1/order-items/**`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| GET | `/api/v1/order-items` | **ADMIN** | Все позиции |
| GET | `/api/v1/order-items/{id}` | **ADMIN** | Позиция по id |
| POST | `/api/v1/order-items` | **ADMIN** | Создать. Тело: `orderId, itemId, quantity` |
| PUT | `/api/v1/order-items/{id}` | **ADMIN** | Обновить |
| DELETE | `/api/v1/order-items/{id}` | **ADMIN** | Удалить |

### 6.7 Платежи — `GET|POST /api/v1/payments/**`

| Метод | Путь | Доступ | Описание |
|---|---|---|---|
| POST | `/api/v1/payments` | **USER / ADMIN** | Провести платёж по заказу (202). Тело: `orderId, totalAmount`. Ответ: `paymentId, userId, orderId, status, timestamp, totalAmount` |
| GET | `/api/v1/payments` | **USER / ADMIN** | Список. Не-админ автоматически видит только свои (`userId` из JWT). Фильтры: `userId, orderId, status` |
| GET | `/api/v1/payments/{paymentId}` | **USER / ADMIN** | Платёж по id (не-админ — только свой) |
| GET | `/api/v1/payments/users/{userId}/summary` | **USER / ADMIN** | Сумма успешных платежей пользователя (опц. `from`/`to`) |
| GET | `/api/v1/payments/summary` | **ADMIN** | Общая сумма успешных платежей (опц. `from`/`to`) |

**Статусы платежа:** `PENDING`, `SUCCESS`, `FAILED`.

---

## 7. Как определяется статус платежа

`paymentservice` обращается к **random.org** (`GET https://random.org/integers/?num=1&min=1&max=100`) и по числу определяет статус:

- чётное число → `SUCCESS`;
- нечётное → `FAILED`.

Вызов обёрнут в **Resilience4j Circuit Breaker** (`randomOrgApi`): при недоступности random.org используется локальный генератор `ThreadLocalRandom` (fallback). Порог отказа — 50% в окне из 10 вызовов, время в открытом состоянии — 15 c, полуоткрытое состояние — 3 вызова.

---

## 8. Возможности фронтенда

### Гость
- Лендинг (герой-секция, описание стека, фичи).
- Регистрация и вход (после входа — редирект в кабинет или админ-панель по роли).

### Пользователь (`USER`)
- **Витрина `/catalog`** — каталог товаров, поиск по названию (доступ только после логина).
- **Дашборд `/app`** — статистика: количество заказов, сохранённых карт, сумма успешных платежей + последние 5 заказов.
- **Профиль `/app/profile`** — просмотр и редактирование своих данных (имя, фамилия, дата рождения, email).
- **Карты `/app/cards`** — просмотр своих платёжных карт (до 5 шт., визуальные банковские карты; создаются администратором).
- **Заказы `/app/orders`** — свои заказы со статусами и позициями; кнопка **«Оплатить»** для `NEW`/`IN_PROGRESS` — модальное окно оплаты (`POST /api/v1/payments`).
- **Платежи `/app/payments`** — история своих платежей (пагинация) + сумма успешно оплаченного.

### Администратор (`ADMIN`)
- **Дашборд `/admin`** — глобальная статистика (пользователи, товары, заказы, сумма принятых платежей) + последние заказы и платежи.
- **Пользователи `/admin/users`** — список/поиск, создание, редактирование, повышение до админа, активация/деактивация, удаление.
- **Товары `/admin/items`** — CRUD каталога (создание, редактирование, удаление).
- **Заказы `/admin/orders`** — пагинация + фильтр по статусу, просмотр, создание/редактирование (выбор пользователя, статуса, позиций и количества с автоподсчётом суммы), удаление.
- **Карты `/admin/cards`** — все карты, создание для любого пользователя (валидация 16 цифр, срок действия в будущем), активация/деактивация, удаление.
- **Платежи `/admin/payments`** — все платежи (фильтры по статусу и orderId) + общая сумма успешных платежей.

---

## 9. Развёртывание и локальный запуск

### Деплой в minikube

```bash
cd /Users/user/IdeaProjects/kubernetes
./deploy.sh
```

Скрипт автоматически:

1. Проверяет статус minikube (должен быть запущен: `minikube start`).
2. Собирает Docker-образы всех 5 сервисов.
3. Загружает образы в minikube.
4. Применяет манифесты (kustomize).
5. Ждёт готовности всех деплойментов и statefulset'ов.
6. **Запускает port-forward'ы** (в фоне):

| Наружный порт | Сервис | Назначение |
|---|---|---|
| 8080 → 8080 | `svc/apigateway` | API (запросы через gateway) |
| 5431 → 5432 | `svc/authservice-postgres` | БД authservice |
| 5433 → 5432 | `svc/orderservice-postgres` | БД orderservice |
| 5434 → 5432 | `svc/userservice-postgres` | БД userservice |
| 27018 → 27017 | `svc/paymentservice-mongodb` | БД paymentservice |

7. **Запускает фронтенд** (`npm run dev`, порт 5173, лог в `kubernetes/logs/frontend.log`).

Логи фоновых процессов — в `kubernetes/logs/`. Остановить: `pkill -f 'kubectl port-forward svc/'; pkill -f 'vite'`.

### Точки входа после запуска
- Фронтенд: **http://localhost:5173**
- API Gateway: **http://localhost:8080** (например, `POST /api/v1/auth/login`)
- БД для проверки данных: PostgreSQL `localhost:5431` / `5433` / `5434`, MongoDB `localhost:27018`

### Примечания
- Витрина `/catalog` формально требует авторизации (JWT) — товары видны только вошедшим пользователям.
- Карты пользователю создаёт администратор; клиент не может создать карту самостоятельно.
- Создание заказов (и, как следствие, событий для платежей) — только у администратора; клиент лишь «оплачивает» заказ кнопкой.
- `POST /api/v1/auth/validate` открыт в authservice, но через gateway доступен только с токеном (`anyExchange().authenticated()`).

---

## 10. Нагрузочное тестирование

Инструмент — **k6** (`brew install k6`). Скрипты лежат в `kubernetes/loadtest/`:

| Файл | Назначение |
|---|---|
| `smoke.js` | Смоук-тест: покрывает все группы эндпоинтов (auth, users, items, orders, payments) + запись (заказ → Kafka → платёж). ~2 VU |
| `load.js` | Ramp-тест 10→200 VU с батчем из 9 GET-запросов + поток записи |
| `limit.js` | Замер предела: параметризуется `VUS`/`DURATION`/`BASE` |
| `limit-matrix.js` | Матрица уровней VU (20/40/80/120) в одном прогоне |

### Особенности методики
- Почти все эндпоинты требуют JWT; в `setup()` k6 регистрирует нового юзера и логинится админом (`Sid`).
- Для честных замеров k6 запускается **внутри кластера** (под `grafana/k6`, цель `http://apigateway:8080`) — локальный `kubectl port-forward` сам является узким местом и ломается при высоком конкарренте (`Timeout occurred`).
- Токены генерируются один раз в `setup()` и переиспользуются всеми VU.

### Результаты (чтение, батч из 9 эндпоинтов, 2 реплики gateway)

| VU | RPS | avg | med | p(95) | max | ошибки |
|---|---|---|---|---|---|---|
| 20 | 144 | 421 ms | 351 ms | 1.0 s | 2.1 s | 0% |
| 40 | 193 | 646 ms | 546 ms | 1.5 s | 3.3 s | 0% |
| 80 | 215 | 1.06 s | 653 ms | 3.0 s | 7.9 s | 0% |
| 120 | 227 | 1.47 s | 768 ms | 4.2 s | 11.4 s | 0% |
| 160 | 241 | 1.70 s | 812 ms | 5.0 s | 13.7 s | 0% |

### Выводы
- **Предел пропускной способности ≈ 230–240 req/s** — начиная с ~80 VU она перестаёт расти, задержки растут линейно (CPU-насыщенность).
- **Ошибок нет даже на 160 VU** — деградация «мягкая» (запросы встают в очередь, приложение не падает).
- **Комфортная зона:** ≤40 VU (p95 < 1.5 s); уже на 80 VU p95 ≈ 3 s.
- **Узкое место — CPU хоста:** все сервисы и БД в одном minikube (Docker-драйвер) делят ядра ноутбука. Самые горячие: orderservice (joins + Kafka + WebClient), gateway, userservice (Postgres + Redis), paymentservice (Mongo + random.org). Базы загружены слабо.
- Запись (заказ → Kafka → платёж): в смоуке 5/5; в тяжёлом ramp-тесте 94% заказов + 100% платежей (3 отказа заказа на пике).
- `kubectl top` показывает ~120–180m CPU на gateway/orderservice/userservice под нагрузкой; рестартов и ошибок нет.

### Рекомендации по масштабированию
1. Горизонтальное масштабирование — больше реплик `orderservice`/`gateway`, включить HPA.
2. Задать requests/limits CPU в манифестах (сейчас поды без ограничений).
3. Кэшировать горячие чтения: каталог `/items` и агрегацию `/payments/summary` (Redis-кэш уже есть в userservice).
4. Для честных цифр — прогон на мульти-нодовом кластере.
