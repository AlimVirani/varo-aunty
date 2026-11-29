# Varo Aunty: design document

Status: draft for review, 2026-11-28. A clickable demo exists (`index.html`, live at https://varo-aunty.vercel.app). No working backend yet. This document records the product and technical design so it can be vetted independently of the demo.

If you are reviewing this: the most useful critique is on sections 2 (principles), 5 (data model), 7 (messaging) and 8 (admin intelligence). Call out anything that violates the principles in section 2, anything that will not survive real usage, and anything over-engineered for a pool of roughly 100 people at a single jamatkhana.

---

## 1. Problem

At an Ismaili jamatkhana, certain ceremonial roles ("varos") must be filled for each prayer session: First dua, Tasbih, Ginan, Firman, and Second dua (Gatpat dua on Fridays). Other days have their own templates (Chandraat, majlis, and so on).

Today one volunteer coordinator (the "varo aunty", called the admin below) fills these by texting people one at a time. The coordinator carries everything in their head:

- who is eligible and comfortable with each role
- who has done it recently, so that the rotation feels fair
- who usually says yes, who usually goes silent, who no-shows
- who is actually coming on that day
- balance across gender and age so that the same five people are not up every week

No spreadsheet exists. Slots change a lot in the final week before a session. Pool is around 100 people with a power-law yes rate: a handful say yes to everything, most rarely.

The goal is a tool that keeps the coordinator in control while removing the memory burden and the one-at-a-time outreach.

## 2. Principles (non-negotiable)

These were set by the product owner and the demo enforces them. Any proposal that breaks one of these is out of scope.

1. **The admin decides everything.** No auto-assign, no provisional holds, no auto-pick. The app ranks, suggests and explains. It never commits.
2. **Nothing is added or asked without an admin.** Every ask, reminder, redirect, release and thank-you is an admin pressing a button. Volunteers can *request* an open varo, but a request is not an assignment.
3. **One exception:** a scheduled day-of "still good for tonight?" check to people who are *already confirmed*. This is switchable per session and defaults to on. It is the only message the system sends without a button press.
4. **Volunteers see only open, full, and their own.** No names of other people, no who-was-asked, no history, no admin notes.
5. **Declines, no-shows, no-replies and notes are admin-only.** They are never shown to the volunteer they describe or to other volunteers.
6. **One jamatkhana, no hardcoded rules.** Eligibility is self-reported and unchecked. Roles are free-named per day template. Nothing about dua order, timings or eligibility is baked in.
7. **One phone number can map to several profiles.** A parent's phone covers teens and elders in the household. Every message to that number must say which person it is about.
8. **Strict control over who gets texted and when.** Opt-in is recorded per household. No bulk sends outside the admin's explicit "remind everyone for this day" action.

## 3. Users

**Admin (1 to 3 people).** Owns the roster. Opens days, releases slots, asks people, confirms, redirects, releases, thanks, tracks history. Mostly on a phone, sometimes a laptop.

**Volunteer (around 100 households).** Says whether they are coming to a given day, requests open varos, confirms or declines when asked, gets a day-of check. Some will never install or log into anything; they must be served over WhatsApp alone.

## 4. Core flows

### 4.1 Admin fills a slot

1. Admin opens a session (a day). Sees each role as a cell: red = open, yellow = asked or in progress, green = confirmed.
2. Taps an open cell. Sees: who requested it, who has been asked, and "Good people to ask" (section 8) with plain-language reasons.
3. Picks one or more people and either **Confirms** directly (admin already spoke to them), **Texts** them an ask through the app, or **Assigns (called)** when it was settled by phone.
4. Replies come back (button tap on WhatsApp, or tap in the app). Admin confirms one person. Others who were asked are **redirected** to another open role, made **standby**, or **released** with a thank-you. Each is a button, each is a message, none are automatic.
5. On the day, the optional day-of check goes out to confirmed people. A "no" turns the cell yellow again and notifies the admin.

### 4.2 Volunteer path (app)

1. Opens the link. Sees upcoming days. Taps "I'm coming" or "Not coming" per day.
2. Sees open varos for that day. Taps "I can do this" on one. Admin sees the request.
3. When asked by admin: sees the ask, taps Yes or No.
4. Sees their own confirmed varos and nothing else.

### 4.3 Volunteer path (WhatsApp only, fallback)

Same actions, no login:

- Admin-initiated ask arrives as a template message with **Yes / No** quick-reply buttons. Tap records the reply.
- Day-of check: template with **Still good / Can't make it**.
- User-initiated: volunteer messages the business number. Within the 24-hour window the app replies free-form. A **list message** offers: What's free this Friday, I'm coming Thursday, I'm coming Friday, My varos, Talk to the admin.
- Replies to list rows and buttons carry hidden ids, so parsing is exact. Free text is parsed by a small keyword grammar (section 7.4). Anything unrecognised gets the menu back.

### 4.4 Attendance signal

"Who's coming Friday" is a headline feature. It is collected from both the app and WhatsApp ("coming thu"), and it feeds the suggestions: someone who said they are not coming is never suggested for that day.

## 5. Data model

Sketch, not a schema. Field names follow the demo.

**Household** (one phone number)
- `phone` (E.164, unique), `whatsapp_opt_in` (bool, who set it, when), `channel_pref` (app / whatsapp / sms)

**Person**
- `household_id`, `name`, `gender`, `age_band` (teen, 20s, 30s, ... 70s), `can` (list of role names, self-reported), per-role self-rated level, `first_time` flags per role
- `away_until` (nullable), `notes` (admin-only), `credit` (admin-only; a nudge for people owed a varo)
- Derived, not stored: last-done weeks per role, 90-day counts, declines, no-replies, no-shows (all from the event log)

**DayTemplate**
- `name` (Thursday, Friday, Chandraat, ...), `roles` (ordered list of free-text role names). Admin-editable.

**Session**
- `date`, `template_id`, `time`, `day_of_check` (bool, default true), `released` (bool: visible to volunteers)
- `slots[]`: `role`, `assigned_person_id` (nullable), `standby_person_id`, `asks[]`, `dropped[]`, `reminded`

**Ask** (one admin outreach to one person for one slot)
- `slot_id`, `person_id`, `sent_at`, `channel`, `reply` (yes / no / none), `replied_at`, `outcome` (confirmed / redirected / standby / released)

**Attendance**
- `session_id`, `person_id`, `status` (yes / no / unknown), `source` (app / whatsapp / admin)

**Request** (volunteer raised a hand)
- `slot_id`, `person_id`, `created_at`

**Event log** (append-only)
- Every ask, reply, confirm, release, no-show mark, message sent, message received. History and fairness are computed from this, so nothing is lost when a slot is edited.

Open question for reviewers: should `Ask` and `Request` be unified as one "interest" record with a `direction` field? The demo keeps them separate because the admin sees them differently.

## 6. Login and identity

Default: phone is the identity. Households, not people, log in. After login the user picks which profile they are acting as if the household has more than one.

Options considered, in order of preference for the MVP:

| Option | Needs registration with a carrier or Meta | Cost | Notes |
|---|---|---|---|
| Admin-sent signed invite link (long-lived session) | No | Free | Admin texts a `wa.me` or `sms:` deep link from their own phone. Zero infra. Day-one choice. |
| WhatsApp authentication template (OTP) | Meta WABA (section 9) | Sub-cent per code | Fits once WhatsApp is live anyway. |
| SMS one-time code via Twilio Verify | No 10DLC needed | About 5 cents per code | Works globally, no campaign registration. |
| SMS magic link via Twilio Messaging | Yes: 10DLC or toll-free verification, days to weeks | Per-message | Slowest to set up; avoid for MVP. |
| Email magic link | No | Free | Backup for people with no WhatsApp. |

Sessions should be long-lived (months). Logging in is the biggest drop-off point for this audience.

## 7. Messaging architecture

### 7.1 Channel choice

WhatsApp Cloud API (Meta direct) is the primary channel for both outbound asks and the volunteer fallback. SMS is a secondary fallback for people without WhatsApp. Deep links from the admin's own phone are the day-one stopgap before any of this exists.

Reasons: the community already lives on WhatsApp; buttons give exact parsing; replies within 24 hours are free; business-initiated utility messages cost well under a cent.

### 7.2 Outbound (admin-initiated) messages

All business-initiated messages must be pre-approved **utility templates**. Each has quick-reply buttons whose payloads carry hidden ids, for example `ask_<askid>_yes`.

Templates planned:

| Template | Variables | Buttons |
|---|---|---|
| `varo_ask` | person name, role, day, time | Yes / No |
| `varo_confirmed` | person name, role, day | (none) |
| `varo_dayof_check` | person name, role, tonight | Still good / Can't make it |
| `varo_redirect` | person name, old role, new role, day | Yes / No |
| `varo_released` | person name, role, day | (none) |
| `varo_thanks` | person name, role | (none) |
| `varo_remind_all` | day, open roles | I'm coming / Not coming / What's free |

Any wording change requires re-approval, so copy should be settled before submission.

### 7.3 Inbound (user-initiated)

A webhook receives button taps, list selections, free text, and delivery and read statuses. A user message opens a 24-hour window in which the app can send free-form text and interactive messages (buttons up to 3 with 20-character titles, lists up to 10 rows).

### 7.4 Parsing

Deterministic, no model call for now:

1. Button or list payload id: exact match, handled directly.
2. Free text: lowercase, strip punctuation, look for one role word (dua, tasbih, ginan, firman, gatpat), one day word (thu, thursday, fri, friday, today, tomorrow, a date), and one verb (yes, no, coming, can't, free, what, my).
3. If the grammar does not resolve, reply with the list menu.

A model call is deliberately deferred. It becomes worth it only if the number later grows into a general "ask the JK admins" bot (prayer times, Chandraat dates, is khane open). That is a possible later extension, not in scope.

### 7.5 Multi-profile households

Every outbound message names the person it is about. Inbound replies to a template are tied to the ask id, so the person is known. For free text from a multi-profile household, the app asks "For whom?" with one button per profile before acting.

### 7.6 What the system never does

- Send anything the admin did not press a button for, except the per-session day-of check.
- Message anyone whose household has not opted in.
- Reveal other people's names, asks or history to a volunteer.

## 8. Admin intelligence

Reviewer feedback: the real value-add is helping the admin think about *whom* to ask. All of this is advisory and shows its reasoning. The admin still picks.

**Good people to ask** (per open slot, top 3). Candidates are people who can do the role, are not away, have not said they are not coming, are not already assigned or asked for this day. Ranking factors, each surfaced as a short reason chip:

- asked for it (volunteer request)
- coming / usually comes on this weekday
- weeks since they last did this role, or "never done X"
- yes-rate words: "usually says yes", "sometimes says yes", "often no reply", "often says no", "not asked much yet" (fewer than 3 asks)
- credit (admin-set nudge)
- no varos in 90 days

**Balance nudge** (per session). Shown only when lopsided: all men, all women, 75% or more one gender, no one under 30 when 3 or more are assigned. Never blocks anything.

**People filters.** Overdue 8+ weeks on a role they can do; Never asked; First-timers waiting; Often no or no reply; Away.

**90-day fairness card.** Total varos, unique people, share done by the top five, share by women, share by under-30s.

**Day-of check toggle** per session.

Known weaknesses for reviewers: the yes-rate heuristic punishes people who were asked at bad times; "overdue" treats all roles equally though some are rarer; there is no notion of role difficulty or of who taught whom. All thresholds (8 weeks, 75%, 90 days) are arbitrary and should become admin settings.

## 9. WhatsApp setup (Meta side)

Prerequisites and steps, roughly an afternoon if a personal Facebook account in good standing exists:

1. Create a Meta Business Portfolio.
2. Create a Meta for Developers app of type Business, attach the WhatsApp product. A test number and temporary token allow messaging 5 verified numbers immediately.
3. Register a real number not already on WhatsApp (prepaid SIM or Twilio number for the verification code). The number then lives in the API, not on a phone.
4. Submit a display name (for example "Varo Aunty") for review. Must not imply it is the official institution.
5. Submit utility templates (section 7.2). Approval is usually minutes to a day.
6. Create a System User and permanent token with messaging and management permissions. Store as a Vercel env var.
7. Point the webhook at a Vercel API route; complete the verify-token handshake; subscribe to `messages`.
8. Add a payment method. Unverified businesses can open roughly 250 business-initiated conversations per day, enough for this pool.
9. Switch app to Live. Requires a privacy policy URL.
10. Record opt-in per household before the first message.

Alternative: Twilio's WhatsApp sender wraps steps 3, 6 and 7 in one console for roughly half a cent per message more. Still needs the Business Portfolio.

## 10. Tech stack (proposed, not built)

- Next.js on Vercel (already hosting the demo). API routes for the webhook and admin actions.
- Postgres (Neon or Vercel Postgres). Small; a few thousand rows a year.
- Auth: signed links with long-lived cookies; WhatsApp OTP template later.
- One scheduled job (Vercel cron) for the day-of check, which reads `session.day_of_check` before sending.
- No model calls in the MVP.

Owner's estimate: MVP in about a day of their own time, plus about a day for WhatsApp wiring. External gating (display name review, template approval, Meta account checks) is the real schedule risk, not code.

## 11. UI and design direction

The demo deliberately avoids the generic "AI-made" look (Inter, indigo-purple gradients, uniform 12px radius cards with soft shadows, three equal cards, icons in tinted circles). Direction is jet-age retro-futurism, fun and warm:

- Cream paper `#FFF3DC`, tangerine `#FF7A1A`, teal `#0E9E8E`, mustard `#F5B82E`, cherry `#E6392E`, avocado `#5C9A2B`, ink `#1D2230`. Dark mode variants exist.
- Righteous for titles only, Nunito for body, Space Mono for label-maker tags.
- Capsule buttons with 2px ink outlines and hard offset shadows; segmented tabs; chrome phone bezel for the volunteer view; halftone dot background.
- Semantic colours kept simple: open = red, in progress = yellow, confirmed = green.
- Micro-interactions: WebAudio blips, haptics where the platform allows, confetti and a CONFIRMED stamp on confirm, a paper plane flying to the Texts tab on send. Reduced-motion is respected. Sound is switchable.

## 12. Open questions

1. Should volunteers be able to see *that* a slot is "in progress" (someone asked) or only open vs full? Demo shows in-progress to the admin only.
2. How should no-shows be recorded: admin taps after the session, or a day-after prompt to the admin?
3. Multiple admins: shared view with an activity log, or one owner plus helpers?
4. Should "credit" be explicit or inferred from declines-for-good-reasons?
5. What happens to history when a person leaves the jamat or a household changes phone numbers?
6. Is a volunteer-visible "my history" (own varos only) motivating or intimidating?

## 13. Out of scope

- Any other jamatkhana, multi-tenant anything.
- Mehmani or food sponsorship (a different meaning of "varo").
- Automated eligibility checking.
- A general-purpose information bot (possible later, see 7.4).
- Native iOS or Android apps (maybe later; web first).
