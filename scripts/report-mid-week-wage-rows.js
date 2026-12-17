/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, like the other files in scripts/ */
/**
 * Lists wage rows that start mid-week, for review. READ ONLY: it runs one SELECT inside a READ ONLY
 * transaction and changes nothing.
 *
 *   node scripts/report-mid-week-wage-rows.js
 *
 * Payroll weeks run Thursday to Wednesday and payroll pays one wage for the whole week, so a wage change now
 * applies from the Thursday that starts its pay week. Rows written before that change can start on any day.
 * Each row is printed with the Thursday of its pay week and whether it is the employee's first wage row
 * (a first wage starts on the joining date and stays that way). Rows of approved weeks stay as they are:
 * fix anything this lists by hand, or with a payroll correction, never by editing an approved run.
 *
 * Uses DIRECT_DATABASE_URL (or DATABASE_URL) from the environment / .env, so check which database that
 * points at before running it. It prints the host and database name, never the login.
 */
require('dotenv').config()
const { Client, types } = require('pg')

// Timestamps without a time zone hold UTC here; read them as UTC whatever the machine's time zone.
types.setTypeParser(1114, (value) => new Date(`${value.replace(' ', 'T')}Z`))

const connectionString = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || ''

function describeTarget(url) {
  try {
    const parsed = new URL(url)
    return `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`
  } catch {
    return '(unparseable connection string)'
  }
}

const isoDay = (date) => (date ? new Date(date).toISOString().slice(0, 10) : '')

// Postgres EXTRACT(DOW): Sunday = 0, Thursday = 4. The column is a timestamp without time zone holding UTC, so its
// day is the UTC day.
const QUERY = `
  SELECT
    e."employeeId"    AS "employeeId",
    e."employeeName"  AS "employeeName",
    w."effectiveFrom" AS "effectiveFrom",
    w."effectiveTo"   AS "effectiveTo",
    w."weeklySalary"  AS "dailyWage",
    w."changeSource"  AS "changeSource",
    (date_trunc('day', w."effectiveFrom")
      - (((EXTRACT(DOW FROM w."effectiveFrom")::int - 4 + 7) % 7) * INTERVAL '1 day')) AS "weekStart",
    NOT EXISTS (
      SELECT 1 FROM "EmployeeWageHistory" o
      WHERE o."employeeId" = w."employeeId" AND o."effectiveFrom" < w."effectiveFrom"
    ) AS "isFirstRow"
  FROM "EmployeeWageHistory" w
  JOIN "Employee" e ON e."id" = w."employeeId"
  WHERE EXTRACT(DOW FROM w."effectiveFrom") <> 4
     OR w."effectiveFrom" <> date_trunc('day', w."effectiveFrom")
  ORDER BY e."employeeId", w."effectiveFrom"
`

async function run() {
  if (!connectionString) {
    console.error('Set DIRECT_DATABASE_URL or DATABASE_URL first.')
    process.exit(1)
  }
  console.log(`Target: ${describeTarget(connectionString)}`)

  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 10000,
    // Same TLS setting as the other scripts and src/lib/prisma.ts (see backfill-active-week-start.js).
    ssl: connectionString.includes('supabase') ? { rejectUnauthorized: false } : undefined,
  })
  await client.connect()

  try {
    await client.query('BEGIN READ ONLY')
    const { rows } = await client.query(QUERY)
    await client.query('ROLLBACK')

    const changes = rows.filter((r) => !r.isFirstRow)
    const firsts = rows.filter((r) => r.isFirstRow)

    console.log(`\nWage changes that start mid-week: ${changes.length}`)
    for (const r of changes) {
      console.log(
        `  ${r.employeeId}  ${r.employeeName}  from ${isoDay(r.effectiveFrom)} (pay week ${isoDay(r.weekStart)})` +
          `  to ${isoDay(r.effectiveTo) || 'open'}  ₹${r.dailyWage}  ${r.changeSource}`,
      )
    }
    console.log(`\nFirst wage rows that start mid-week (joining dates, left as they are): ${firsts.length}`)
    for (const r of firsts) {
      console.log(`  ${r.employeeId}  ${r.employeeName}  from ${isoDay(r.effectiveFrom)}  ${r.changeSource}`)
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
