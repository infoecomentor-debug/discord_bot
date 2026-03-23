const { getDueReminders, markReminderSent } = require('../utils/db');

const PRIORITY_EMOJI_LOCAL = { magas: '🔴', kozepes: '🟡', alacsony: '🟢' };

async function checkReminders(client) {
  try {
    const due = await getDueReminders();
    if (!due.length) return;

    const channel = await client.channels.fetch(process.env.DISCORD_CHANNEL_ID);
    if (!channel) return;

    for (const r of due) {
      const prio = PRIORITY_EMOJI_LOCAL[r.priority] || '🟡';
      await channel.send(
        `⏰ **Emlékeztető** \`#${r.task_id}\`\n` +
        `${prio} ${r.content.substring(0, 100)}`
      );
      await markReminderSent(r.id);
    }
  } catch (err) {
    console.error('Reminder hiba:', err);
  }
}

module.exports = { checkReminders };
