const { getAllTasksForSummary } = require('../utils/db');
const { generateDailySummary } = require('../utils/claude');

async function runDailySummary(client) {
  const channelId = process.env.DISCORD_CHANNEL_ID;
  const channel = await client.channels.fetch(channelId);

  if (!channel) {
    console.error('❌ Discord csatorna nem található');
    return;
  }

  const tasks = await getAllTasksForSummary();

  if (tasks.length === 0) {
    await channel.send('🌙 **Napi összegző**\nMa nem volt rögzített feladat.');
    return;
  }

  // Statisztikák
  const open = tasks.filter(t => t.status === 'nyitott').length;
  const waiting = tasks.filter(t => t.status === 'várakozik').length;
  const done = tasks.filter(t => t.status === 'kész').length;
  const highPrio = tasks.filter(t => t.priority === 'magas' && t.status !== 'kész').length;

  // Claude összegzés
  const summary = await generateDailySummary(tasks);

  const today = new Date().toLocaleDateString('hu-HU', {
    month: 'long', day: 'numeric', weekday: 'long'
  });

  // Fejléc
  const header =
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🌙 **NAPI ÖSSZEGZŐ – ${today}**\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📊 **${tasks.length} feladat** | ` +
    `⬜ ${open} nyitott | ` +
    `⏳ ${waiting} várakozik | ` +
    `✅ ${done} kész` +
    (highPrio > 0 ? ` | 🔴 **${highPrio} sürgős!**` : '') +
    '\n━━━━━━━━━━━━━━━━━━━━━━';

  await channel.send(header);

  // Ha hosszú az összegző, több részbe küldjük (Discord 2000 char limit)
  const chunks = splitMessage(summary, 1900);
  for (const chunk of chunks) {
    await channel.send(chunk);
  }

  // Lábléc gyors parancsokkal
  await channel.send(
    '━━━━━━━━━━━━━━━━━━━━━━\n' +
    '`!lista` · `!kész [id]` · `!var [id] [kire]`'
  );
}

function splitMessage(text, maxLength) {
  const chunks = [];
  let current = '';
  const lines = text.split('\n');

  for (const line of lines) {
    if ((current + '\n' + line).length > maxLength) {
      if (current) chunks.push(current);
      current = line;
    } else {
      current = current ? current + '\n' + line : line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

module.exports = { runDailySummary };
