import http from 'k6/http'
import { check } from 'k6'

const BASE = __ENV.BASE || 'http://apigateway:8080'
const DURATION = __ENV.DURATION || '30s'

const mkScenario = (name, vus, startTime) => ({
  executor: 'constant-vus',
  vus,
  duration: DURATION,
  startTime,
  exec: 'readFlow',
})

export const options = {
  scenarios: {
    s20: mkScenario('s20', 20, '0s'),
    s40: mkScenario('s40', 40, '40s'),
    s80: mkScenario('s80', 80, '80s'),
    s120: mkScenario('s120', 120, '120s'),
  },
  thresholds: {
    http_req_failed: ['rate<0.5'],
  },
}

export function setup() {
  const suffix = Date.now()
  const login = `k6lim_${suffix}`

  const reg = http.post(
    `${BASE}/api/v1/auth/register`,
    JSON.stringify({
      login,
      name: 'K6',
      surname: 'Limit',
      birthDate: '1995-05-05',
      email: `${login}@example.com`,
      password: 'Password123!',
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

  return {
    userToken: regBody.accessToken,
    userId: regBody.userId,
    adminToken: admBody.accessToken,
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
