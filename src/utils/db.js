const { neon } = require('@neondatabase/serverless');

let _sql = null;
function getSql() {
  if (!_sql) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL nincs beállítva a .env fájlban!');
    _sql = neon(process.env.DATABASE_URL);
  }
  return _sql;
}

async function initDB() {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      content TEXT NOT NULL,
      category VARCHAR(50) DEFAULT 'Egyéb',
      priority VARCHAR(10) DEFAULT 'kozepes',
      status VARCHAR(20) DEFAULT 'nyitott',
      waiting_for TEXT,
      source VARCHAR(20) DEFAULT 'discord',
      source_ref TEXT,
      attachment_summary TEXT,
      discord_message_id TEXT,
      deadline DATE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      completed_at TIMESTAMP WITH TIME ZONE,
      date DATE DEFAULT CURRENT_DATE
    )
  `;
  // deadline mező hozzáadása ha még nincs (régi DB esetén)
  await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS deadline DATE`;

  await sql`
    CREATE TABLE IF NOT EXISTS reminders (
      id SERIAL PRIMARY KEY,
      task_id INTEGER REFERENCES tasks(id),
      remind_at TIMESTAMP WITH TIME ZONE NOT NULL,
      sent BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `;
  console.log('✅ DB tábla OK');
}

async function createTask(data) {
  const sql = getSql();
  const result = await sql`
    INSERT INTO tasks (
      content, category, priority, status,
      waiting_for, source, source_ref,
      attachment_summary, discord_message_id
    ) VALUES (
      ${data.content}, ${data.category}, ${data.priority}, ${data.status || 'nyitott'},
      ${data.waiting_for || null}, ${data.source || 'discord'}, ${data.source_ref || null},
      ${data.attachment_summary || null}, ${data.discord_message_id || null}
    )
    RETURNING *
  `;
  return result[0];
}

async function updateTaskStatus(id, status) {
  const sql = getSql();
  const completedAt = status === 'kész' ? new Date() : null;
  const result = await sql`
    UPDATE tasks
    SET status = ${status},
        completed_at = ${completedAt},
        updated_at = NOW()
    WHERE id = ${id}
    RETURNING *
  `;
  return result[0];
}

async function getTodayTasks() {
  const sql = getSql();
  return await sql`
    SELECT * FROM tasks
    WHERE date = CURRENT_DATE
    ORDER BY
      CASE priority
        WHEN 'magas' THEN 1
        WHEN 'kozepes' THEN 2
        WHEN 'alacsony' THEN 3
      END,
      created_at ASC
  `;
}

async function getOpenTasks() {
  const sql = getSql();
  return await sql`
    SELECT * FROM tasks
    WHERE status != 'kész'
    ORDER BY
      CASE priority
        WHEN 'magas' THEN 1
        WHEN 'kozepes' THEN 2
        WHEN 'alacsony' THEN 3
      END,
      created_at DESC
    LIMIT 50
  `;
}

async function getAllTasksForSummary() {
  const sql = getSql();
  return await sql`
    SELECT * FROM tasks
    WHERE date = CURRENT_DATE
    ORDER BY
      CASE status
        WHEN 'nyitott' THEN 1
        WHEN 'várakozik' THEN 2
        WHEN 'kész' THEN 3
      END,
      CASE priority
        WHEN 'magas' THEN 1
        WHEN 'kozepes' THEN 2
        WHEN 'alacsony' THEN 3
      END
  `;
}

async function findTaskByKeyword(keyword) {
  const sql = getSql();
  const kw = `%${keyword}%`;
  return await sql`
    SELECT * FROM tasks
    WHERE status != 'k\u00e9sz'
      AND LOWER(content) LIKE LOWER(${kw})
    ORDER BY created_at DESC
    LIMIT 5
  `;
}

async function getStats() {
  const sql = getSql();
  const rows = await sql`
    SELECT
      category,
      COUNT(*) FILTER (WHERE status != 'k\u00e9sz') AS open_count,
      COUNT(*) FILTER (WHERE status = 'k\u00e9sz') AS done_count,
      COUNT(*) FILTER (WHERE priority = 'magas' AND status != 'k\u00e9sz') AS high_count
    FROM tasks
    GROUP BY category
    ORDER BY open_count DESC
  `;
  return rows;
}

module.exports = {
  getSql, initDB, createTask, updateTaskStatus,
  getTodayTasks, getOpenTasks, getAllTasksForSummary,
  findTaskByKeyword, getStats,
  searchTasks, getUrgentTasks, getWeeklyStats, setDeadline,
  createReminder, getDueReminders, markReminderSent
};

async function searchTasks(keyword) {
  const sql = getSql();
  const kw = `%${keyword}%`;
  return await sql`
    SELECT * FROM tasks
    WHERE LOWER(content) LIKE LOWER(${kw})
    ORDER BY
      CASE status WHEN 'nyitott' THEN 0 WHEN 'várakozik' THEN 1 ELSE 2 END,
      created_at DESC
    LIMIT 20
  `;
}

async function getUrgentTasks() {
  const sql = getSql();
  return await sql`
    SELECT * FROM tasks
    WHERE priority = 'magas' AND status != 'kész'
    ORDER BY
      CASE WHEN deadline IS NOT NULL THEN 0 ELSE 1 END,
      deadline ASC NULLS LAST,
      created_at DESC
    LIMIT 20
  `;
}

async function getWeeklyStats() {
  const sql = getSql();
  return await sql`
    SELECT
      date,
      COUNT(*) FILTER (WHERE status = 'kész') AS done,
      COUNT(*) FILTER (WHERE status != 'kész') AS open,
      COUNT(*) FILTER (WHERE priority = 'magas') AS high
    FROM tasks
    WHERE date >= CURRENT_DATE - INTERVAL '7 days'
    GROUP BY date
    ORDER BY date DESC
  `;
}

async function setDeadline(taskId, deadline) {
  const sql = getSql();
  const result = await sql`
    UPDATE tasks SET deadline = ${deadline}, updated_at = NOW()
    WHERE id = ${taskId} RETURNING *
  `;
  return result[0];
}

async function createReminder(taskId, remindAt) {
  const sql = getSql();
  const result = await sql`
    INSERT INTO reminders (task_id, remind_at)
    VALUES (${taskId}, ${remindAt})
    RETURNING *
  `;
  return result[0];
}

async function getDueReminders() {
  const sql = getSql();
  return await sql`
    SELECT r.*, t.content, t.priority, t.category
    FROM reminders r
    JOIN tasks t ON r.task_id = t.id
    WHERE r.remind_at <= NOW() AND r.sent = FALSE AND t.status != 'kész'
  `;
}

async function markReminderSent(reminderId) {
  const sql = getSql();
  await sql`UPDATE reminders SET sent = TRUE WHERE id = ${reminderId}`;
}
