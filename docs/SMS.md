# Volunteer Coordination SMS handoff

**December 16, 2026 · Review draft.** We paused at **A2P Campaign Registration Details → Message flow**. The text below records the proposed answers. Submission, approval, number association and live delivery have not been verified.

## Decisions

- Start with US SMS. WhatsApp is deferred. The root page is a simulated roster and the current API routes are WhatsApp sandbox code. This change adds static review pages only.
- Public name **Volunteer Coordination by Savja Holdings LLC**. Proposed registered brand **Savja Holdings LLC**. Confirm the LLC operates the program and matches the approved brand, website and consent materials. If it provides software for a different sender, resolve [direct customer vs ISV registration](https://help.twilio.com/articles/4402930862747) before filing.
- Intended sender **(737) 263-1065** (store as `+17372631065`). Confirm control, SMS capability and association with the approved campaign's Messaging Service before sending.
- **Low Volume Mixed** for two-way scheduling and notifications to roughly 100 volunteers. Keep messages within the disclosed program. No marketing, fundraising, unrelated announcements or automatic enrollment from the membership directory.
- Volunteers can decline texts and still participate. An admin initiates role requests and confirms each assignment. Enrollment and assignment acceptance are distinct.

## Resume the Twilio form

Set the main signup method to **Via text (keyword campaign)**. The public page explains signup. It does not collect numbers or consent. The volunteer initiates the exchange by SMS.

| Field | Source | Intended public path |
| --- | --- | --- |
| Exact signup flow | [Invitation and transcript](../signup/index.html) | /signup/ |
| Privacy policy | [Privacy Policy](../privacy/index.html) | /privacy/ |
| Terms and conditions | [Terms & Conditions](../terms/index.html) | /terms/ |

**Review locally** from the repo root with `python3 -m http.server 8000 --bind 127.0.0.1` and open [the signup page](http://127.0.0.1:8000/signup/). All three pages share [volunteer.css](../volunteer.css). The demo homepage is unchanged.

**Campaign description**

> Savja Holdings LLC operates a community volunteer scheduling service. Members who opt in by texting JOIN and confirming with Y receive volunteer availability requests, assignment confirmations, reminders and schedule changes. Members can reply to accept or decline requests. A coordinator confirms each assignment. Message frequency varies. No promotional or fundraising messages are sent. Reply HELP for help or STOP to unsubscribe.

**Describe the steps users take to sign up** (under 1,000 characters, use once accurate)

> Members find the Volunteer Coordination invitation through community announcements and our public signup page. They text JOIN to (737) 263-1065. Savja Holdings LLC immediately replies with a description of recurring volunteer texts, frequency and rate disclosures, HELP and STOP instructions, links to the terms and privacy policy, and a request to reply Y. Only a Y reply to this pending request activates enrollment. Members then receive an immediate confirmation and can receive volunteer requests, confirmations, reminders and schedule changes. We record consent electronically. Members can reply STOP at any time.

Use the live HTTPS URLs for the three fields. The signup page contains the complete proposed exchange. Show the same keyword, number, disclosures and links on printed or digital invitations. Supply public proof of those materials if used. Do not submit a placeholder, private preview, login screen or the roster demo.

## Enrollment and messaging contract

1. Record inbound JOIN as pending. Immediately return the welcome text shown on the signup page, including both live policy URLs. Send no other program content until confirmed. A general inquiry permits a relevant reply only.
2. Treat Y as enrollment only against a pending JOIN for the same number and program. Save the inbound IDs, timestamps, disclosure version, sender, recipient and method. Send the confirmation once. Retain proof at least until withdrawal and longer if required. Avoid duplicate enrollment on retries.
3. After enrollment, optionally collect name and role preferences. Associate YES/NO with a specific open request. Ask for clarification if multiple requests are open. Never turn a reply into an automatic assignment.
4. Handle STOP before scheduling or signup logic. Suppress future sends including queued reminders, record withdrawal and allow one opt-out acknowledgment. Handle HELP with the program name and working support contact. Test START followed by fresh JOIN and Y for re-enrollment. Align Twilio keyword handling with the app so each keyword gets one response. Test Y and YES in particular.
5. Keep login separate. Plan for a verified household phone number with multiple volunteer profiles. Identify the intended volunteer in requests and disambiguate replies. Future login codes via Twilio Verify must never enroll or re-subscribe anyone. Keep admin notes and response history private.

**Sample operational texts** (drafts for review)

- Savja Holdings LLC: Hi [name], can you volunteer for [role] on [date]? Reply YES or NO. A coordinator will confirm. Reply STOP to unsubscribe.
- Savja Holdings LLC: [name], you're confirmed for [role] on [date] at [time]. Reply if your availability changes. Reply STOP to unsubscribe.

## Limits and costs to plan around

These are planning figures for Low Volume Mixed with a Low Volume Standard brand. Check the actual brand and Console before launch.

- About 3.75 outbound SMS segments/second combined across major US carriers, with roughly 1.25 per carrier. Bursts can queue. The T-Mobile daily cap is 2,000 segments for that brand tier, resetting at midnight Pacific. Error 30023 means undelivered. Around 6,000 US segments/day assumes even distribution, not a guaranteed allowance.
- GSM-7 allows 160 units in one segment or 153 per multipart segment. Unicode typically allows 70 or 67 UTF-16 units respectively. Check long disclosures and substituted names with the [segment calculator](https://twiliodeved.github.io/message-segment-calculator/).
- Budget $1.50/month for the campaign and $15 for vetting, plus brand, number, carrier and usage charges. Standard Mixed costs more and provides no additional consent rights.

## Before submission and launch

- [ ] Review the draft policies against actual data collection, retention, coordinator access and provider practices. Confirm the identity, public domain, contact address and non-marketing commitments with the operator.
- [ ] Replace all example.com URLs and support addresses in the three HTML files. Remove draft notices, placeholder labels and preview notes when ready. Keep the published invitation and SMS strings identical to the submitted flow.
- [ ] Publish and check all three pages without authentication on mobile and desktop. Keep enrollment closed until ready. Record the actual submission, final URLs, approval status and dates here. Keep credentials and volunteer data out of Git.
- [ ] Implement separate SMS routes, validate Twilio signatures, persist consent and requests, deduplicate by MessageSid, redact logs and track delivery callbacks. The existing WhatsApp parser and send endpoint do not implement this flow.
- [ ] Test with consenting adults. Cover JOIN without Y, duplicate Y, HELP, STOP while pending and active, re-enrollment, ambiguous replies, a replacement volunteer and failed delivery. Verify the roster reflects the right person and requires admin confirmation.

## Twilio references

[Campaign onboarding and evidence](https://help.twilio.com/articles/11847054539547) · [Messaging policy](https://www.twilio.com/en-us/legal/messaging-policy) · [US registration](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc) · [Throughput](https://help.twilio.com/articles/1260803225669) · [Registration tiers](https://help.twilio.com/articles/4407882914971) · [Segment lengths](https://www.twilio.com/docs/glossary/what-sms-character-limit) · [Advanced Opt-Out](https://help.twilio.com/articles/360034798533)
