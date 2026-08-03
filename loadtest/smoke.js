import http from 'k6/http'
import { check } from 'k6'

const BASE = 'http://localhost:8080'

export const options = {
  scenarios: {
    read: {
      executor: 'constant-vus',
      vus: 2,
      duration: '25s',
      exec: 'readFlow',
    },
    write: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 5,
      exec: 'writeFlow',
      startTime: '5s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<2000'],
  },
}

export function setup() {
  const suffix = Date.now()
  const login = `k6user_${suffix}`
  const password = 'Password123!'

  const reg = http.post(
    `${BASE}/api/v1/auth/register`,
    JSON.stringify({
      login,
      name: 'K6',
      surname: 'Test',
      birthDate: '1995-05-05',
      email: `${login}@example.com`,
      password,
    }),
    { headers: { 'Content-Type': 'application/json' } },
  )
  const regBody = reg.json()
  check(reg, { 'register 2xx': (r) => r.status >= 200 && r.status < 300 })

  const adm = http.post(
    `${BASE}/api/v1/auth/login`,
    JSON.stringify({ login: 'Sid', password: 'aaaabbbbccccdddd' }),
    { headers: { 'Content-Type': 'application/json' } },
  )
  const admBody = adm.json()
  check(adm, { 'admin login 2xx': (r) => r.status >= 200 && r.status < 300 })

  const items = http.get(`${BASE}/api/v1/items`, {
    headers: { Authorization: `Bearer ${admBody.accessToken}` },
  })
  const item = items.json()[0]

  return {
    userToken: regBody.accessToken,
    userId: regBody.userId,
    adminToken: admBody.accessToken,
    itemId: item ? item.id : 1,
    itemPrice: item ? item.price : 100,
  }
}

export function readFlow(data) {
  const uh = { headers: { Authorization: `Bearer ${data.userToken}` } }
  const ah = { headers: { Authorization: `Bearer ${data.adminToken}` } }

  const checks = {
    'items': http.get(`${BASE}/api/v1/items`, uh),
    'own user': http.get(`${BASE}/api/v1/users/${data.userId}`, uh),
    'own orders': http.get(`${BASE}/api/v1/orders/user/${data.userId}`, uh),
    'own payments': http.get(`${BASE}/api/v1/payments?userId=${data.userId}&page=0&size=10`, uh),
    'own summary': http.get(`${BASE}/api/v1/payments/users/${data.userId}/summary`, uh),
    'users (admin)': http.get(`${BASE}/api/v1/users?page=0&size=10`, ah),
    'orders (admin)': http.get(`${BASE}/api/v1/orders?page=0&size=10`, ah),
    'payments (admin)': http.get(`${BASE}/api/v1/payments?page=0&size=10`, ah),
    'payments summary (admin)': http.get(`${BASE}/api/v1/payments/summary`, ah),
  }

  for (const [name, res] of Object.entries(checks)) {
    check(res, {
      [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300,
    })
  }
}

export function writeFlow(data) {
  const ah = {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.adminToken}` },
  }

  const order = http.post(
    `${BASE}/api/v1/orders`,
    JSON.stringify({
      userId: data.userId,
      orderStatus: 'NEW',
      orderItems: [{ itemId: data.itemId, quantity: 1 }],
    }),
    ah,
  )
  const orderBody = order.json()
  const orderOk = check(order, { 'create order 2xx': (r) => r.status >= 200 && r.status < 300 })

  if (orderOk && orderBody && orderBody.id) {
    const pay = http.post(
      `${BASE}/api/v1/payments`,
      JSON.stringify({ orderId: orderBody.id, totalAmount: orderBody.totalPrice || data.itemPrice }),
      ah,
    )
    check(pay, { 'create payment 2xx': (r) => r.status >= 200 && r.status < 300 })
  }
}
