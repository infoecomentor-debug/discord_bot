const express = require('express');
const router = express.Router();
const { createTask, updateTaskStatus, getSql } = require('../utils/db');


// Email Ops → Discord értesítő + feladat létrehozás
router.post('/emailops', async (req, res) => {
  try {
    // Webhook secret ellenőrzés
    const secret = req.headers['x-webhook-secret'];
    if (secret !== process.env.EMAILOPS_WEBHOOK_SECRET) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { event, ticket } = req.body;
    const client = req.app.get('discordClient');
    const channel = await client.channels.fetch(process.env.DISCORD_CHANNEL_ID);

    // Új ticket érkezett
    if (event === 'ticket.created') {
      const task = await createTask({
        content: `[Email Ops] ${ticket.subject || 'Új ticket'}`,
        category: 'Ügyfél',
        priority: ticket.priority === 'high' ? 'magas' : 'kozepes',
        status: 'nyitott',
        source: 'emailops',
        source_ref: ticket.id?.toString()
      });

      await channel.send(
        `📧 **Új Email Ops ticket** \`#${task.id}\`\n` +
        `**${ticket.subject || 'Névtelen ticket'}**\n` +
        (ticket.from ? `👤 Feladó: ${ticket.from}\n` : '') +
        (ticket.company ? `🏢 Cég: ${ticket.company}\n` : '') +
        `🔴 Prioritás: ${task.priority}`
      );
    }

    // Ticket lezárult
    if (event === 'ticket.closed') {
      const sql = getSql();
      const tasks = await sql`
        SELECT id FROM tasks
        WHERE source = 'emailops' AND source_ref = ${ticket.id?.toString()}
        LIMIT 1
      `;

      if (tasks.length > 0) {
        await updateTaskStatus(tasks[0].id, 'kész');
        await channel.send(
          `✅ **Email Ops ticket lezárva** \`#${tasks[0].id}\`\n` +
          `${ticket.subject || ''}`
        );
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Webhook hiba:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
