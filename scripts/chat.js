// Local chat against the webhook handler, no Twilio needed.
//   npm run chat
// Type what a volunteer would text. Type "ask Alim|First dua|Fri 5 Dec" to simulate
// the admin sending an ask, then "yes" or "no" to answer it like a button tap.
import readline from 'node:readline';
import { encodePayload } from '../lib/ask.js';

process.env.SKIP_TWILIO_VALIDATION = '1';
const { default: handler } = await import('../api/whatsapp.js');

let pendingAsk = null;
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'you> ' });
console.log('Varo Aunty local chat. Ctrl-C to quit.\n');
rl.prompt();

const origLog = console.log;
console.log = (...a) => { if (!(typeof a[0] === 'string' && a[0].startsWith('{"at"'))) origLog(...a); };

let chain = Promise.resolve();
rl.on('line', (line) => { chain = chain.then(() => handle(line)); });

async function handle(line) {
  const text = line.trim();
  if (/^ask /i.test(text)) {
    const [name, role, day] = text.slice(4).split('|').map(s => s.trim());
    if (!name || !role || !day) { console.log('usage: ask Name|Role|Day'); rl.prompt(); return; }
    pendingAsk = { name, role, day };
    console.log(`aunty> Hi ${name}, can you do ${role} on ${day}?  [Yes] [No]\n`);
    rl.prompt(); return;
  }
  const body = { From: 'whatsapp:+15125550000', Body: text };
  if (pendingAsk && /^(yes|no)$/i.test(text)) {
    body.ButtonText = text; body.ButtonPayload = encodePayload(text.toLowerCase(), pendingAsk.name, pendingAsk.role, pendingAsk.day);
    pendingAsk = null;
  }
  const res = { headers: {}, setHeader() {}, status() { return this; }, send(s) { this.out = s; }, json(o) { this.out = JSON.stringify(o); }, end() {} };
  await handler({ method: 'POST', url: '/api/whatsapp', headers: { host: 'local' }, body }, res);
  const m = /<Message>([\s\S]*?)<\/Message>/.exec(res.out || '');
  console.log('aunty> ' + (m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '(no reply)') + '\n');
  rl.prompt();
}
