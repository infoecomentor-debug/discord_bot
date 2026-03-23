const axios = require('axios');
const fs = require('fs');
const path = require('path');
const os = require('os');
const FormData = require('form-data');

async function transcribeAudio(audioUrl, filename) {
  const hasOpenAI = !!process.env.OPENAI_API_KEY;
  const hasGroq = !!process.env.GROQ_API_KEY;

  if (!hasOpenAI && !hasGroq) {
    return '❌ Hangfelismerés nem elérhető. Add hozzá a GROQ_API_KEY-t a .env-hez (ingyenes: console.groq.com)';
  }

  // Letöltjük a Discord hangfájlt
  const tmpPath = path.join(os.tmpdir(), filename);
  const response = await axios({
    method: 'GET',
    url: audioUrl,
    responseType: 'stream',
    headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` }
  });

  const writer = fs.createWriteStream(tmpPath);
  response.data.pipe(writer);
  await new Promise((resolve, reject) => {
    writer.on('finish', resolve);
    writer.on('error', reject);
  });

  try {
    let transcription;

    if (hasGroq) {
      // Groq Whisper API (ingyenes, ~2000 perc/nap)
      const form = new FormData();
      form.append('file', fs.createReadStream(tmpPath), { filename: 'audio.ogg', contentType: 'audio/ogg' });
      form.append('model', 'whisper-large-v3-turbo');
      form.append('language', 'hu');
      form.append('response_format', 'text');

      const res = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
        headers: {
          ...form.getHeaders(),
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`
        }
      });
      transcription = typeof res.data === 'string' ? res.data : res.data.text;

    } else {
      // OpenAI Whisper API (fizetős, ~$0.006/perc)
      const OpenAI = require('openai');
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      transcription = await openai.audio.transcriptions.create({
        file: fs.createReadStream(tmpPath),
        model: 'whisper-1',
        language: 'hu',
        response_format: 'text'
      });
    }

    return transcription;
  } finally {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  }
}

module.exports = { transcribeAudio };
