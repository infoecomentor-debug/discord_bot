require('dotenv').config();
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const cron = require('node-cron');
const express = require('express');
const { initDB } = require('./utils/db');
const { handleMessage } = require('./handlers/messageHandler');
const { runDailySummary } = require('./jobs/dailySummary');
const { checkReminders } = require('./jobs/reminderJob');
const webhookHandler = require('./handlers/webhookHandler');

// ─── Discord kliens ────────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [Partials.Channel, Partials.Message]
});

// ─── Express szerver (webhook fogadáshoz) ──────────────────────────────────
const app = express();
app.use(express.json());
app.set('discordClient', client);

app.use('/webhook', webhookHandler);

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    bot: client.isReady() ? 'online' : 'offline',
    time: new Date().toISOString()
  });
});

// Manuális összegző trigger (teszteléshez)
app.post('/trigger-summary', async (req, res) => {
  try {
    await runDailySummary(client);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Discord events ────────────────────────────────────────────────────────
client.once('clientReady', () => {
  console.log(`✅ Bot bejelentkezve: ${client.user.tag}`);
  console.log(`📋 Szerver figyelése: channel #${process.env.DISCORD_CHANNEL_ID}`);

  // Bot státusz
  client.user.setPresence({
    activities: [{ name: 'Anita asszisztense 📋' }],
    status: 'online'
  });
});

client.on('messageCreate', async (message) => {
  try {
    await handleMessage(message);
  } catch (err) {
    console.error('Üzenet feldolgozási hiba:', err);
  }
});

client.on('error', (err) => {
  console.error('Discord kliens hiba:', err);
});

// ─── Cron job – Este 20:00 Budapest idő ───────────────────────────────────
cron.schedule('0 20 * * *', async () => {
  console.log('🕗 Este 20:00 – napi összegzés indul...');
  try {
    await runDailySummary(client);
    console.log('✅ Összegzés elküldve Discord-ban!');
  } catch (err) {
    console.error('❌ Összegzés hiba:', err);
  }
}, { timezone: 'Europe/Budapest' });

// Emlékeztetők – percenként
cron.schedule('* * * * *', () => checkReminders(client));

// ─── Start ─────────────────────────────────────────────────────────────────
async function start() {
  try {
    await initDB();
    console.log('✅ DB inicializálva');

    const PORT = process.env.PORT || 3001;
    app.listen(PORT, () => {
      console.log(`🌐 Webhook szerver: http://localhost:${PORT}`);
    });

    await client.login(process.env.DISCORD_TOKEN);

    // Render keepalive
    if (process.env.RENDER_EXTERNAL_URL) {
      setInterval(async () => {
        try {
          const fetch = require('node-fetch');
          await fetch(`${process.env.RENDER_EXTERNAL_URL}/health`);
        } catch (e) {}
      }, 10 * 60 * 1000);
    }

  } catch (err) {
    console.error('❌ Indítási hiba:', err);
    process.exit(1);
  }
}

start();
