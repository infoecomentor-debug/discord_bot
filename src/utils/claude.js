const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function analyzeTask(content) {
  const response = await client.messages.create({
    model: 'claude-opus-4-5',
    max_tokens: 500,
    messages: [{
      role: 'user',
      content: `Te Anita személyi asszisztense vagy. Anita egy könyvelőiroda tulajdonosa Siófokón, ~150 ügyfele van.

Elemezd ezt a bejegyzést és adj vissza JSON-t:

Bejegyzés: "${content}"

Válaszolj CSAK JSON-ban, semmi más:
{
  "category": "Ügyfél" | "Fejlesztés" | "Személyes" | "Adminisztráció" | "Egyéb",
  "priority": "magas" | "kozepes" | "alacsony",
  "status": "nyitott" | "várakozik",
  "waiting_for": null vagy "kinek a neve / szervezet akire várunk",
  "clean_content": "a feladat tisztított, tömör megfogalmazása",
  "is_task": true | false,
  "is_update": true | false,
  "closes_description": null vagy "kulcsszó/név a lezárandó feladat megtalálásához",
  "reason": "rövid magyarázat a döntéshez"
}

Útmutató:
- "magas": határidős, ügyfél vár rá, sürgős szavak
- "kozepes": fontos de nem azonnali
- "alacsony": ötlet, hosszú távú, személyes
- "várakozik": ha valaki másnak kell valamit csinálnia először
- "is_task": false ha csak gondolat/ötlet amit nem kell követni
- "is_update": TRUE ha a bejegyzés egy KORÁBBI feladat elvégzéséről szól!
  Példák amik is_update=true: "felhívtam Lacit", "megoldottam", "elintéztem", "kész lett", "megcsináltam", "elküldtem", "találkoztam vele", "megtörtént"
  Ilyenkor NE hozz létre új feladatot - a régit kell lezárni!
- "closes_description": ha is_update=true, a kulcsszó ami alapján a régi feladat megtalálható (pl. "Laci", "számla")`
    }]
  });

  try {
    const text = response.content[0].text.trim();
    const clean = text.replace(/```json|```/g, '').trim();
    return JSON.parse(clean);
  } catch (e) {
    return {
      category: 'Egyéb',
      priority: 'kozepes',
      status: 'nyitott',
      waiting_for: null,
      clean_content: content,
      is_task: true,
      reason: 'Elemzési hiba'
    };
  }
}

async function analyzeAttachment(type, data) {
  if (type === 'image') {
    const response = await client.messages.create({
      model: 'claude-opus-4-5',
      max_tokens: 800,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: data.mediaType, data: data.base64 }
          },
          {
            type: 'text',
            text: `Anita könyvelő személyi asszisztenseként elemezd ezt a képet.
Adj rövid összefoglalót (max 3 mondat) hogy mi látható, és ha van benne feladat/teendő, fogalmazd meg.
Válasz formátuma:
ÖSSZEFOGLALÓ: ...
FELADAT (ha van): ...`
          }
        ]
      }]
    });
    return response.content[0].text;
  }

  if (type === 'pdf') {
    const response = await client.messages.create({
      model: 'claude-opus-4-5',
      max_tokens: 800,
      messages: [{
        role: 'user',
        content: `Anita könyvelő személyi asszisztenseként elemezd ezt a PDF tartalmat.
Adj rövid összefoglalót és emeld ki a feladatokat/teendőket.

PDF tartalom:
${data.text.substring(0, 3000)}

Válasz formátuma:
ÖSSZEFOGLALÓ: ...
FELADATOK (ha vannak): ...`
      }]
    });
    return response.content[0].text;
  }
}

async function generateDailySummary(tasks) {
  const taskText = tasks.map(t => {
    const time = new Date(t.created_at).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
    return `[${time}] [${t.status}] [${t.priority}] [${t.category}] ${t.content}${t.waiting_for ? ` (Várakozik: ${t.waiting_for})` : ''}`;
  }).join('\n');

  const today = new Date().toLocaleDateString('hu-HU', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'
  });

  const response = await client.messages.create({
    model: 'claude-opus-4-5',
    max_tokens: 2000,
    messages: [{
      role: 'user',
      content: `Te Anita személyi asszisztense vagy. Készítsd el a napi összegzőt Discord üzenetként.

Ma: ${today}
Feladatok:
${taskText}

Legyen tömör, jól olvasható Discord üzenet. Használj emoji-kat.
Struktúra:
1. 🔴 Nyitott (prioritás szerint)
2. ⏳ Várakozik (kinél)
3. ✅ Ma lezárt
4. ⚠️ Kockázat / figyelmeztetés ha látod
5. 📌 Holnapra áthúzódó sürgős

Magyar nyelven, Discord markdown formázással (**félkövér**, \`kód\`).`
    }]
  });

  return response.content[0].text;
}

module.exports = { analyzeTask, analyzeAttachment, generateDailySummary };
