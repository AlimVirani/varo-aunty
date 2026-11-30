// Creates the "ask" quick-reply content template in Twilio and prints its SID.
// Run once:  TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... node scripts/create-templates.js
// Then set TWILIO_ASK_CONTENT_SID in Vercel to the printed SID.
const SID = process.env.TWILIO_ACCOUNT_SID, TOKEN = process.env.TWILIO_AUTH_TOKEN;
if (!SID || !TOKEN) { console.error('Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN'); process.exit(1); }

const template = {
  friendly_name: 'varo_ask',
  language: 'en',
  variables: { 1: 'Alim', 2: 'First dua', 3: 'Fri 5 Dec', 4: 'yes|Alim|First dua|Fri 5 Dec', 5: 'no|Alim|First dua|Fri 5 Dec' },
  types: {
    'twilio/quick-reply': {
      body: 'Hi {{1}}, can you do {{2}} on {{3}}? Reply YES or NO.',
      actions: [
        { title: 'Yes', id: '{{4}}' },
        { title: 'No', id: '{{5}}' },
      ],
    },
    'twilio/text': { body: 'Hi {{1}}, can you do {{2}} on {{3}}? Reply YES or NO.' },
  },
};

const r = await fetch('https://content.twilio.com/v1/Content', {
  method: 'POST',
  headers: { Authorization: 'Basic ' + Buffer.from(`${SID}:${TOKEN}`).toString('base64'), 'Content-Type': 'application/json' },
  body: JSON.stringify(template),
});
const j = await r.json();
if (!r.ok) { console.error('Twilio error', r.status, j); process.exit(1); }
console.log('Created content template', j.friendly_name);
console.log('TWILIO_ASK_CONTENT_SID=' + j.sid);
