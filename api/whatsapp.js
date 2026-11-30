// Twilio inbound webhook for WhatsApp. Set this URL as "When a message comes in"
// on the Sandbox (and later on the real sender):  https://<host>/api/whatsapp
import { validSignature, twiml, fetchMessage } from '../lib/twilio.js';
import { reply } from '../lib/replies.js';
import { parse } from '../lib/grammar.js';
import { askFromBody, askFromPayload } from '../lib/ask.js';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.status(200).json({ ok: true, service: 'varo-aunty whatsapp webhook' });
    return;
  }
  if (req.method !== 'POST') { res.status(405).end(); return; }

  const params = typeof req.body === 'object' && req.body ? req.body : Object.fromEntries(new URLSearchParams(String(req.body || '')));
  if (!validSignature(req, params)) { res.status(403).send('bad signature'); return; }

  const from = params.From || '';
  const body = params.Body || '';
  const buttonText = params.ButtonText || '';
  const buttonPayload = params.ButtonPayload || '';
  const repliedTo = params.OriginalRepliedMessageSid || '';

  // Work out whether this is an answer to an ask.
  let ask = null;
  let answer = body;
  const fromPayload = askFromPayload(buttonPayload);
  if (fromPayload) { ask = fromPayload; answer = fromPayload.answer; }
  else if (repliedTo) {
    const orig = await fetchMessage(repliedTo).catch(() => null);
    ask = askFromBody(orig?.body);
    if (ask) answer = buttonText || body;
  }

  const out = reply(answer, ask);
  console.log(JSON.stringify({ at: new Date().toISOString(), from, body, buttonText, buttonPayload, repliedTo, parsed: parse(answer), event: out.event || null }));

  res.setHeader('Content-Type', 'text/xml');
  res.status(200).send(twiml(out.text));
}
