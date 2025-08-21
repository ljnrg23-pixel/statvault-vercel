// Minimal deterministic engine with base64 state token so GPT Voice Mode never has to speak numbers.
// Deploy anywhere (Vercel/Render/Fly). No DB needed; state is round-tripped as state_b64.

import express from "express";
import bodyParser from "body-parser";

const app = express();
app.use(bodyParser.json());

// ---- Game data (same as game_v2 but trimmed for server use) ----
const GAME = {
  startDate: "1994-04-04",
  rng: { a: 1664525, c: 1013904223, mod: 2 ** 32, seedDefault: 987654321 },
  coreStats: ["math","reading","science","art","athletics","aesthetics","fun"],
  mechanics: {
    weekdayPlanGain: 1,
    weekendFreeGain: 5,
    walkHome: { dailyTriggerChance: 0.25, selectionMode: "sequence", convoPlayerTurns: 3 }
  },
  calendarEvents: [
    { date:"1994-04-04", id:"opening_day" },
    { date:"1994-05-02", date_to:"1994-05-08", id:"golden_week" },
    { date:"1994-05-28", id:"athletics_festival_day1" },
    { date:"1994-05-29", id:"athletics_festival_day2" },
    { date:"1994-06-20", id:"club_festival" },
    { date:"1994-09-09", id:"club_meeting_1" },
    { date:"1994-09-26", date_to:"1994-10-02", id:"school_trip" },
    { date:"1994-10-31", id:"halloween" },
    { date:"1994-11-25", id:"club_meeting_2" },
    { date:"1994-12-24", id:"xmas_party" },
    { date:"1995-01-01", id:"new_year" },
    { date:"1995-02-14", id:"valentines" },
    { date:"1995-02-25", date_to:"1995-02-26", id:"club_meeting_3" },
    { date:"1995-03-13", id:"white_day" },
    { date:"1995-03-14", date_to:"1995-03-15", id:"finals" },
    { date:"1995-03-17", id:"ending_day" }
  ],
  dateLocations: ["Movies","Amusement Park","Local Park","Karaoke","Art Museum","Aquarium","Sporting Event","Library","Coffee","Hike"],
  locationSynonyms: {
    "Movies":["movie theater","cinema","drive-in movie","drive-in theater","film"],
    "Coffee":["cafe","coffee shop","latte place"],
    "Library":["book stacks","reading room","public library"],
    "Sporting Event":["stadium","ball game","sports arena","gym"],
    "Art Museum":["museum","gallery","science museum"],
    "Hike":["trail","mountain walk","beach","seaside"],
    "Local Park":["park","riverside park","playground"]
  },
  girls: {
    shiori:{ yesWalk:20, yesDate:20, unlock:{type:"event", id:"opening_day"}, prefs:["Movies","Amusement Park","Local Park","Art Museum","Coffee"] },
    hikaru:{ yesWalk:25, yesDate:25, unlock:{type:"post_dates",target:"shiori",min_dates:2}, prefs:["Movies","Amusement Park","Local Park","Art Museum","Coffee"] },
    kimiko:{ yesWalk:100, yesDate:100, unlock:{type:"thresholds",all_core_stats_at_least:5}, prefs:["Movies","Amusement Park","Local Park","Art Museum","Coffee"] },
    aiko:{ yesWalk:50, yesDate:50, unlock:{type:"stat_reach",stat:"math",min:50}, prefs:["Movies","Amusement Park","Local Park","Art Museum","Coffee"] },
    yumi:{ yesWalk:40, yesDate:40, unlock:{type:"stat_reach",stat:"reading",min:50}, prefs:["Library","Coffee","Local Park","Art Museum","Movies"] },
    miyuki:{ yesWalk:50, yesDate:50, unlock:{type:"stat_reach",stat:"science",min:50}, prefs:["Art Museum","Local Park","Aquarium","Coffee","Amusement Park"] },
    emiko:{ yesWalk:40, yesDate:40, unlock:{type:"stat_reach",stat:"art",min:50}, prefs:["Art Museum","Local Park","Coffee","Movies","Amusement Park"] },
    kaori:{ yesWalk:60, yesDate:60, unlock:{type:"stat_reach",stat:"athletics",min:50}, prefs:["Sporting Event","Amusement Park","Local Park","Hike","Coffee"] },
    sakura:{ yesWalk:50, yesDate:50, unlock:{type:"stat_reach",stat:"aesthetics",min:50}, prefs:["Art Museum","Coffee","Amusement Park","Local Park","Movies"] },
    yuki:{ yesWalk:70, yesDate:70, unlock:{type:"stat_reach",stat:"fun",min:50}, prefs:["Amusement Park","Karaoke","Local Park","Movies","Coffee"] }
  }
};

