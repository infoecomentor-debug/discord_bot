const { analyzeTask, analyzeAttachment } = require('../utils/claude');
const { classify } = require('../utils/classify');
const {
  createTask, updateTaskStatus, findTaskByKeyword,
  getOpenTasks, getStats, searchTasks, getUrgentTasks,
  getWeeklyStats, setDeadline, createReminder
} = require('../utils/db');
const { transcribeAudio } = require('../utils/whisper');
const { extractDeadline, formatDeadline, daysUntil } = require('../utils/dateExtractor');
const axios = require('axios');
const pdf = require('pdf-parse');

// Algoritmus-első elemzés: Claude csak ha konfidencia < 0.7
async function getAnalysis(text) {
  const algo = classify(text);
  if (algo._confidence >= 0.7) {
    console.log(`🤖 Algoritmus (${algo._confidence.toFixed(1)}): ${algo.category} / ${algo.priority}`);
    return algo;
  }
  // Alacsony konfidencia → Claude fallback
  console.log(`🤖 Claude fallback (konfidencia: ${algo._confidence.toFixed(1)})`);
  const claude = await analyzeTask(text);
  return claude;
}


const PRIORITY_EMOJI = { magas: '🔴', kozepes: '🟡', alacsony: '🟢' };

// Utolsó !mai lista: sorszám (1,2,3...) → DB task.id
// Így lehet sorszám alapján lezárni: !kész 1 4 vagy "1 és 4 kész"
let lastMaiList = new Map(); // key: sorszám (int), value: task.id (int)
const CATEGORY_EMOJI = {
  'Ügyfél': '👤', 'Fejlesztés': '💻', 'Személyes': '🏠',
  'Adminisztráció': '📋', 'Egyéb': '📌'
};
const STATUS_EMOJI = { nyitott: '⬜', 'várakozik': '⏳', kész: '✅' };

// Több user ID támogatása (vesszővel elválasztva a .env-ben)
const ALLOWED_USERS = (process.env.DISCORD_USER_ID || '').split(',').map(id => id.trim()).filter(Boolean);

// ─── Fő belépési pont ─────────────────────────────────────────────────────────
async function handleMessage(message) {
  // DEBUG – töröld ha már működik
  if (!message.author.bot) {
    console.log(`📨 Üzenet: author=${message.author.id} channel=${message.channel.id}`);
    console.log(`   Engedélyezett users: ${ALLOWED_USERS.join(', ')}`);
    console.log(`   user match=${ALLOWED_USERS.includes(message.author.id)}, ch match=${message.channel.id === process.env.DISCORD_CHANNEL_ID}`);
  }
  if (!ALLOWED_USERS.includes(message.author.id)) return;
  if (message.author.bot) return;
  if (message.channel.id !== process.env.DISCORD_CHANNEL_ID) return;

  if (message.content.startsWith('!')) return handleCommand(message);
  // Hangüzenet flag (8192) ELŐBB mint az attachment check!
  if (message.flags.bitfield & 8192) return handleVoiceMessage(message);
  if (message.attachments.size > 0) return handleAttachment(message);
  if (message.content.trim()) return handleTextMessage(message);
}

