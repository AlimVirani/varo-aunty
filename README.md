# Varo Aunty

A clickable demo (not a working app) of how a jamatkhana varo admin could fill ceremony roles
(first dua, tasbih, ginan, firman, second dua / Gatpat dua) and what volunteers would see on their phones.

Everything is one static file: `index.html`. All names and dates are made up. Nothing is sent anywhere.

Ground rules the demo follows:
- The admin approves every assignment. Nothing is automatic.
- The app never sends a text on its own; every text is an admin pressing a button.
- Volunteers check in for a day and request open varos. They see only open, full, and their own.
- Declines, no-shows and notes stay on the admin side.

## Run locally

Open `index.html` in a browser, or `npx serve .`

## Design doc

The product and technical design (principles, flows, data model, messaging over WhatsApp, admin intelligence, open questions) is in [DESIGN.md](DESIGN.md).

## WhatsApp backend (sandbox phase)

Serverless functions on Vercel, no dependencies. Nothing here sends on a schedule; the admin triggers every message.

- `api/whatsapp.js` Twilio inbound webhook. Validates the Twilio signature, parses the text with `lib/grammar.js`, answers with `lib/replies.js`. Button taps on an ask are recognised and recorded.
- `api/send.js` Admin-only. Sends one ask (Yes / No buttons) to one person. Needs the `x-admin-secret` header.
- `scripts/create-templates.js` Creates the `varo_ask` quick-reply template in Twilio once and prints its SID.
- `scripts/test.js` Offline tests. Run with `npm test`.
- `lib/data.js` Placeholder open slots until there is a database.

Environment variables (set in Vercel):

| Name | What |
|---|---|
| `TWILIO_ACCOUNT_SID` | From the Twilio console home |
| `TWILIO_AUTH_TOKEN` | Same place. Secret. |
| `TWILIO_WHATSAPP_FROM` | `whatsapp:+14155238886` for the sandbox, your number later |
| `ADMIN_SECRET` | Any long random string; required by `/api/send` |
| `TWILIO_ASK_CONTENT_SID` | Optional. Output of `npm run templates`. Without it, asks go as plain text. |

Try it locally without Twilio: `npm run chat`. Type what a volunteer would text; type `ask Name|Role|Day` to simulate the admin sending an ask, then `yes` or `no`.

Live wiring: on the WhatsApp sender's configuration page in Twilio (Messaging, Senders, WhatsApp senders, or the Sandbox if your account still has it), set "When a message comes in" to `https://varo-aunty.vercel.app/api/whatsapp` (POST).

Send a test ask from your terminal:

```bash
curl -X POST https://varo-aunty.vercel.app/api/send -H "content-type: application/json" -H "x-admin-secret: $ADMIN_SECRET" -d '{"to":"+1XXXXXXXXXX","name":"Alim","role":"First dua","day":"Fri 5 Dec"}'
```