// ---- State helpers ----
function encodeState(s){ return Buffer.from(JSON.stringify(s)).toString("base64"); }
function decodeState(b64){
  if(!b64) return null;
  try { return JSON.parse(Buffer.from(b64, "base64").toString("utf8")); }
  catch { return null; }
}
function startState(){
  const stats = {}; for(const k of GAME.coreStats) stats[k]=0;
  return {
    date: GAME.startDate,
    seed: GAME.rng.seedDefault,
    weekPlan: null,
    core: stats,
    girls: Object.fromEntries(Object.keys(GAME.girls).map(id => [id, {unlocked:false, phone:false, walk_home:0, preferred_date:0, dates:0}])),
    rr:{queue:[], index:0},
    walkChat: null,  // {girlId, turn:0..3}
  };
}
function weekdayName(dateStr){
  const d = new Date(dateStr+"T00:00:00Z");
  return ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][d.getUTCDay()];
}
function plusDays(dateStr, n){
  const d = new Date(dateStr+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+n);
  return d.toISOString().slice(0,10);
}
function inRange(dateStr, ev){ // supports date_to
  if(ev.date_to){
    return dateStr >= ev.date && dateStr <= ev.date_to;
  }
  return dateStr === ev.date;
}
function todayEvent(state){
  return GAME.calendarEvents.find(ev => inRange(state.date, ev)) || null;
}
function lcgNext(state){
  const {a,c,mod} = GAME.rng;
  state.seed = (state.seed * a + c) % mod;
  return state.seed / mod;
}
function unlockCheck(state){
  for(const [id,g] of Object.entries(GAME.girls)){
    if(state.girls[id].unlocked) continue;
    const u = g.unlock;
    if(u.type === "event"){
      if(GAME.calendarEvents.some(ev => ev.id===u.id) && todayEvent(state)?.id===u.id){
        state.girls[id].unlocked=true; state.girls[id].phone=true; // scripted intro gives phone
        if(!state.rr.queue.includes(id)) state.rr.queue.push(id);
      }
    }else if(u.type === "thresholds"){
      const ok = GAME.coreStats.every(k => state.core[k] >= (u.all_core_stats_at_least||0));
      if(ok){ state.girls[id].unlocked=true; if(!state.rr.queue.includes(id)) state.rr.queue.push(id); }
    }else if(u.type === "stat_reach"){
      if(state.core[u.stat] >= u.min){ state.girls[id].unlocked=true; if(!state.rr.queue.includes(id)) state.rr.queue.push(id); }
    }else if(u.type === "post_dates"){
      const tgt = u.target;
      if(state.girls[tgt]?.dates >= (u.min_dates||0)){ state.girls[id].unlocked=true; if(!state.rr.queue.includes(id)) state.rr.queue.push(id); }
    }
  }
}
function pickGirl(state){
  const unlocked = Object.keys(state.girls).filter(id => state.girls[id].unlocked);
  if(unlocked.length===0) return null;
  if(GAME.mechanics.walkHome.selectionMode==="random"){
    const idx = Math.floor(lcgNext(state) * unlocked.length);
    return unlocked[idx];
  }else{
    // sequence round-robin over queue
    if(state.rr.queue.length===0) state.rr.queue = unlocked.slice();
    const id = state.rr.queue[state.rr.index % state.rr.queue.length];
    state.rr.index = (state.rr.index + 1) % state.rr.queue.length;
    return id;
  }
}

