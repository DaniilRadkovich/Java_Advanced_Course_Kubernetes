import http from 'k6/http'
import { check } from 'k6'

const BASE = 'http://localhost:8080'

export const options = {
  scenarios: {
    load: {
      executor: 'ramping-vus',
      exec: 'readFlow',
      startVUs: 1,
      stages: [
        { duration: '15s', target: 10 },
        { duration: '25s', target: 30 },
        { duration: '25s', target: 60 },
        { duration: '25s', target: 120 },
        { duration: '25s', target: 200 },
        { duration: '15s', target: 0 },
      ],
      gracefulRampDown: '15s',
    },
    write: {
      executor: 'constant-vus',
      vus: 2,
      duration: '2m10s',
      exec: 'writeFlow',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.1'],
  },
}

export function setup() {
  const suffix = Date.now()
  const login = `k6load_${suffix}`
  const password = 'Password123!'

  const reg = http.post(
    `${BASE}/api/v1/auth/register`,
    JSON.stringify({
      login,
      name: 'K6',
      surname: 'Load',
      birthDate: '1995-05-05',
      email: `${login}@example.com`,
      password,
    }),
    { headers: { 'Content-Type': 'application/json' } },
  )
  const regBody = reg.json()

  const adm = http.post(
    `${BASE}/api/v1/auth/login`,
    JSON.stringify({ login: 'Sid', password: 'aaaabbbbccccdddd' }),
    { headers: { 'Content-Type': 'application/json' } },
  )
  const admBody = adm.json()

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

  const responses = http.batch([
    ['GET', `${BASE}/api/v1/items`, null, uh],
    ['GET', `${BASE}/api/v1/users/${data.userId}`, null, uh],
    ['GET', `${BASE}/api/v1/orders/user/${data.userId}`, null, uh],
    ['GET', `${BASE}/api/v1/payments?userId=${data.userId}&page=0&size=10`, null, uh],
    ['GET', `${BASE}/api/v1/payments/users/${data.userId}/summary`, null, uh],
    ['GET', `${BASE}/api/v1/users?page=0&size=10`, null, ah],
    ['GET', `${BASE}/api/v1/orders?page=0&size=10`, null, ah],
    ['GET', `${BASE}/api/v1/payments?page=0&size=10`, null, ah],
    ['GET', `${BASE}/api/v1/payments/summary`, null, ah],
  ])

  responses.forEach((res) => {
    check(res, { 'read 2xx': (r) => r.status >= 200 && r.status < 300 })
  })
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
