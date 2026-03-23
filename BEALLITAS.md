# 🤖 Discord Bot – Beállítási útmutató

## 1. Discord szerver létrehozása (2 perc)

1. Discord → **+** (Szerver hozzáadása) → Saját létrehozása → Csak magamnak
2. Névnek add: **Anita Asszisztens**
3. Hozz létre egy csatornát: **#feladatok**

---

## 2. Discord Bot létrehozása (5 perc)

1. Menj: **discord.com/developers/applications**
2. **New Application** → Név: "Anita Asszisztens"
3. Bal menü → **Bot** → **Add Bot**
4. **Token** → Reset Token → **másold ki** (ezt tedd a DISCORD_TOKEN-be)
5. Ugyanitt kapcsold be:
   - ✅ Message Content Intent
   - ✅ Server Members Intent
   - ✅ Presence Intent

---

## 3. Bot meghívása a szerveredre

1. Bal menü → **OAuth2** → **URL Generator**
2. Scopes: ✅ **bot**
3. Bot Permissions:
   - ✅ Read Messages/View Channels
   - ✅ Send Messages
   - ✅ Read Message History
   - ✅ Add Reactions
   - ✅ Attach Files
4. Másold az URL-t → böngészőbe → szerveredre hívod

---

## 4. Channel ID és User ID megszerzése

Discord beállítások → Fejlesztői mód: BE

- **Channel ID**: Jobb klikk a #feladatok csatornán → ID másolása
- **User ID**: Jobb klikk a saját neveden → ID másolása

---

## 5. Render deploy

GitHub repóba töltsd fel a discord-assistant/ mappát.

Render → New Web Service → Environment Variables:

```
DISCORD_TOKEN          = (bot token a 2. lépésből)
DISCORD_CHANNEL_ID     = (csatorna ID a 4. lépésből)
DISCORD_USER_ID        = (saját Discord ID a 4. lépésből)
ANTHROPIC_API_KEY      = sk-ant-...
OPENAI_API_KEY         = sk-... (Whisper hangfelismeréshez)
DATABASE_URL           = postgresql://... (Neon)
EMAILOPS_WEBHOOK_SECRET= valami-titkos-string
TZ                     = Europe/Budapest
```

---

## 6. Tesztelés

A #feladatok csatornában:
- Írj egy üzenetet → bot válaszol ✅ Rögzítve
- Küldj hangüzenetet → átírja és rögzíti
- Írd: `!help` → elérhető parancsok listája
- Írd: `!lista` → nyitott feladatok

Manuális összegző teszt:
```
POST https://your-bot.onrender.com/trigger-summary
```

---

## Elérhető parancsok

| Parancs | Mit csinál |
|---------|-----------|
| `!lista` | Nyitott feladatok listája |
| `!kész 42` | #42 feladat lezárása |
| `!var 42 Anna` | #42 várakozik Annára |
| `!help` | Parancsok listája |

---

## Email Ops webhook (Fázis 3)

Ha az Email Ops fejlesztője webhook támogatást ad:

Webhook URL: `https://your-bot.onrender.com/webhook/emailops`
Header: `x-webhook-secret: [EMAILOPS_WEBHOOK_SECRET értéke]`

Events: `ticket.created`, `ticket.closed`