// ---- /sync ----
app.post("/sync", (req,res)=>{
  let st = decodeState(req.body?.state_b64);
  if(!st) st = startState();

  const weekday = weekdayName(st.date);
  const ev = todayEvent(st);
  // Event-based unlocks
  if(ev) unlockCheck(st);

  const cues = {
    date: st.date,
    weekday,
    event: ev ? ev.id : null,
    needs_week_plan: (weekday==="Monday" && !st.weekPlan) ? true : false,
    weekend_choice_needed: (weekday==="Saturday" || weekday==="Sunday") ? true : false,
    note: ev ? `Event today: ${ev.id}` : "No special event today."
  };
  res.json({ state_b64: encodeState(st), cues });
});

// ---- /act ----
app.post("/act", (req,res)=>{
  let st = decodeState(req.body?.state_b64);
  if(!st) st = startState();
  const type = req.body?.type;
  const p = req.body?.payload || {};
  const weekday = weekdayName(st.date);
  let result = {};

  // Helper to advance to next day
  function endDay(){
    st.walkChat = null;
    st.date = plusDays(st.date, 1);
    result.ended = true;
    result.next_date = st.date;
    result.next_weekday = weekdayName(st.date);
  }

  if(type==="set_week_plan"){
    if(weekday!=="Monday"){ result.error="Not Monday"; }
    else if(!GAME.coreStats.includes(p.stat)){ result.error="Invalid stat"; }
    else { st.weekPlan = p.stat; result.ok=true; }
  }
  else if(type==="train_weekday"){
    if(["Monday","Tuesday","Wednesday","Thursday","Friday"].includes(weekday)){
      if(!st.weekPlan) { result.error="No weekly plan set"; }
      else { st.core[st.weekPlan] += GAME.mechanics.weekdayPlanGain; result.ok=true; }
    } else { result.error="Not a weekday"; }
  }
  else if(type==="train_weekend"){
    if(weekday==="Saturday" or weekday==="Sunday"){
      if(!GAME.coreStats.includes(p.stat)){ result.error="Invalid stat"; }
      else { st.core[p.stat] += GAME.mechanics.weekendFreeGain; result.ok=true; }
    } else { result.error="Not a weekend"; }
  }
  else if(type==="roll_after_school"){
    if(["Monday","Tuesday","Wednesday","Thursday","Friday"].includes(weekday)){
      const r = lcgNext(st);
      if(r < GAME.mechanics.walkHome.dailyTriggerChance){
        const gid = pickGirl(st);
        if(gid){
          result.outcome = "girl_waiting";
          result.girl_id = gid;
        } else {
          result.outcome = "none";
          endDay();
        }
      } else {
        result.outcome = "none";
        endDay();
      }
    } else {
      result.error="After school only on weekdays";
    }
  }
  else if(type==="ask_walk_home"){
    const gid = p.girl_id;
    if(!gid || !st.girls[gid]?.unlocked){ result.error="Girl not available"; }
    else if(p.answer!=="yes"){
      result.outcome="declined_by_player"; endDay();
    } else {
      const chance = (GAME.girls[gid].yesWalk||0)/100;
      const r = lcgNext(st);
      if(r < chance){
        st.walkChat = { girlId: gid, turn: 0 };
        result.outcome="accepted";
      } else {
        result.outcome="declined_by_girl"; endDay();
      }
    }
  }
  else if(type==="walk_chat"){
    const chat = st.walkChat;
    if(!chat){ result.error="No active walk chat"; }
    else {
      chat.turn += 1;
      result.npc_line = "(engine placeholder) She replies in character based on context.";
      result.turn = chat.turn;
      if(chat.turn >= GAME.mechanics.walkHome.convoPlayerTurns){
        // finish
        st.girls[chat.girlId].walk_home += 1;
        st.walkChat = null;
        result.finished = true;
        endDay();
      } else {
        result.finished = false;
      }
    }
  }
  else if(type==="stats"){
    result.stats = st.core;
  }
  else if(type==="advance_day"){
    endDay();
  }
  else {
    result.error = "Unknown action type";
  }

  // After any action, check stat-based unlocks
  unlockCheck(st);

  res.json({ state_b64: encodeState(st), result });
});

app.get("/schema", (req,res)=>{
  res.json({
    core_stats: GAME.coreStats,
    girls: GAME.girls,
    date_locations: GAME.dateLocations,
    location_synonyms: GAME.locationSynonyms
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=>{
  console.log("StatVault listening on", PORT);
});