// ─── Szöveges üzenet ──────────────────────────────────────────────────────────
async function handleTextMessage(message) {
  await message.channel.sendTyping();

  try {
    // 1. Algoritmus: kinyerjük a határidőt Claude előtt
    const deadlineStr = extractDeadline(message.content);

    // 2. Elemzés: algoritmus-első, Claude csak ha szükséges
    const analysis = await getAnalysis(message.content);

    // ── Sorszámos lezárás természetes szöveggel: "1 és 4 kész" ─────────
    if (lastMaiList.size > 0) {
      const serialMatch = message.content.match(/\b(\d+(?:[,\s]+(?:és|and|meg|\d+))*[,\s]+\d+|\d+)\b.*?(kész|kesz|done|megvan|megcsináltam)\b/i);
      if (serialMatch) {
        const nums = [...message.content.matchAll(/\d+/g)].map(m => parseInt(m[0]));
        const validNums = nums.filter(n => lastMaiList.has(n));
        if (validNums.length > 0) {
          const results = [];
          for (const n of validNums) {
            const taskId = lastMaiList.get(n);
            const task = await updateTaskStatus(taskId, 'kész');
            if (task) results.push(`${n}️⃣ ${task.content.substring(0, 60)}`);
          }
          return message.reply(
            `✅ **${results.length} feladat lezárva:**\n` + results.join('\n')
          );
        }
      }
    }

    // ── UPDATE: korábbi feladat lezárása ────────────────────────────────
    if (analysis.is_update) {
      const keyword = analysis.closes_description || message.content.split(' ').slice(0, 3).join(' ');
      const matching = await findTaskByKeyword(keyword);

      if (matching.length > 0) {
        // bulk_close_all: az összes találatot lezárjuk
        if (analysis.bulk_close_all) {
          for (const t of matching) await updateTaskStatus(t.id, 'kész');
          const ids = matching.map(t => `\`#${t.id}\``).join(', ');
          return message.reply(
            `✅ **${matching.length} feladat lezárva** ${ids}\n` +
            matching.map(t => `> ${t.content.substring(0, 60)}`).join('\n')
          );
        }
        // Csak az első egyező feladat
        const found = matching[0];
        await updateTaskStatus(found.id, 'kész');
        return message.reply(
          `✅ **Lezárva** \`#${found.id}\`\n> ${found.content.substring(0, 80)}`
        );
      } else {
        const task = await createTask({
          content: analysis.clean_content || message.content,
          category: analysis.category, priority: 'alacsony', status: 'kész',
          source: 'discord', discord_message_id: message.id
        });
        return message.reply(
          `✅ **Rögzítve (kész)** \`#${task.id}\`\n` +
          `_(Nem találtam kapcsolódó nyitott feladatot.)_`
        );
      }
    }

    // ── Csak gondolat ────────────────────────────────────────────────────
    if (!analysis.is_task) {
      return message.reply('📝 Noted! _(Gondolatként megjegyeztem, feladatként nem rögzítettem.)_');
    }

    // ── ÚJ FELADAT ───────────────────────────────────────────────────────
    const task = await createTask({
      content: analysis.clean_content || message.content,
      category: analysis.category,
      priority: analysis.priority,
      status: analysis.status,
      waiting_for: analysis.waiting_for,
      source: 'discord',
      discord_message_id: message.id
    });

    // Határidő mentése ha volt
    if (deadlineStr) await setDeadline(task.id, deadlineStr);

    const prioEmoji = PRIORITY_EMOJI[analysis.priority] || '🟡';
    const catEmoji = CATEGORY_EMOJI[analysis.category] || '📌';
    const deadlineText = deadlineStr
      ? `\n📅 Határidő: **${formatDeadline(deadlineStr)}**` : '';
    const waitingText = analysis.waiting_for
      ? `\n⏳ Várakozik: **${analysis.waiting_for}**` : '';

    await message.reply(
      `✅ **Rögzítve** \`#${task.id}\`\n` +
      `${prioEmoji} ${analysis.priority} · ${catEmoji} ${analysis.category} · ` +
      `${STATUS_EMOJI[analysis.status] || '⬜'} ${analysis.status}` +
      deadlineText + waitingText
    );

  } catch (err) {
    console.error('Szöveg feldolgozási hiba:', err);
    await message.reply('❌ Hiba a feldolgozás során. Próbáld újra!');
  }
}

// ─── Hangüzenet ───────────────────────────────────────────────────────────────
async function handleVoiceMessage(message) {
  await message.react('🎙️');
  try {
    const attachment = message.attachments.first();
    const transcript = await transcribeAudio(attachment.url, `voice_${Date.now()}.ogg`);

    if (!transcript || transcript.startsWith('❌')) {
      return message.reply(`${transcript || '❌ Nem sikerült értelmezni.'}`);
    }

    const deadlineStr = extractDeadline(transcript);
    const analysis = await getAnalysis(transcript);

    if (analysis.is_update) {
      const keyword = analysis.closes_description || transcript.split(' ').slice(0, 3).join(' ');
      const matching = await findTaskByKeyword(keyword);
      if (matching.length > 0) {
        await updateTaskStatus(matching[0].id, 'kész');
        return message.reply(`🎙️✅ **Átírva & lezárva** \`#${matching[0].id}\`\n> ${transcript}`);
      }
    }

    const task = await createTask({
      content: analysis.clean_content || transcript,
      category: analysis.category, priority: analysis.priority,
      status: analysis.status, waiting_for: analysis.waiting_for,
      source: 'discord_voice', discord_message_id: message.id
    });
    if (deadlineStr) await setDeadline(task.id, deadlineStr);

    await message.reply(
      `🎙️ **Átírva & rögzítve** \`#${task.id}\`\n> ${transcript}\n\n` +
      `${PRIORITY_EMOJI[analysis.priority]} ${analysis.priority} · ${CATEGORY_EMOJI[analysis.category] || '📌'} ${analysis.category}` +
      (deadlineStr ? `\n📅 ${formatDeadline(deadlineStr)}` : '')
    );
  } catch (err) {
    console.error('Hangüzenet hiba:', err);
    await message.reply('❌ Hangfeldolgozási hiba.');
  }
}

