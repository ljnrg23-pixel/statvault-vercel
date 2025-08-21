StatVault DatingSim Engine — Guaranteed stats without speaking numbers
====================================================================

What this is
------------
A tiny REST API your Custom GPT can call (via an Action) to **track stats and run the strict daily loop** off-chat.
Because state is a **base64 token** the GPT passes silently to the Action, **Voice Mode** never has to read numbers.

Endpoints
---------
- POST /sync  → initialize or load day; returns {state_b64, cues}
- POST /act   → perform actions (set_week_plan, train_weekday, train_weekend, roll_after_school, ask_walk_home, walk_chat, stats, advance_day)
- GET  /schema→ static schema info (girls, stats, locations)

Quick deploy (Vercel)
---------------------
1) Create a new Vercel project (Node 18 or later).
2) Add these files:
   - `server.js` (this file)
   - `package.json`:
     {
       "name": "statvault",
       "type": "module",
       "dependencies": { "express": "^4.19.2", "body-parser": "^1.20.2" },
       "scripts": { "start": "node server.js" }
     }
3) Set "Build Command": `npm i`
4) Set "Start Command": `npm start`
5) Deploy → copy the URL (e.g., https://statvault.vercel.app)

Wire it into your Custom GPT
----------------------------
1) In GPT Builder → Actions → "Import from URL or file" → upload `openapi.yaml`.
2) Replace `https://YOUR_DEPLOYMENT_URL` with your deployed URL and save.
3) In your GPT **Instructions**, add:
   - Always call `/sync` first; use `cues` to narrate morning/event and ask for weekly/weekend choices only when needed.
   - Use `/act` in this order:
     • Monday: `set_week_plan {stat}`, then `train_weekday` → narrate and later `roll_after_school`.
     • Tue–Fri: `train_weekday` → then `roll_after_school`.
     • Sat/Sun: `train_weekend {stat}` → end the day (no roll) unless you want to add weekend events.
     • If `roll_after_school` → `girl_waiting`, ask the player “Ask her to walk home?”
       - If yes: `ask_walk_home {girl_id}`. If accepted: after each player line call `walk_chat` (3 times). The endpoint replies; YOU write the NPC’s real dialogue.
       - If no or declined: end the day.
   - Never print `state_b64`. Keep it in memory and pass it back each call.
   - Only speak stats if the player says “stats” → call `/act type=stats` and summarize briefly.

Notes
-----
- The engine includes deterministic RNG and all unlock checks. You can expand girls or events in the constants.
- If you want persistence across devices without a token, add a DB and map save slots to user ids—but the base64 token is usually enough.