// ─── Csatolmány ───────────────────────────────────────────────────────────────
async function handleAttachment(message) {
  await message.react('📎');
  const attachment = message.attachments.first();
  const filename = attachment.name?.toLowerCase() || '';
  let summary = '';
  const taskContent = message.content || '';

  try {
    if (filename.endsWith('.pdf')) {
      await message.channel.sendTyping();
      const res = await axios.get(attachment.url, { responseType: 'arraybuffer' });
      const pdfData = await pdf(Buffer.from(res.data));
      // Claude csak PDF elemzéshez (~$0.002-0.01)
      summary = await analyzeAttachment('pdf', { text: pdfData.text });
    } else if (['.jpg','.jpeg','.png','.gif','.webp'].some(e => filename.endsWith(e))) {
      await message.channel.sendTyping();
      const res = await axios.get(attachment.url, { responseType: 'arraybuffer' });
      const base64 = Buffer.from(res.data).toString('base64');
      const mediaType = filename.endsWith('.png') ? 'image/png' :
                        filename.endsWith('.gif') ? 'image/gif' : 'image/jpeg';
      // Claude csak kép elemzéshez (~$0.003-0.01)
      summary = await analyzeAttachment('image', { base64, mediaType });
    } else if (filename.endsWith('.xlsx') || filename.endsWith('.docx')) {
      summary = `📄 **${attachment.name}** – manuális feldolgozás szükséges.`;
    }

    const combined = taskContent
      ? `${taskContent}\n[Csatolmány: ${attachment.name}]`
      : `Csatolmány: ${attachment.name}`;
    const analysis = await analyzeTask(combined);

    const task = await createTask({
      content: analysis.clean_content || combined,
      category: analysis.category, priority: analysis.priority,
      status: analysis.status, waiting_for: analysis.waiting_for,
      source: 'discord_attachment', attachment_summary: summary,
      discord_message_id: message.id
    });

    await message.reply(
      `📎 **Feldolgozva** \`#${task.id}\`\n` +
      (summary ? `\n${summary}\n` : '') +
      `\n${PRIORITY_EMOJI[analysis.priority]} ${analysis.priority} · ` +
      `${CATEGORY_EMOJI[analysis.category] || '📌'} ${analysis.category}`
    );
  } catch (err) {
    console.error('Csatolmány hiba:', err);
    await message.reply('❌ Csatolmány feldolgozási hiba.');
  }
}

// ─── Parancsok ────────────────────────────────────────────────────────────────
async function handleCommand(message) {
  const parts = message.content.split(' ');
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);

  // !lista – nyitott feladatok
  if (cmd === '!lista') {
    const tasks = await getOpenTasks();
    if (!tasks.length) return message.reply('🎉 Nincs nyitott feladat!');
    const lines = tasks.map(t => {
      const dl = t.deadline ? ` 📅${daysUntilLabel(daysUntil(t.deadline))}` : '';
      return `${PRIORITY_EMOJI[t.priority] || '🟡'} \`#${t.id}\` ${t.content.substring(0, 60)}${dl}`;
    }).join('\n');
    return message.reply(`**📋 Nyitott feladatok (${tasks.length} db)**\n${lines}`);
  }

  // !sűrgős – csak magas prioritású
  if (cmd === '!sűrgős' || cmd === '!surgos') {
    const tasks = await getUrgentTasks();
    if (!tasks.length) return message.reply('✅ Nincs sürgős feladat!');
    const lines = tasks.map(t => {
      const dl = t.deadline ? ` · 📅 ${formatDeadline(t.deadline)}` : '';
      return `🔴 \`#${t.id}\` ${t.content.substring(0, 70)}${dl}`;
    }).join('\n');
    return message.reply(`**🔴 Sürgős feladatok (${tasks.length} db)**\n${lines}`);
  }

  // !keres [kulcsszó]
  if (cmd === '!keres') {
    const kw = args.join(' ');
    if (!kw) return message.reply('❌ Pl.: `!keres kovács`');
    const tasks = await searchTasks(kw);
    if (!tasks.length) return message.reply(`🔍 Nincs találat: **${kw}**`);
    const lines = tasks.map(t =>
      `${STATUS_EMOJI[t.status] || '⬜'} \`#${t.id}\` ${t.content.substring(0, 70)}`
    ).join('\n');
    return message.reply(`**🔍 Találatok (${tasks.length} db): "${kw}"**\n${lines}`);
  }

  // !hatarido [id] [dátum]  pl. !hatarido 5 03.31
  if (cmd === '!hatarido') {
    const id = parseInt(args[0]);
    const dateStr = args.slice(1).join(' ');
    if (!id || !dateStr) return message.reply('❌ Pl.: `!hatarido 5 03.31` vagy `!hatarido 5 holnap`');
    const deadline = extractDeadline(dateStr) || extractDeadline(args[1] + '.' + args[2]);
    if (!deadline) return message.reply('❌ Nem értem a dátumot. Próbáld: `03.31`, `holnap`, `5 nap múlva`');
    const task = await setDeadline(id, deadline);
    if (!task) return message.reply(`❌ Nem találom a #${id} feladatot.`);
    return message.reply(`📅 **Határidő beállítva** \`#${id}\`\n${formatDeadline(deadline)}`);
  }

  // !remind [id] [idő]  pl. !remind 5 2nap
  if (cmd === '!remind' || cmd === '!reminder' || cmd === '!emlek') {
    const id = parseInt(args[0]);
    const timeStr = args.slice(1).join(' ');
    if (!id || !timeStr) return message.reply('❌ Pl.: `!remind 5 2nap` vagy `!remind 5 holnap`');

    const remindDate = extractDeadline(timeStr);
    if (!remindDate) return message.reply('❌ Nem értem az időpontot. Pl.: `2nap`, `holnap`, `03.31`');

    const remindAt = new Date(remindDate + 'T09:00:00');
    await createReminder(id, remindAt);
    return message.reply(
      `⏰ **Emlékeztető beállítva** \`#${id}\`\n` +
      `📅 ${formatDeadline(remindDate)} 09:00`
    );
  }

  // !stat – statisztika kategóriánként
  if (cmd === '!stat') {
    const stats = await getStats();
    if (!stats.length) return message.reply('📊 Még nincs adat.');
    const lines = stats.map(s => {
      const high = parseInt(s.high_count) > 0 ? ` 🔴${s.high_count}` : '';
      return `${CATEGORY_EMOJI[s.category] || '📌'} **${s.category}**: ⬜${s.open_count} nyitott · ✅${s.done_count} kész${high}`;
    }).join('\n');
    return message.reply(`**📊 Statisztika:**\n${lines}`);
  }

  // !heti – heti összesítő
  if (cmd === '!heti') {
    const stats = await getWeeklyStats();
    if (!stats.length) return message.reply('📅 Még nincs heti adat.');
    const lines = stats.map(s => {
      const d = new Date(s.date).toLocaleDateString('hu-HU', { weekday: 'short', month: 'short', day: 'numeric' });
      const bar = '█'.repeat(Math.min(parseInt(s.done), 10));
      return `\`${d}\` ✅${s.done} kész · ⬜${s.open} nyitott ${bar}`;
    }).join('\n');
    return message.reply(`**📅 Heti áttekintés:**\n${lines}`);
  }

  // !kat [kategória]
  if (cmd === '!kat' || cmd === '!kategoria') {
    const catArg = args.join(' ');
    if (!catArg) return message.reply('❌ Pl.: `!kat Ügyfél`');
    const tasks = await getOpenTasks();
    const filtered = tasks.filter(t => t.category.toLowerCase().includes(catArg.toLowerCase()));
    if (!filtered.length) return message.reply(`📭 Nincs nyitott feladat: **${catArg}**`);
    const lines = filtered.map(t =>
      `${PRIORITY_EMOJI[t.priority] || '🟡'} \`#${t.id}\` ${t.content.substring(0, 70)}`
    ).join('\n');
    return message.reply(`**${CATEGORY_EMOJI[catArg] || '📌'} ${catArg} (${filtered.length} db)**\n${lines}`);
  }

  // !kész [sorszám(ok) vagy DB id]  pl. !kész 1  vagy  !kész 1 4
  if (cmd === '!kész' || cmd === '!kesz') {
    if (!args.length) return message.reply('❌ Adj meg egy számot: `!kész 1` vagy `!kész 1 4`');

    const nums = args.map(a => parseInt(a)).filter(n => !isNaN(n));
    if (!nums.length) return message.reply('❌ Adj meg egy számot: `!kész 1`');

    // Több szám → sorszám alapján (ha van aktív !mai lista)
    if (nums.length > 1 && lastMaiList.size > 0) {
      const results = [];
      const notFound = [];
      for (const n of nums) {
        if (lastMaiList.has(n)) {
          const taskId = lastMaiList.get(n);
          const task = await updateTaskStatus(taskId, 'kész');
          if (task) results.push(`${n}️⃣ ${task.content.substring(0, 60)}`);
        } else {
          notFound.push(n);
        }
      }
      let reply = '';
      if (results.length) reply += `✅ **${results.length} feladat lezárva:**\n` + results.join('\n');
      if (notFound.length) reply += `\n❌ Nem találtam sorszámot: ${notFound.join(', ')} – futtasd újra a \`!mai\` parancsot`;
      return message.reply(reply.trim());
    }

    // Egy szám: sorszám ha van aktív lista, különben DB ID
    const n = nums[0];
    const taskId = (lastMaiList.size > 0 && lastMaiList.has(n)) ? lastMaiList.get(n) : n;
    const task = await updateTaskStatus(taskId, 'kész');
    if (!task) return message.reply(`❌ Nem találom a feladatot (sorszám/id: ${n}).`);
    return message.reply(`✅ Lezárva: ${lastMaiList.has(n) ? `${n}️⃣` : `\`#${taskId}\``} ${task.content.substring(0, 50)}`);
  }

  // !var [id] [kire]
  if (cmd === '!var' || cmd === '!várakozik') {
    const id = parseInt(args[0]);
    const kire = args.slice(1).join(' ');
    if (!id) return message.reply('❌ Pl.: `!var 42 Anna`');
    await updateTaskStatus(id, 'várakozik');
    return message.reply(`⏳ Várakozik: \`#${id}\`${kire ? ` → **${kire}**` : ''}`);
  }

  // !mai – mai feladatok sorszámmal
  if (cmd === '!mai') {
    const tasks = await getOpenTasks();
    const today = new Date().toLocaleDateString('hu-HU', { month: 'long', day: 'numeric', weekday: 'long' });
    if (!tasks.length) {
      lastMaiList = new Map();
      return message.reply(`📅 **${today}** – Nincs nyitott feladat! 🎉`);
    }
    const byPrio = (p) => tasks.filter(t => t.priority === p);
    const ordered = [
      ...byPrio('magas'),
      ...byPrio('kozepes'),
      ...byPrio('alacsony'),
    ];
    // Frissítjük a sorszám-térkép
    lastMaiList = new Map();
    ordered.forEach((t, i) => lastMaiList.set(i + 1, t.id));

    const NUMBER_EMOJI = ['1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣','🔟'];
    const lines = ordered.map((t, i) => {
      const numEmoji = NUMBER_EMOJI[i] || `${i+1}.`;
      const dl = t.deadline ? ` 📅${daysUntilLabel(daysUntil(t.deadline))}` : '';
      return `${numEmoji} ${PRIORITY_EMOJI[t.priority] || '🟡'} ${t.content.substring(0, 65)}${dl}`;
    }).join('\n');
    return message.reply(`**📅 ${today}**\n${lines}\n\n_\`!kész 1\` · \`!kész 1 4\` · vagy írd: "1 és 4 kész"_`);
  }

  // !teszt-osszegzo – minta napi összegző
  if (cmd === '!teszt-osszegzo' || cmd === '!teszt') {
    const tasks = await require('../utils/db').getAllTasksForSummary();
    const open = tasks.filter(t => t.status === 'nyitott');
    const waiting = tasks.filter(t => t.status === 'várakozik');
    const done = tasks.filter(t => t.status === 'kész');
    const highPrio = tasks.filter(t => t.priority === 'magas' && t.status !== 'kész');
    const today = new Date().toLocaleDateString('hu-HU', { month: 'long', day: 'numeric', weekday: 'long' });

    const header =
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🌙 **NAPI ÖSSZEGZŐ – ${today}**\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 **${tasks.length} feladat** | ⬜ ${open.length} nyitott | ⏳ ${waiting.length} várakozik | ✅ ${done.length} kész` +
      (highPrio.length > 0 ? ` | 🔴 **${highPrio.length} sürgős!**` : '') +
      '\n━━━━━━━━━━━━━━━━━━━━━━';

    const sections = [];
    if (open.length) sections.push('**⬜ Nyitott:**\n' + open.map(t => `${PRIORITY_EMOJI[t.priority]||'🟡'} \`#${t.id}\` ${t.content.substring(0,70)}`).join('\n'));
    if (waiting.length) sections.push('**⏳ Várakozik:**\n' + waiting.map(t => `⏳ \`#${t.id}\` ${t.content.substring(0,70)}${t.waiting_for ? ` → ${t.waiting_for}` : ''}`).join('\n'));
    if (done.length) sections.push('**✅ Ma kész:**\n' + done.map(t => `✅ \`#${t.id}\` ${t.content.substring(0,70)}`).join('\n'));

    const footer = '━━━━━━━━━━━━━━━━━━━━━━\n`!lista` · `!kész [id]` · `!var [id] [kire]`';

    if (!tasks.length) {
      return message.reply(header + '\n🌙 Ma nem volt rögzített feladat.\n' + footer);
    }
    await message.reply(header);
    for (const s of sections) await message.reply(s);
    return message.reply(footer);
  }

  // !help
  if (cmd === '!help' || cmd === '!segítség') {
    return message.reply(
      '**🤖 Anita Asszisztens – Parancsok**\n' +
      '*(Minden parancs algoritmus-alapú, ingyenes – hacsak nincs jelölve)*\n\n' +
      '**📋 Feladatlista:**\n' +
      '`!lista` – Összes nyitott feladat\n' +
      '`!sűrgős` – Csak magas prioritású feladatok\n' +
      '`!kat [kategória]` – Pl.: `!kat Ügyfél` | `!kat Fejlesztés`\n' +
      '`!keres [szó]` – Keresés, pl.: `!keres kovács`\n\n' +
      '**✅ Feladat kezelés:**\n' +
      '`!kész [id]` – Lezárás, pl.: `!kész 5`\n' +
      '`!var [id] [kire]` – Várakozik, pl.: `!var 5 Anna`\n' +
      '`!hatarido [id] [dátum]` – Pl.: `!hatarido 5 03.31` · `!hatarido 5 holnap`\n' +
      '`!remind [id] [idő]` – Emlékeztető, pl.: `!remind 5 2nap`\n\n' +
      '**📊 Statisztikák:**\n' +
      '`!stat` – Statisztika kategóriánként\n' +
      '`!heti` – Elmúlt 7 nap áttekintése ASCII grafikonnal\n' +
      '`!mai` – Mai feladatok prioritás szerint\n' +
      '`!teszt-osszegzo` – Napi összegző előnézete (este 20:00-kor megy ki auto)\n\n' +
      '**📥 Adatbevitel:**\n' +
      '💬 Szöveg → automatikus kategorizálás + határidő-felismerés *(~$0.001 Claude)*\n' +
      '✅ "Felhívtam Lacit" → automatikusan lezárja a kapcsolódó feladatot *(~$0.001 Claude)*\n' +
      '🎙️ Hangüzenet → átírás + rögzítés *(OpenAI Whisper ~$0.006/perc)*\n' +
      '📎 PDF → összefoglaló + rögzítés *(~$0.005-0.02 Claude)*\n' +
      '🖼️ Kép → leírás + rögzítés *(~$0.005-0.01 Claude)*\n' +
      '📄 Excel/Word → manuális feldolgozás szükséges *(ingyenes)*\n\n' +
      '⏰ **Este 20:00** → automatikus napi összegző *(~$0.01 Claude)*'
    );
  }
}

// Segédfüggvény: határidő napok vizuális jelzése
function daysUntilLabel(days) {
  if (days === null) return '';
  if (days < 0) return ` ⚠️${Math.abs(days)}n lejárt`;
  if (days === 0) return ' ⚠️ma lejár';
  if (days <= 3) return ` 🔴${days}n`;
  if (days <= 7) return ` 🟡${days}n`;
  return ` 🟢${days}n`;
}

module.exports = { handleMessage };
