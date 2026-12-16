// Bushby Smart Homes: Alerts & automations page.
// One standard page for every home. "Alerts" and "Automations" list the standard choices, showing only the ones
// this home's sensors and devices support. Each has one switch and its own settings; the customer controls all of
// it. "All" lists every automation in the home (switch on/off, run now, delete). The heating schedule stays on the
// Climate page; the Automations tab links to it.
// Standard choices are saved as normal Home Assistant automations with ids "bushby_std_<key>" (or
// "bushby_std_<key>__<n>" where a home can have several, like a light on with movement per room). Their settings
// are kept inside the automation (variables.bushby), so the page reads them back to edit.
// Alerts go to the Bushby app phones by default (notify.mobile_app_bushby_*), else every phone with the Home Assistant app.
// Colours: Huso (14 Dec 2026; was the Bushby light scheme: navy #13294B, amber #F2B33D, navy #0F1B2D on a light background).
// Uses the signed-in person's own Home Assistant connection; saving or deleting needs an admin login.
const B = window.__bushby;
const hass = () => B.hass();
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nameOf = (id) => { const s = hass().states[id]; return (s && s.attributes.friendly_name) || id; };
const dc = (id) => String((hass().states[id] || {}).attributes?.device_class || "");
const ents = (pred) => Object.keys(hass().states).filter(pred).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
const homeName = () => (hass().config && hass().config.location_name) || window.__bushbyTitle || "Home";
const ago = (iso) => {
  if (!iso) return "Never run";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "Ran just now";
  if (m < 60) return `Ran ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Ran ${h} h ago`;
  const d = new Date(iso);
  return "Ran " + d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + d.toTimeString().slice(0, 5);
};

// ---------- phones ----------
let phoneCache = null;
const phoneLabel = (s) => {
  if (!s.startsWith("mobile_app_bushby_")) return s.replace(/^mobile_app_/, "").replace(/_/g, " ").toUpperCase() + " (Home Assistant app)";
  const [who, ...rest] = s.replace(/^mobile_app_bushby_/, "").split("_"), kit = rest.join(" "), name = who.replace(/^./, (c) => c.toUpperCase());
  if (!kit) return name;
  return `${name}${/s$/i.test(name) ? "'" : "'s"} ${/^phone$/.test(kit) ? "phone" : /^tb\d|tab|ipad|^sm [tx]/i.test(kit) ? "tablet" : `phone (${kit.toUpperCase()})`}`;
};

async function phones() {
  if (phoneCache) return phoneCache;
  let svc = hass().services;
  if (!svc || !svc.notify) { try { svc = await hass().callWS({ type: "get_services" }); } catch (e) { svc = {}; } }
  const list = Object.keys((svc && svc.notify) || {}).filter((s) => s.startsWith("mobile_app_"));
  phoneCache = list.map((s) => ({ id: s, label: phoneLabel(s), bushby: s.startsWith("mobile_app_bushby_") }));
  return phoneCache;
}
const defaultPhones = (list) => { const b = list.filter((p) => p.bushby); return (b.length ? b : list).map((p) => p.id); };

// ---------- what the home has ----------
const isDomain = (...d) => (id) => d.includes(id.split(".")[0]);
const reg = (id) => (hass().entities || {})[id] || {};
const visible = (id) => { const r = reg(id); return !(r.hidden || r.hidden_by || r.entity_category); };
const isGroup = (id) => Array.isArray((hass().states[id] || {}).attributes?.entity_id);
const NOT_ROOM = /processor|cpu|\bpi\b|printer|nozzle|\bbed\b|(?:^|[^a-z])spa(?![a-z])|hot tub|outdoor|outside|fridge|freezer|chip|device temp|gateway|router|weather/i;
const room = (id) => visible(id) && !NOT_ROOM.test(nameOf(id) + " " + id);
const notHidden = (id) => { const r = reg(id); return !(r.hidden || r.hidden_by); };
const bs = (...cls) => (id) => isDomain("binary_sensor")(id) && cls.includes(dc(id)) && room(id);
const sn = (...cls) => (id) => isDomain("sensor")(id) && cls.includes(dc(id)) && room(id);
// Same rules as Quick access: no setting switches (dishwasher options, LEDs), nothing that must stay on (Pi, router).
const SETTING = /dishwasher|washer|dryer|oven|hob|fridge|freezer|half load|hygiene|intensive|silence|vario|child lock|do not disturb|led indicator|power.?on behaviou?r|alarm enabled|display|camera|mode control|filter cycle/i;
const KEEP_ON = /\b(pi|hub|router|server|modem|nas|fridge|freezer|boiler)\b/i;
const LAMPISH = /lamp|light|lys|lampe/i;
const isPlug = (id) => isDomain("switch")(id) && visible(id) && !isGroup(id) && ["outlet", "switch", ""].includes(dc(id)) && !SETTING.test(nameOf(id)) && !KEEP_ON.test(nameOf(id));
const LIGHTS = (id) => (isDomain("light")(id) && visible(id) && !isGroup(id) && !/printer|chamber/i.test(nameOf(id))) || (isPlug(id) && LAMPISH.test(nameOf(id)));
const PLUGS = isPlug;
const LIGHTS_PLUGS = (id) => LIGHTS(id) || PLUGS(id);
// Not garage doors or gates: nobody should find one opened by itself.
const EXTRA = (id) => visible(id) && !isGroup(id) && (isDomain("fan", "humidifier", "vacuum", "lock")(id) || (isDomain("cover")(id) && !["garage", "gate", "door"].includes(dc(id)) && !/garage|gate/i.test(nameOf(id))) || (isDomain("media_player")(id) && dc(id) === "tv" && !/\bcast\b/i.test(nameOf(id))));
const THINGS = (id) => LIGHTS_PLUGS(id) || EXTRA(id);
const thingHint = (id) => ({ cover: " (opens and closes)", vacuum: " (cleans)", lock: " (locks, never unlocks)" }[id.split(".")[0]] || "");
const MOTION = bs("motion", "occupancy", "presence");
const DOORS = bs("door", "window", "opening", "garage_door");
const WINDOWS = bs("window", "door", "opening");
const LEAKS = bs("moisture");
const SMOKE = bs("smoke", "carbon_monoxide", "gas");
const TEMP = sn("temperature");
const HUM = sn("humidity");
const CO2 = sn("carbon_dioxide");
const POWER = sn("power");
// battery sensors are usually in the diagnostic category, so they are not filtered on category
const BATT = (id) => isDomain("sensor")(id) && dc(id) === "battery" && notHidden(id) && !NOT_ROOM.test(nameOf(id) + " " + id) && !/_battery_level$/.test(id) && !/phone|tablet|\btb\d|\bsm-|pixel|iphone|ipad|bushby/i.test(nameOf(id) + " " + id);
const WATCH = (id) => bs("door", "window", "opening", "moisture", "smoke", "carbon_monoxide", "gas", "motion", "occupancy", "presence")(id)
  || sn("temperature", "humidity", "carbon_dioxide")(id) || (isDomain("climate")(id) && visible(id));
const WATCH_DEF = (id) => !["motion", "occupancy", "presence"].includes(dc(id)); // motion sensors only talk when they see someone
const CLIM = (id) => isDomain("climate")(id) && room(id);
// the hub's own processor temperature (System Monitor), for the optional "Hub running hot" alert (10 Dec 2026)
const HUBTEMP = (id) => isDomain("sensor")(id) && /processor_temperature/.test(id);
const COLDSRC = (id) => TEMP(id) || CLIM(id);
const has = (p) => () => ents(p).length > 0;
const people = () => !!hass().states["zone.home"];

// ---------- building blocks ----------
const mins = (n) => ({ hours: Math.floor(n / 60), minutes: n % 60, seconds: 0 });
// On and off in each kind of device's own words. A lock is only ever locked.
const OWN = { cover: ["cover.open_cover", "cover.close_cover"], vacuum: ["vacuum.start", "vacuum.return_to_base"], lock: ["lock.lock", null] };
const turn = (on, ids) => {
  const by = {}; for (const id of ids) { const d = String(id).split(".")[0], k = OWN[d] ? d : ""; (by[k] = by[k] || []).push(id); }
  const acts = Object.keys(by).map((k) => { const a = k ? OWN[k][on ? 0 : 1] : on ? "homeassistant.turn_on" : "homeassistant.turn_off"; return a && { action: a, target: { entity_id: by[k] } }; }).filter(Boolean);
  return acts.length === 1 ? acts[0] : { sequence: acts };
};
// "switch on Hall lamp and open Kitchen blind"
const doing = (on, ids) => {
  const g = {}; for (const id of ids) { const d = id.split(".")[0], w = d === "cover" ? (on ? "open" : "close") : d === "vacuum" ? (on ? "start" : "send home") : d === "lock" ? (on ? "lock" : "") : on ? "switch on" : "switch off"; if (w) (g[w] = g[w] || []).push(id); }
  return Object.keys(g).map((w) => w + " " + joined(g[w])).join(", ").replace(/, ([^,]*)$/, " and $1") || "do nothing (Huso never unlocks)";
};
const tell = (f, title, message, tag, urgent) => (f.phones || []).map((p) => ({
  action: "notify." + p, continue_on_error: true,
  data: { title: homeName() + ": " + title, message, data: Object.assign({ tag }, urgent ? { priority: "high", ttl: 0 } : {}) },
}));
const DAYS = { "Every day": null, Weekdays: ["mon", "tue", "wed", "thu", "fri"], Weekends: ["sat", "sun"], "Fridays to Sundays": ["fri", "sat", "sun"] };
// ---------- after a hub restart (16 Dec 2026) ----------
// A restart (every update is one) forgets waits, hold times and temporary scenes, and a trigger doesn't fire for something
// that was already true. So each choice also runs once when Home Assistant starts (trigger id "start"), looks at how things
// are, and finishes the job or says what is still wrong. Only START is added to the triggers: upgradeOld() relies on that.
const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const START = { trigger: "homeassistant", event: "start", id: "start" };
const tpl = (t) => ({ condition: "template", value_template: "{{ " + t + " }}" });
// Ends the whole run. A plain condition inside an "if" only ends that part, and the alert after it would still be sent.
const only = (t) => ({ if: [tpl(`not (${t})`)], then: [{ stop: "Nothing to do after the restart" }] });
const onStart = (start, normal) => [{ choose: [{ conditions: [{ condition: "trigger", id: "start" }], sequence: start }], default: normal }];
// A sensor dropping out and coming back re-arms a numeric_state trigger, so skip runs that start from unavailable
// (a start has no from_state: there the actions look for themselves).
const realOrStart = [tpl("trigger.id == 'start' or (trigger.from_state is not none and trigger.from_state.state not in ['unavailable', 'unknown'])")];
// Zigbee devices can take a few minutes to report after a start
const settled = (ids) => ({ wait_template: `{{ ${JSON.stringify(ids)} | reject('has_value') | list | count == 0 }}`, timeout: "00:10:00", continue_on_timeout: true });
const BEGAN = { variables: { began: "{{ now().isoformat() }}" } };
const sinceStart = "states[repeat.item].last_changed <= as_datetime(began)"; // anything that changes later has its own trigger
const each = (ids, test, then) => ({ repeat: { for_each: ids, sequence: [{ if: [tpl(test)], then }] } });
const itemName = "{{ state_attr(repeat.item, 'friendly_name') or repeat.item }}";
// The newest switching time that has passed, if this automation hasn't run since: "on", "off" or "" (nothing missed).
// moments: [id, template for that time today, days]. limit: hours after which it is too late to catch up (0 = never too late).
const missed = (moments, late, limit) => `{% set ns = namespace(t=0, w='') %}` +
  moments.map(([id, at, days]) => `{% set days = ${JSON.stringify(days || WEEK)} %}{% set at = ${at} %}{% if at is not none %}{% for back in [0, 1] %}{% set t = at - timedelta(days=back) %}{% if t <= now() and ${JSON.stringify(WEEK)}[t.weekday()] in days and as_timestamp(t) > ns.t %}{% set ns.t = as_timestamp(t) %}{% set ns.w = '${id}' %}{% endif %}{% endfor %}{% endif %}`).join("") +
  `{% set last = as_timestamp(this.attributes.last_triggered, 0) if this is defined and this and this.attributes.last_triggered else 0 %}` +
  `{% set limit = ${JSON.stringify(limit)}[ns.w] if ns.w else 0 %}{{ ns.w if ns.w and last > 0 and last < ns.t - ${late} and (limit == 0 or as_timestamp(now()) - ns.t < limit * 3600) else '' }}`;
const clock = (t) => `today_at('${t}')`;
// The chosen days are the days it comes on. If it goes off after midnight, that is the day after.
const dayAfter = (d, on, off) => (DAYS[d] ? (off < on ? DAYS[d].map((x) => WEEK[(WEEK.indexOf(x) + 1) % 7]) : DAYS[d]) : null);
const dayOrMissed = (d, offDays) => [{ condition: "or", conditions: [
  { condition: "and", conditions: [tpl(offDays ? "trigger.id not in ['start', 'off']" : "trigger.id != 'start'"), ...dayCond(d)] },
  ...(offDays ? [{ condition: "and", conditions: [{ condition: "trigger", id: "off" }, { condition: "time", weekday: offDays }] }] : []),
  tpl("trigger.id == 'start' and missed != ''")] }];
const isOn = [tpl("trigger.id == 'on' or (trigger.id == 'start' and missed == 'on')")];
const waitIfStart = (ids) => ({ if: [{ condition: "trigger", id: "start" }], then: [settled(ids)] });
const dayCond = (d) => (DAYS[d] ? [{ condition: "time", weekday: DAYS[d] }] : []);
// ---------- only when somebody is in or out, pausing, what really happened, and "how often would this have been" (Matt, 16 Dec 2026) ----------
// Homes go by the people signed in on their phones. Holiday lets go by the Guests staying switch: there the question is
// whether guests are in, not where the owner's phone is.
const hasPeople = () => !isLet() && Object.keys(hass().states).some((id) => id.startsWith("person.") && ((hass().states[id].attributes || {}).device_trackers || []).length);
const GUESTS = "input_boolean.guests_staying";
const WHO = {
  any: { label: "Any time", say: "" },
  home: { label: "Someone's home", say: "while someone is home", end: "when everyone's out", is: { condition: "numeric_state", entity_id: "zone.home", above: 0 }, on: { trigger: "numeric_state", entity_id: "zone.home", above: 0 }, off: { trigger: "numeric_state", entity_id: "zone.home", below: 1 }, src: "zone.home", yes: (s) => +s > 0 },
  away: { label: "Everyone's out", say: "while everyone is out", end: "when someone's back", is: { condition: "numeric_state", entity_id: "zone.home", below: 1 }, on: { trigger: "numeric_state", entity_id: "zone.home", below: 1 }, off: { trigger: "numeric_state", entity_id: "zone.home", above: 0 }, src: "zone.home", yes: (s) => +s === 0 },
  guests: { label: "Guests staying", say: "while guests are staying", end: "when the guests leave", is: { condition: "state", entity_id: GUESTS, state: "on" }, on: { trigger: "state", entity_id: GUESTS, to: "on" }, off: { trigger: "state", entity_id: GUESTS, to: "off" }, src: GUESTS, yes: (s) => s === "on" },
  empty: { label: "Empty", say: "while it's empty", end: "when guests arrive", is: { condition: "state", entity_id: GUESTS, state: "off" }, on: { trigger: "state", entity_id: GUESTS, to: "off" }, off: { trigger: "state", entity_id: GUESTS, to: "on" }, src: GUESTS, yes: (s) => s === "off" },
};
const whoOf = (f) => (f.who && f.who !== "any" && WHO[f.who]) || null;
const whoField = { id: "who", label: "Only when", type: "select", options: Object.keys(WHO), labels: (k) => WHO[k].label, show: (k) => k === "any" || (isLet() ? k === "guests" || k === "empty" : k === "home" || k === "away"), def: "any", needs: () => isLet() || hasPeople(), optional: true };
// Two minutes, so a phone whose location jumps about for a moment doesn't set things off.
const whoTrig = (f, id) => { const w = whoOf(f); return w ? [{ ...w[id === "who" ? "on" : "off"], for: mins(2), id }] : []; };
const whoIs = (f) => { const w = whoOf(f); return w ? [w.is] : []; };
const onlyWhen = (f) => (f.from && f.to ? `, between ${f.from} and ${f.to}` : "") + (whoOf(f) ? (f.from && f.to ? " " : ", ") + whoOf(f).say : "");
const CAPS = { "No limit": 0, "30 minutes": 30, "1 hour": 60, "2 hours": 120, "4 hours": 240, "8 hours": 480, "12 hours": 720 };
const capField = { id: "cap", label: "Switch off after at most", type: "select", options: Object.keys(CAPS), def: "No limit", optional: true };
const capOf = (f) => (f.act === "Switch on" && CAPS[f.cap]) || 0;

const phonesF = { id: "phones", label: "Send the alert to", type: "phones" };
const offset = (o) => { const a = Math.abs(+o); return (+o < 0 ? "-" : "") + `${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}:00`; };

// ---------- "Custom automation": when a sensor does something, switch lights or plugs (16 Dec 2026) ----------
const READING = (id) => HUM(id) || TEMP(id) || CO2(id) || POWER(id);
const ONOFF = (id) => DOORS(id) || MOTION(id) || LEAKS(id);
const CUSTOM_SENSOR = (id) => READING(id) || ONOFF(id);
// Per kind of reading: unit, allowed range, number step, smallest gap between the two levels, and the starting levels.
const SCALE = {
  humidity: { group: "Humidity", unit: "%", min: 0, max: 100, step: 1, gap: 2, above: [60, 55], below: [40, 45] },
  temperature: { group: "Temperature", unit: "°C", min: -20, max: 50, step: 0.5, gap: 0.5, above: [25, 23], below: [17, 19] },
  carbon_dioxide: { group: "Air quality (CO₂)", unit: "ppm", min: 400, max: 5000, step: 50, gap: 50, above: [1000, 800], below: [600, 700] },
  power: { group: "Power", unit: "W", min: 0, max: 4000, step: 1, gap: 1, above: [10, 5], below: [5, 10] },
};
const scaleOf = (id) => SCALE[dc(id)] || null;
const unitOf = (id) => (hass().states[id] || {}).attributes?.unit_of_measurement || (scaleOf(id) || {}).unit || "";
const sensorGroup = (id) => (scaleOf(id) ? scaleOf(id).group : DOORS(id) ? "Doors and windows" : MOTION(id) ? "Movement" : "Leaks");
const WHEN = (id) => (scaleOf(id) ? { above: "Goes above", below: "Drops below" } : DOORS(id) ? { on: "Opens", off: "Closes" } : MOTION(id) ? { on: "Sees movement", off: "Stops seeing movement" } : { on: "Gets wet", off: "Is dry again" });
const isLevel = (f) => f.when === "above" || f.when === "below";
const withUnit = (n, id) => `${n}${unitOf(id) === "%" ? "%" : " " + unitOf(id)}`;
const joined = (ids) => ids.map(nameOf).join(", ").replace(/, ([^,]*)$/, " and $1");
// What's wrong with these choices, in plain words, or "".
function customProblem(f) {
  if (!f.sensor) return "Pick a sensor.";
  if (isLevel(f)) {
    const c = scaleOf(f.sensor), u = unitOf(f.sensor);
    if (!c) return "Pick what the sensor should do.";
    if (f.level === "" || isNaN(+f.level) || +f.level < c.min || +f.level > c.max) return `Level: choose between ${c.min} and ${c.max} ${u}.`;
    if (f.back) {
      if (f.backlevel === "" || isNaN(+f.backlevel) || +f.backlevel < c.min || +f.backlevel > c.max) return `Switch back level: choose between ${c.min} and ${c.max} ${u}.`;
      if (f.when === "above" && +f.backlevel > +f.level - c.gap) return `The switch back level must be at least ${withUnit(c.gap, f.sensor)} lower than ${withUnit(+f.level, f.sensor)}, or it would keep switching on and off.`;
      if (f.when === "below" && +f.backlevel < +f.level + c.gap) return `The switch back level must be at least ${withUnit(c.gap, f.sensor)} higher than ${withUnit(+f.level, f.sensor)}, or it would keep switching on and off.`;
    }
  }
  if (!!f.from !== !!f.to) return "Fill in both times, or leave both empty.";
  if (f.from && f.from === f.to) return "The two times can't be the same.";
  return "";
}
// A choice that works but probably isn't what was meant.
function customHint(f) {
  const what = [f.name, ...(f.devices || []).map(nameOf)].join(" ");
  const runsWhen = f.act === "Switch on" ? f.when : f.when === "above" ? "below" : f.when === "below" ? "above" : "";
  if (dc(f.sensor) !== "humidity") return "";
  if (/de-?humidif/i.test(what)) return runsWhen === "below" ? "Check this: a dehumidifier dries the air, so it normally runs when humidity goes above a level. Here it would run when the air is already dry." : "";
  if (/humidif/i.test(what)) return runsWhen === "above" ? "Check this: a humidifier adds moisture, so it normally runs when humidity drops below a level. Here it would run when the air is already damp." : "";
  return "";
}
function customSummary(f) {
  const n = +f.mins, on = f.act === "Switch on", secs = f.devices && f.devices.length ? doing(on, f.devices) : `switch ${on ? "on" : "off"} what you pick below`;
  const verb = (WHEN(f.sensor)[f.when] || "").toLowerCase();
  let t = `When ${sayName(f.sensor)} ${verb}${isLevel(f) ? " " + withUnit(f.level === "" ? "…" : +f.level, f.sensor) : ""}${n ? ` for ${n} min` : ""}${onlyWhen(f)}, ${secs}.`;
  if (f.back) t += isLevel(f) ? ` Switch ${on ? "off" : "on"} again ${f.when === "above" ? "below" : "above"} ${withUnit(f.backlevel === "" ? "…" : +f.backlevel, f.sensor)}${n ? ` for ${n} min` : ""}${whoOf(f) ? ", or " + whoOf(f).end : ""}.` : ` Switch ${on ? "off" : "on"} again ${+f.backmins ? +f.backmins + " min after it" : "when it"} ${(WHEN(f.sensor)[f.when === "on" ? "off" : "on"] || "").toLowerCase()}${whoOf(f) ? ", or " + whoOf(f).end : ""}.`;
  if (capOf(f)) t += ` Never on for more than ${f.cap}, whoever switched it on.`;
  return t;
}
// The actions look at the sensor's level now, not at what started the run, so saving, "Run now" and a hub restart all end up right.
function customBuild(f) {
  const on = f.act === "Switch on", level = isLevel(f), hold = (n) => (+n > 0 ? { for: mins(+n) } : {});
  const other = { above: "below", below: "above", on: "off", off: "on" }[f.when];
  const hours = f.from && f.to ? [{ condition: "time", after: f.from + ":00", before: f.to + ":00" }] : [], win = [...hours, ...whoIs(f)];
  const reached = level ? { condition: "numeric_state", entity_id: f.sensor, [f.when]: +f.level } : { condition: "state", entity_id: f.sensor, state: f.when };
  const over = level ? { condition: "numeric_state", entity_id: f.sensor, [other]: +f.backlevel } : { condition: "state", entity_id: f.sensor, state: other };
  const by = (...ids) => ({ condition: "trigger", id: ids });
  const triggers = [
    level ? { trigger: "numeric_state", entity_id: f.sensor, [f.when]: +f.level, ...hold(f.mins), id: "reached" } : { trigger: "state", entity_id: f.sensor, to: f.when, ...hold(f.mins), id: "reached" },
    { trigger: "homeassistant", event: "start", id: "start" },
  ];
  const choose = [];
  if (hours.length) triggers.push({ trigger: "time", at: f.from + ":00", id: "from" });
  triggers.push(...whoTrig(f, "who"));
  // However it was switched on. Starts again after a hub restart, so it can only ever run a little longer, never for good.
  if (capOf(f)) { triggers.push({ trigger: "state", entity_id: f.devices, to: "on", for: mins(capOf(f)), id: "cap" }); choose.push({ conditions: [by("cap")], sequence: [turn(false, ["{{ trigger.entity_id }}"])] }); }
  if (f.back) {
    triggers.push(level ? { trigger: "numeric_state", entity_id: f.sensor, [other]: +f.backlevel, ...hold(f.mins), id: "back" } : { trigger: "state", entity_id: f.sensor, to: other, ...hold(f.backmins), id: "back" });
    if (hours.length) { triggers.push({ trigger: "time", at: f.to + ":00", id: "to" }); choose.push({ conditions: [by("to")], sequence: [turn(!on, f.devices)] }); }
    if (whoOf(f)) { triggers.push(...whoTrig(f, "whoend")); choose.push({ conditions: [by("whoend")], sequence: [turn(!on, f.devices)] }); }
    // Never leave something running on a sensor that has gone quiet.
    if (on) { triggers.push({ trigger: "state", entity_id: f.sensor, to: ["unavailable", "unknown"], for: mins(30), id: "lost" }); choose.push({ conditions: [by("lost")], sequence: [turn(false, f.devices)] }); }
  }
  choose.push({ conditions: [reached, ...win], sequence: [turn(on, f.devices)] });
  if (f.back) choose.push({ conditions: level ? [over] : [by("back"), over], sequence: [turn(!on, f.devices)] });
  return { triggers, conditions: [], actions: [{ choose }], mode: "queued", max: 10 };
}
// Keeps the form in step with the sensor picked: the right words, units and limits, only the boxes that apply, and the live sentence.
function customWire(slot, read, isNew, t) {
  const q = (n) => slot.querySelector(`[name="${n}"]`), row = (n) => q(n) && q(n).closest("label");
  const sens = q("sensor"), when = q("when"); if (!sens || !when) return;
  const out = document.createElement("div"); out.className = "ba-sum"; out.setAttribute("aria-live", "polite");
  slot.querySelector(".ba-form").appendChild(out);
  const touched = new Set();
  let kind = dc(sens.value);
  const levels = () => { const c = scaleOf(sens.value); if (!touched.has("mins")) q("mins").value = c ? 5 : 0; if (!c || !c[when.value]) return; ["level", "backlevel"].forEach((n, i) => { if (q(n) && !touched.has(n)) q(n).value = c[when.value][i]; }); };
  const words = (keep) => { const w = WHEN(sens.value); when.innerHTML = Object.keys(w).map((k) => `<option value="${k}" ${k === keep ? "selected" : ""}>${esc(w[k])}</option>`).join(""); };
  const refresh = () => {
    if (sync) sync(read());
    const c = scaleOf(sens.value), back = q("back").checked, v = read();
    for (const n of ["level", "backlevel"]) { const e = q(n); if (!e) continue; if (c) { e.min = c.min; e.max = c.max; e.step = c.step; } e.nextElementSibling.textContent = unitOf(sens.value); }
    row("level").hidden = !c;
    if (row("backlevel")) row("backlevel").hidden = !c || !back;
    if (row("backmins")) row("backmins").hidden = !!c || !back;
    if (row("backlevel")) row("backlevel").firstChild.textContent = when.value === "above" ? "Switch back once it's below" : "Switch back once it's above";
    const st = (hass().states[sens.value] || {}).state, live = c && st !== undefined && !isNaN(parseFloat(st)) ? ` It reads ${withUnit(Math.round(parseFloat(st) * 10) / 10, sens.value)} now.` : "";
    const bad = t.check(v), hint = bad || t.kind === "alert" ? "" : customHint(v);
    out.innerHTML = bad ? `<div class="ba-err">${esc(bad)}</div>` : `<div class="ba-say">${esc(t.summary(v))}</div>${hint ? `<div class="ba-also">${esc(hint)}</div>` : ""}`;
  };
  let sync = null;
  words(when.value);
  if (isNew) levels(); else ["level", "backlevel", "mins"].forEach((n) => touched.add(n));
  sens.addEventListener("change", () => { if (dc(sens.value) !== kind) { kind = dc(sens.value); touched.clear(); words(when.value); levels(); } refresh(); });
  when.addEventListener("change", () => { ["level", "backlevel"].forEach((n) => touched.delete(n)); levels(); refresh(); });
  ["level", "backlevel", "mins"].filter(q).forEach((n) => q(n).addEventListener("input", () => touched.add(n)));
  slot.querySelector(".ba-form").addEventListener("input", refresh);
  slot.querySelector(".ba-form").addEventListener("change", refresh);
  sync = guide(slot, t, isNew, out);
  refresh();
}

// ---------- the custom form as a simple screen (Matt, 16 Dec 2026: "the layout is terrible, not user friendly at all") ----------
// The boxes are the same ones the rest of the page reads and saves; this only lays them out: one question per card,
// a sensor list by room with live readings, big buttons, and everything optional folded away.
const KIND = {
  temperature: ["Temperature", "temperature"], humidity: ["Humidity", "humidity"], carbon_dioxide: ["Air", "CO₂"],
  door: ["Doors", ""], motion: ["Movement", "motion"], leak: ["Leaks", "leak sensor"], power: ["Power", "power"],
};
const kindOf = (id) => (scaleOf(id) ? dc(id) : DOORS(id) ? "door" : MOTION(id) ? "motion" : "leak");
const kindIcon = (k) => icon({ temperature: "heat", humidity: "damp", carbon_dioxide: "air", door: "door", motion: "motion", leak: "leak", power: "plug" }[k]);
const areaOf = (id) => { const r = reg(id), d = (hass().devices || {})[r.device_id] || {}, a = (hass().areas || {})[r.area_id || d.area_id]; return (a && a.name) || ""; };
const shortName = (id) => nameOf(id).replace(/\b(temp(erature)?|humidity|carbon dioxide|co2|power|occupancy|motion|water leak|leak|air quality|monitor|sensor)\b|[/]/gi, " ").replace(/\s+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());
// Where it is, in the fewest words: the room, or the thing itself for doors and plugs.
function spotOf(id) {
  const k = kindOf(id);
  if (k === "door") return nameOf(id).replace(/\s+sensor$/i, "");
  if (k === "power") return shortName(id) || nameOf(id);
  return areaOf(id) || shortName(id) || nameOf(id);
}
function placeOf(id) {
  const s = spotOf(id), twin = sensorChoices(id).some((x) => x !== id && kindOf(x) === kindOf(id) && spotOf(x) === s), n = shortName(id);
  return twin && n && n !== s ? `${s} (${n})` : s;
}
const sayName = (id) => (id ? (placeOf(id) + " " + KIND[kindOf(id)][1]).trim() : "the sensor");
// One line per sensor: a motion sensor that reports movement twice (motion and occupancy) is listed once.
function sensorChoices(keep) {
  const seen = new Set();
  return ents(CUSTOM_SENSOR).sort((a, b) => (b === keep) - (a === keep)).filter((id) => {
    const key = kindOf(id) + "|" + (scaleOf(id) ? id : areaOf(id) && kindOf(id) === "motion" ? areaOf(id) : id);
    if (seen.has(key)) return false; seen.add(key); return true;
  });
}
function reading(id) {
  const s = (hass().states[id] || {}).state;
  if (s === undefined || s === "unavailable" || s === "unknown") return "Offline";
  if (scaleOf(id)) return withUnit(dc(id) === "temperature" ? Math.round(+s * 10) / 10 : Math.round(+s), id);
  return DOORS(id) ? (s === "on" ? "Open" : "Closed") : MOTION(id) ? (s === "on" ? "Movement" : "Quiet") : s === "on" ? "Wet" : "Dry";
}
function guide(slot, t, isNew, out) {
  const q = (n) => slot.querySelector(`[name="${n}"]`), lab = (n) => q(n) && q(n).closest("label"), alert = t.kind === "alert";
  const form = slot.querySelector(".ba-form"), item = slot.closest(".ba-item"), shell = slot.closest(".ba-card");
  const mk = (cls, html) => { const d = document.createElement("div"); d.className = cls; if (html) d.innerHTML = html; return d; };
  const sens = q("sensor"), when = q("when"), level = q("level"), name = q("name");
  // its own screen
  shell.classList.add("ba-focus"); item.classList.add("ba-now");
  shell.querySelector(".ba-head h2").textContent = alert ? (isNew ? "New alert" : "Change alert") : isNew ? "New automation" : "Change automation";
  const x = shell.querySelector(".ba-x"); x.setAttribute("aria-label", "Close without saving"); x.onclick = () => slot.querySelector("[data-cancel]").click();
  const btns = slot.querySelector(".ba-btns"); btns.prepend(slot.querySelector(".ba-msg")); // always in view, above the buttons
  // 1. when
  const c1 = mk("bg", `<h3>When</h3><button type="button" class="bg-sens"></button><div class="bg-seg" role="radiogroup" aria-label="What it does"></div>`);
  const pickBtn = c1.querySelector(".bg-sens"), seg = c1.querySelector(".bg-seg");
  lab("sensor").hidden = lab("when").hidden = true; c1.append(lab("sensor"), lab("when"));
  const lv = lab("level"); lv.classList.add("bg-level"); lv.firstChild.textContent = ""; level.setAttribute("aria-label", "Level"); c1.append(lv);
  const stepBy = () => ({ temperature: 0.5, humidity: 1, carbon_dioxide: 50, power: 5 }[dc(sens.value)] || 1);
  const nudge = (d) => { const c = scaleOf(sens.value); level.value = Math.min(c.max, Math.max(c.min, Math.round((+level.value + d * stepBy()) * 10) / 10)); level.dispatchEvent(new Event("input", { bubbles: true })); };
  const stepper = (txt, d, label) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "bg-step"; b.textContent = txt; b.setAttribute("aria-label", label);
    let h = null; const stop = () => { clearTimeout(h); h = null; };
    b.onclick = (e) => { e.preventDefault(); if (!b.held) nudge(d); b.held = false; };
    b.onpointerdown = () => { b.held = false; const go = () => { b.held = true; nudge(d); h = setTimeout(go, 90); }; h = setTimeout(go, 450); };
    b.onpointerup = b.onpointerleave = b.onpointercancel = stop; b.oncontextmenu = (e) => e.preventDefault();
    return b;
  };
  const r = lv.querySelector(".ba-row"), mid = mk("bg-num"); mid.append(level, r.querySelector(".ba-note")); r.append(stepper("−", -1, "Lower"), mid, stepper("+", 1, "Higher"));
  // 2. then / tell
  const c2 = mk("bg", `<h3>${alert ? "Tell" : "Then"}</h3>`);
  if (alert) {
    const box = form.querySelector('.ba-picks[data-f="phones"]');
    if (box) {
      const rows = [...box.children], extra = rows.filter((l) => /\(Home Assistant app\)/.test(l.textContent) && !l.querySelector("input").checked);
      box.previousElementSibling.remove(); c2.append(box.parentElement);
      if (extra.length && extra.length < rows.length) { const d = document.createElement("details"); d.className = "bg-others"; d.innerHTML = `<summary>Other phones</summary>`; extra.forEach((l) => d.append(l)); box.append(d); }
    } else c2.append(form.querySelector(".ba-err"));
  } else {
    const act = q("act"), s2 = mk("bg-seg"); s2.setAttribute("role", "radiogroup"); lab("act").hidden = true;
    [...act.options].forEach((o) => { const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "radio"); b.textContent = o.value; b.dataset.v = o.value; b.onclick = () => { act.value = o.value; act.dispatchEvent(new Event("change", { bubbles: true })); }; s2.append(b); });
    const dev = form.querySelector('.ba-picks[data-f="devices"]'); dev.previousElementSibling.remove();
    c2.append(s2, lab("act"), dev.parentElement, lab("back"), lab("backlevel"), lab("backmins")); c2.seg = s2;
  }
  // 3. the sentence, then everything optional
  const more = document.createElement("details"); more.className = "bg bg-more"; more.innerHTML = `<summary>More options</summary>`;
  const rename = (n, txt) => { const l = lab(n); if (l) { const k = [...l.childNodes].find((c) => c.nodeType === 3 && c.textContent.trim()); if (k) k.textContent = txt; } };
  rename("mins", "Only if it lasts at least"); rename("text", "Your own words in the message"); rename("urgent", " Urgent: wake the phone up"); rename("back", alert ? " Tell me again when it's back to normal" : " Switch back afterwards"); rename("from", "Only from"); rename("to", "Until"); rename("name", "Name");
  const times = mk("bg-two"); times.append(lab("from"), lab("to"));
  const whoBox = q("who") && mk("", `<div class="bg-sub">Only when</div>`), whoSeg = whoBox && mk("bg-seg sm"); // three big buttons instead of a list
  if (whoBox) { whoSeg.setAttribute("role", "radiogroup"); whoSeg.setAttribute("aria-label", "Only when"); lab("who").hidden = true; whoBox.append(whoSeg, lab("who")); whoBox.style.cssText = "display:grid;gap:8px"; }
  const look = mk("bg-look"); look.hidden = true; const lookNow = lookLine(look, alert);
  [lab("mins"), lab("text"), alert && lab("back"), lab("urgent"), whoBox, times, lab("cap"), lab("name")].filter(Boolean).forEach((e) => more.append(e));
  form.append(c1, c2, out, look, more);
  if (!isNew && (["from", "text"].some((n) => q(n) && q(n).value) || (q("who") && q("who").value !== "any") || (q("cap") && q("cap").value !== "No limit"))) more.open = true;
  // a name is written for you until you type your own
  let own = !isNew; name.addEventListener("input", () => { own = !!name.value.trim(); });
  const autoName = () => {
    const id = sens.value, k = kindOf(id), p = placeOf(id);
    const what = scaleOf(id) ? `${p} ${KIND[k][1]} ${when.value} ${withUnit(level.value, id)}` : k === "door" ? `${p} ${when.value === "on" ? "opens" : "closes"}` : k === "motion" ? `${when.value === "on" ? "Movement in" : "No movement in"} ${p}` : `${p} ${when.value === "on" ? "leak" : "dry again"}`;
    const d = [...slot.querySelectorAll('.ba-picks[data-f="devices"] input:checked')].map((e) => nameOf(e.value));
    const full = alert ? what : d.length ? joined([...slot.querySelectorAll('.ba-picks[data-f="devices"] input:checked')].map((e) => e.value)) : what;
    return full.length > 40 ? full.slice(0, 39).trim() + "…" : full;
  };
  // sensor list
  pickBtn.onclick = () => {
    const all = sensorChoices(sens.value), kinds = Object.keys(KIND).filter((k) => all.some((id) => kindOf(id) === k));
    let k = kindOf(sens.value);
    const p = mk("bg-pick"); p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Choose a sensor");
    const draw = () => {
      const rows = all.filter((id) => kindOf(id) === k).sort((a, b) => placeOf(a).localeCompare(placeOf(b)));
      p.innerHTML = `<div class="ba-head"><h2>What should it watch?</h2><button class="ba-x" type="button" aria-label="Back">✕</button></div>
        <div class="bg-kinds">${kinds.map((x) => `<button type="button" data-kind="${x}" aria-pressed="${x === k}">${kindIcon(x)}<span>${esc(KIND[x][0])}</span></button>`).join("")}</div>
        <div class="bg-rows">${rows.map((id) => `<button type="button" data-id="${esc(id)}" aria-pressed="${id === sens.value}"><b>${esc(placeOf(id))}</b><span>${esc(reading(id))}</span></button>`).join("")}</div>`;
      p.querySelector(".ba-x").onclick = () => p.remove();
      p.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { k = b.dataset.kind; draw(); }));
      p.querySelectorAll("[data-id]").forEach((b) => (b.onclick = () => { sens.value = b.dataset.id; sens.dispatchEvent(new Event("change", { bubbles: true })); p.remove(); pickBtn.focus(); }));
    };
    draw(); shell.append(p); const f = p.querySelector('.bg-rows [aria-pressed="true"]') || p.querySelector(".bg-rows button"); if (f) f.focus();
  };
  if (isNew) { const first = ["temperature", "humidity"][alert ? 0 : 1], s0 = sensorChoices().find((id) => kindOf(id) === first && reading(id) !== "Offline"); if (s0 && s0 !== sens.value) { sens.value = s0; sens.dispatchEvent(new Event("change", { bubbles: true })); } }
  item.closest(".ba-list").scrollTop = 0;
  // kept in step with the boxes
  return (v) => {
    lookNow(v, t.check(v));
    if (whoBox) {
      whoSeg.innerHTML = [...q("who").options].map((o) => `<button type="button" role="radio" data-v="${o.value}" aria-checked="${o.selected}">${esc(o.textContent)}</button>`).join("");
      whoSeg.querySelectorAll("button").forEach((b) => (b.onclick = () => { q("who").value = b.dataset.v; q("who").dispatchEvent(new Event("change", { bubbles: true })); whoSeg.querySelector("[aria-checked=true]").focus(); }));
    }
    if (q("cap")) lab("cap").hidden = q("act").value !== "Switch on";
    const id = sens.value, k = id ? kindOf(id) : "temperature";
    pickBtn.innerHTML = id ? `<span class="ba-ico">${kindIcon(k)}</span><span class="bg-t"><b>${esc(placeOf(id))}</b><small>${esc({ door: "Door", motion: "Movement", leak: "Leak sensor", carbon_dioxide: "Air quality (CO₂)" }[k] || KIND[k][0])} · ${esc(reading(id))}</small></span><span class="bg-ch">Change</span>` : `<span class="bg-t"><b>Choose a sensor</b><small>The old one is gone</small></span>`;
    seg.innerHTML = [...when.options].map((o) => `<button type="button" role="radio" data-v="${o.value}" aria-checked="${o.value === when.value}">${esc(o.textContent)}</button>`).join("");
    seg.querySelectorAll("button").forEach((b) => (b.onclick = () => { when.value = b.dataset.v; when.dispatchEvent(new Event("change", { bubbles: true })); }));
    if (c2.seg) c2.seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === q("act").value)));
    level.style.width = Math.max(1, String(level.value).length) + 0.3 + "ch";
    if (!own && id) name.value = autoName();
  };
}

// Android shows nothing for an alert that arrives while the app is open on screen, so the page shows it (Matt, 16 Dec 2026: "Nothing came up").
function showArriving() {
  const C = window.Capacitor, PN = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.PushNotifications;
  if (!PN || window.__husoBanner) return;
  window.__husoBanner = true;
  PN.addListener("pushNotificationActionPerformed", async () => { await askHost(); close(); open("recent"); });
  PN.addListener("pushNotificationReceived", (n) => {
    const old = document.querySelector(".ba-banner"); if (old) old.remove();
    const d = document.createElement("div"); d.className = "ba-banner"; d.setAttribute("role", "alert");
    d.innerHTML = `<style>.ba-banner{position:fixed;z-index:99;left:12px;right:12px;top:calc(env(safe-area-inset-top,0px) + 12px);max-width:560px;margin:0 auto;display:flex;gap:12px;align-items:flex-start;background:#fff;color:#0F1B2D;border:1.5px solid #F2B33D;border-radius:16px;padding:14px;box-shadow:0 8px 28px rgba(15,27,45,.35);font:16px/1.35 system-ui,-apple-system,Roboto,sans-serif}.ba-banner div{flex:1;min-width:0;overflow-wrap:anywhere}.ba-banner b{display:block}.ba-banner button{flex:none;width:44px;height:44px;margin:-6px -6px -6px 0;border:0;background:none;color:inherit;font-size:20px;cursor:pointer}</style>${icon("bell")}<div><b>${esc(n.title || "Alert from your home")}</b>${esc(n.body || "")}</div><button type="button" aria-label="Close">✕</button>`;
    d.querySelector("button").onclick = () => d.remove(); document.body.appendChild(d); // stays until it's closed: it may be a leak
    try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) { /* not every phone */ }
  });
}


// ---------- "Custom alert": the same choices, but it tells your phone (Matt, 16 Dec 2026) ----------
const plain = (t) => String(t || "").replace(/[{}]/g, "").trim(); // typed words are never read as a template
const DID = (id) => (DOORS(id) ? { on: "has opened", off: "has closed" } : MOTION(id) ? { on: "has seen movement", off: "has stopped seeing movement" } : { on: "is wet", off: "is dry again" });
const alertProblem = (f) => customProblem(Object.assign({}, f, { back: false }));
// "Back to normal" is a little past the level, so a reading hovering on it doesn't send message after message.
function normalLevel(f) {
  const c = scaleOf(f.sensor), n = f.when === "above" ? +f.level - c.gap : +f.level + c.gap;
  return f.when === "above" ? (n > c.min ? n : +f.level) : n < c.max ? n : +f.level;
}
function alertSummary(f) {
  const n = +f.mins, level = isLevel(f);
  return `When ${sayName(f.sensor)} ${(WHEN(f.sensor)[f.when] || "").toLowerCase()}${level ? " " + withUnit(f.level === "" ? "…" : +f.level, f.sensor) : ""}${n ? ` for ${n} min` : ""}${onlyWhen(f)}, send ${f.urgent ? "an urgent alert" : "an alert"}.${f.back ? " Send another when it's back to normal." : ""}`;
}
function alertBuild(f) {
  const level = isLevel(f), hold = +f.mins > 0 ? { for: mins(+f.mins) } : {}, other = { above: "below", below: "above", on: "off", off: "on" }[f.when];
  const hours = f.from && f.to ? [{ condition: "time", after: f.from + ":00", before: f.to + ":00" }] : [], win = [...hours, ...whoIs(f)];
  const reached = level ? { condition: "numeric_state", entity_id: f.sensor, [f.when]: +f.level } : { condition: "state", entity_id: f.sensor, state: f.when };
  const unit = unitOf(f.sensor), now = `{{ states('${f.sensor}') | float(0) | round(1) | string | regex_replace('\\.0$', '') }}${unit === "%" ? "%" : " " + unit}`, who = plain(sayName(f.sensor)), name = plain(f.name);
  const say = plain(f.text), tag = "custom-" + f.sensor;
  const msg = (say ? say + (/[.!?]$/.test(say) ? " " : ". ") : "") + (level ? `${who} is ${now}.` : `${who} ${DID(f.sensor)[f.when]}.`);
  const again = level || (LEAKS(f.sensor) && f.when === "on"); // worth saying again after a hub restart; "the door opened" isn't
  const triggers = [level ? { trigger: "numeric_state", entity_id: f.sensor, [f.when]: +f.level, ...hold, id: "reached" } : { trigger: "state", entity_id: f.sensor, from: f.when === "on" ? "off" : "on", to: f.when, ...hold, id: "reached" }];
  if (hours.length) triggers.push({ trigger: "time", at: f.from + ":00", id: "from" });
  if (again) triggers.push(...whoTrig(f, "who"), START); // "the door opened" isn't news just because someone has left since
  // A sensor dropping out and coming back isn't news (same rule as the standard alerts).
  const fresh = [{ condition: "template", value_template: "{{ trigger.id in ['from', 'who', 'start'] or (trigger.from_state is not none and trigger.from_state.state not in ['unavailable', 'unknown']) }}" }];
  const actions = [...(again ? [{ if: [{ condition: "trigger", id: "start" }], then: [settled([f.sensor]), ...(+f.mins > 0 ? [{ delay: mins(+f.mins) }] : [])] }] : []), reached, ...win, ...tell(f, name, msg, tag, f.urgent)]; // looked at again here, so saving it checks straight away
  if (f.back) actions.push({ wait_for_trigger: [level ? { trigger: "numeric_state", entity_id: f.sensor, [other]: normalLevel(f) } : { trigger: "state", entity_id: f.sensor, to: other }], timeout: { days: 7 }, continue_on_timeout: false },
    ...tell(f, name + ": back to normal", level ? `${who} is ${now}.` : `${who} ${DID(f.sensor)[other]}.`, tag, false));
  return { triggers, conditions: fresh, actions, mode: "single", max_exceeded: "silent" };
}

const WINMEM = "input_text.huso_window_heating";
// Makes a small helper on the hub if it isn't there yet (needs an admin, like saving does).
async function helper(domain, name) {
  const id = domain + "." + name.toLowerCase().replace(/ /g, "_");
  if (B.demo || hass().states[id]) return;
  await hass().callWS({ type: domain + "/create", name, max: 255 });
}

// ---------- the standard list ----------
// kind: alert or auto. needs: shown only when it returns true. multi: the home can have several.
// also: words in other automations' names that mean this home may already do it another way.
const STD = [
  // ---- Alerts ----
  { key: "custom_alert", kind: "alert", icon: "bell", title: "Custom alert", multi: true, addLabel: "Add an alert", needs: has(CUSTOM_SENSOR),
    desc: "Pick a sensor and what it has to do, and your phone is told when it happens. For example: when the bedroom drops below 17 °C, or when the back door opens between 23:00 and 06:00.",
    fields: [{ id: "name", label: "Name", type: "text", def: "", hint: "e.g. Bedroom too cold" },
      { id: "sensor", label: "When this sensor", type: "entity", filter: CUSTOM_SENSOR, group: sensorGroup, groups: ["Temperature", "Humidity", "Air quality (CO₂)", "Doors and windows", "Movement", "Leaks", "Power"] },
      { id: "when", label: "Does this", type: "select", options: ["above", "below", "on", "off"], def: "above" },
      { id: "level", label: "Level", type: "number", unit: "°C", def: 25, skip: (v) => !isLevel(v) },
      { id: "mins", label: "For at least (0 = straight away)", type: "number", unit: "minutes", def: 5, min: 0, max: 720 },
      { id: "text", label: "Your own words (optional)", type: "text", def: "", max: 120, hint: "e.g. Close the window", optional: true },
      { id: "back", label: "Tell me again when it's back to normal", type: "check", def: false },
      { id: "urgent", label: "Urgent: send it straight away even if the phone is asleep", type: "check", def: false },
      { id: "from", label: "Only between (leave both empty for any time)", type: "time", def: "", optional: true },
      { id: "to", label: "and", type: "time", def: "", optional: true }, whoField, phonesF],
    title2: (f) => plain(f.name), build: alertBuild, wire: customWire, check: alertProblem, summary: alertSummary, runAfterSave: "new" },
  { key: "leak", kind: "alert", icon: "leak", title: "Water leak", also: /leak/i, needs: has(LEAKS),
    desc: "An urgent alert the moment a leak sensor gets wet, repeated every 5 minutes until it's dry.",
    fields: [{ id: "sensors", label: "Leak sensors", type: "entities", filter: LEAKS, min: 1 }, { id: "repeat", label: "Repeat every 5 minutes while it's wet (up to 6 times)", type: "check", def: true }, phonesF],
    build: (f) => {
      const say = tell(f, "Water leak", "{{ trigger.to_state.name }} is wet. Check it now.", "leak-{{ trigger.entity_id }}", true);
      const wet = [{ variables: { wet: `{{ ${JSON.stringify(f.sensors)} | select('is_state', 'on') | list }}` } }, { if: [tpl("wet | count == 0")], then: [{ stop: "Dry again" }] },
        ...tell(f, "Water leak", "Still wet: {{ wet | map('state_attr', 'friendly_name') | join(', ') }}. Check it now.", "leak-{{ wet[0] }}", true)];
      const again = [tpl(`${JSON.stringify(f.sensors)} | select('is_state', 'on') | list | count > 0`), f.repeat ? { repeat: { count: 6, sequence: [...wet, { delay: { minutes: 5 } }] } } : { if: [tpl("true")], then: wet }];
      return { triggers: [{ trigger: "state", entity_id: f.sensors, to: "on" }, START], conditions: [],
        actions: onStart(again, f.repeat ? [{ repeat: { count: 6, sequence: [...say, { delay: { minutes: 5 } }, { if: [{ condition: "template", value_template: "{{ is_state(trigger.entity_id, 'off') }}" }], then: [{ stop: "Dry again" }] }] } }] : say),
        mode: "parallel", max: 10 };
    } },
  { key: "smoke", kind: "alert", icon: "smoke", title: "Smoke, CO or gas alarm", also: /smoke|fire|carbon|\bco\b|gas/i, needs: has(SMOKE),
    desc: "An urgent alert when a smoke, carbon monoxide or gas alarm goes off, even when nobody is home to hear it.",
    fields: [{ id: "sensors", label: "Alarms", type: "entities", filter: SMOKE, min: 1 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "state", entity_id: f.sensors, to: "on" }, START], conditions: [], actions: onStart([BEGAN, each(f.sensors, "is_state(repeat.item, 'on') and " + sinceStart, tell(f, "Alarm going off", itemName + " is going off.", "alarm-{{ repeat.item }}", true))], tell(f, "Alarm going off", "{{ trigger.to_state.name }} has gone off.", "alarm-{{ trigger.entity_id }}", true)), mode: "parallel", max: 10 }) },
  { key: "door_open", kind: "alert", icon: "door", title: "Door or window left open", also: /(door|window).*open|left open/i, needs: has(DOORS),
    desc: "An alert when a door or window stays open longer than you choose.",
    fields: [{ id: "doors", label: "Doors and windows", type: "entities", filter: DOORS, min: 1 }, { id: "mins", label: "Alert once it's been open for", type: "number", unit: "minutes", def: 10, min: 1, max: 240 }, { id: "empty", label: "Only when nobody is home", type: "check", def: false, needs: people }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "state", entity_id: f.doors, to: "on", for: mins(+f.mins) }, START], conditions: f.empty ? [{ condition: "or", conditions: [{ condition: "trigger", id: "start" }, { condition: "numeric_state", entity_id: "zone.home", below: 1 }] }] : [],
      actions: onStart([BEGAN, { delay: mins(+f.mins) }, ...(f.empty ? [{ condition: "numeric_state", entity_id: "zone.home", below: 1 }] : []), each(f.doors, "is_state(repeat.item, 'on') and " + sinceStart, tell(f, "Left open", `${itemName} has been open for over ${+f.mins} minutes.`, "open-{{ repeat.item }}"))],
        tell(f, "Left open", `{{ trigger.to_state.name }} has been open for ${+f.mins} minutes.`, "open-{{ trigger.entity_id }}")), mode: "parallel", max: 10 }) },
  { key: "door_away", kind: "alert", icon: "away", title: "Door opened while nobody is home", also: /while (empty|away)|nobody/i, needs: () => people() && has(DOORS)(),
    desc: "An alert if a door or window opens while everyone is out. Uses the phones signed in to the home to know who is in.",
    fields: [{ id: "doors", label: "Doors and windows", type: "entities", filter: DOORS, min: 1 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "state", entity_id: f.doors, from: "off", to: "on" }], conditions: [{ condition: "numeric_state", entity_id: "zone.home", below: 1 }],
      actions: tell(f, "Door opened", "{{ trigger.to_state.name }} opened at {{ now().strftime('%H:%M') }} and nobody is home.", "away-{{ trigger.entity_id }}", true), mode: "parallel", max: 10 }) },
  { key: "cold", kind: "alert", icon: "cold", title: "Too cold (frost risk)", also: /cold|frost/i, needs: has(COLDSRC),
    desc: "An alert when a room stays below the temperature you choose, so pipes don't freeze and you know the heating has stopped.",
    fields: [{ id: "sensors", label: "Rooms to watch (sensors and radiator heads)", type: "entities", filter: COLDSRC, min: 1 }, { id: "limit", label: "Alert below", type: "number", unit: "°C", def: 8, min: 0, max: 18 }, { id: "mins", label: "For at least", type: "number", unit: "minutes", def: 30, min: 5, max: 240 }, phonesF],
    // Radiator heads (e.g. TRVZB) have no temperature sensor of their own: their room reading is the climate entity's current_temperature.
    build: (f) => {
      const sens = f.sensors.filter((e) => !e.startsWith("climate.")), heads = f.sensors.filter((e) => e.startsWith("climate."));
      return { triggers: [...(sens.length ? [{ trigger: "numeric_state", entity_id: sens, below: +f.limit, for: mins(+f.mins) }] : []),
                          ...(heads.length ? [{ trigger: "numeric_state", entity_id: heads, attribute: "current_temperature", below: +f.limit, for: mins(+f.mins) }] : []), START],
        // No "real" check: a room that is still freezing when its sensor comes back must be reported, even if that repeats an alert.
        conditions: [],
        actions: onStart([{ variables: { seen: `{{ ${JSON.stringify(f.sensors)} | select('has_value') | list }}` } }, { delay: mins(+f.mins) },
          { repeat: { for_each: f.sensors, sequence: [{ variables: { deg: "{{ (state_attr(repeat.item, 'current_temperature') if repeat.item.startswith('climate.') else states(repeat.item)) | float(99) }}" } },
            { if: [tpl(`repeat.item in seen and deg < ${+f.limit}`)], then: tell(f, "Getting cold", itemName + " is {{ deg }} °C. Check the heating.", "cold-{{ repeat.item }}", true) }] } }],
          tell(f, "Getting cold", "{{ trigger.to_state.name }} is {{ trigger.to_state.attributes.current_temperature if trigger.entity_id.startswith('climate.') else trigger.to_state.state }} °C. Check the heating.", "cold-{{ trigger.entity_id }}", true)), mode: "parallel", max: 10 };
    } },
  { key: "damp", kind: "alert", icon: "damp", title: "Damp (high humidity)", also: /damp|humid|mould/i, needs: has(HUM),
    desc: "An alert when a room stays very humid for a long time, which leads to mould. A shower on its own won't set it off.",
    fields: [{ id: "sensors", label: "Rooms to watch", type: "entities", filter: HUM, min: 1 }, { id: "limit", label: "Alert above", type: "number", unit: "%", def: 75, min: 50, max: 95 }, { id: "mins", label: "For at least", type: "number", unit: "minutes", def: 120, min: 30, max: 720 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: f.sensors, above: +f.limit, for: mins(+f.mins) }, START], conditions: realOrStart,
      actions: onStart([settled(f.sensors), { delay: mins(+f.mins) }, each(f.sensors, `states(repeat.item) | float(0) > ${+f.limit}`, tell(f, "Damp", itemName + " has been above " + +f.limit + "% for a while. Open a window or run the extractor.", "damp-{{ repeat.item }}"))],
        tell(f, "Damp", "{{ trigger.to_state.name }} has been above " + +f.limit + "% for a while. Open a window or run the extractor.", "damp-{{ trigger.entity_id }}")), mode: "parallel", max: 10 }) },
  { key: "co2", kind: "alert", icon: "air", title: "Stuffy air (CO₂)", also: /co2|co₂|air quality|stuffy/i, needs: has(CO2),
    desc: "An alert when the air gets stuffy, so you know to open a window.",
    fields: [{ id: "sensors", label: "Air quality monitors", type: "entities", filter: CO2, min: 1 }, { id: "limit", label: "Alert above", type: "number", unit: "ppm", def: 1400, min: 800, max: 3000 }, { id: "mins", label: "For at least", type: "number", unit: "minutes", def: 15, min: 5, max: 120 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: f.sensors, above: +f.limit, for: mins(+f.mins) }, START], conditions: realOrStart,
      actions: onStart([settled(f.sensors), { delay: mins(+f.mins) }, each(f.sensors, `states(repeat.item) | float(0) > ${+f.limit}`, tell(f, "Stuffy air", "CO₂ in " + itemName + " is {{ states(repeat.item) }} ppm. Open a window.", "co2-{{ repeat.item }}"))],
        tell(f, "Stuffy air", "CO₂ in {{ trigger.to_state.name }} is {{ trigger.to_state.state }} ppm. Open a window.", "co2-{{ trigger.entity_id }}")), mode: "parallel", max: 10 }) },
  { key: "left_on", kind: "alert", icon: "plug", title: "Appliance left on", multi: true, also: /left on/i, needs: has(POWER),
    desc: "An alert when something on a smart plug (an iron, a heater, hair straighteners) has been drawing power too long, and it can switch the plug off.",
    fields: [{ id: "name", label: "What's plugged in", type: "text", def: "Iron" }, { id: "power", label: "Its plug's power reading", type: "entity", filter: POWER }, { id: "watts", label: "Counts as on above", type: "number", unit: "W", def: 5, min: 1, max: 3000 }, { id: "mins", label: "Alert after", type: "number", unit: "minutes", def: 30, min: 1, max: 720 }, { id: "cut", label: "Then switch this plug off (optional)", type: "entity", filter: PLUGS, optional: true }, phonesF],
    title2: (f) => f.name,
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: f.power, above: +f.watts, for: mins(+f.mins) }, START],
      // No "real" check, for safety: if the plug drops out and comes back with the iron still on, it still counts.
      // After a start the full time is given again; mode single means the two ways in can't both send.
      conditions: [],
      actions: [{ if: [{ condition: "trigger", id: "start" }], then: [settled([f.power]), only(`states('${f.power}') | float(0) > ${+f.watts}`),
          { wait_template: `{{ states('${f.power}') | float(999999) <= ${+f.watts} }}`, timeout: mins(+f.mins), continue_on_timeout: true }, only("not wait.completed")] },
        ...tell(f, f.name + " left on", `${f.name} has been on for ${+f.mins} minutes.` + (f.cut ? " It's been switched off." : ""), "left-on-" + f.power, true), ...(f.cut ? [turn(false, [f.cut])] : [])], mode: "single" }) },
  { key: "done", kind: "alert", icon: "done", title: "Appliance finished", multi: true, also: /done|finished/i, needs: has(POWER),
    desc: "A message when the washing machine, dryer or dishwasher on a smart plug finishes.",
    fields: [{ id: "name", label: "Appliance", type: "text", def: "Washing machine" }, { id: "power", label: "Its plug's power reading", type: "entity", filter: POWER }, { id: "watts", label: "Running above", type: "number", unit: "W", def: 10, min: 2, max: 3000 }, phonesF],
    title2: (f) => f.name,
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: f.power, above: +f.watts, for: mins(2) }, START], conditions: realOrStart,
      actions: [{ if: [{ condition: "trigger", id: "start" }], then: [settled([f.power]), only(`states('${f.power}') | float(0) > ${+f.watts}`)] }, { wait_for_trigger: [{ trigger: "numeric_state", entity_id: f.power, below: 3, for: mins(5) }], timeout: "08:00:00", continue_on_timeout: false }, ...tell(f, f.name + " finished", `${f.name} has finished.`, "done-" + f.power)], mode: "single" }) },
  { key: "battery", kind: "alert", icon: "battery", title: "Low battery", also: /battery/i, needs: has(BATT),
    desc: "An alert when a sensor's battery runs low, so it never goes quiet without warning.",
    fields: [{ id: "sensors", label: "Batteries to watch", type: "entities", filter: BATT, min: 1 }, { id: "level", label: "Alert below", type: "number", unit: "%", def: 20, min: 5, max: 50 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: f.sensors, below: +f.level }, START], conditions: realOrStart,
      actions: onStart([settled(f.sensors), each(f.sensors, `states(repeat.item) | float(100) < ${+f.level}`, tell(f, "Battery low", itemName + " is at {{ states(repeat.item) }}%. Change it soon.", "battery-{{ repeat.item }}"))],
        tell(f, "Battery low", "{{ trigger.to_state.name }} is at {{ trigger.to_state.state }}%. Change it soon.", "battery-{{ trigger.entity_id }}")), mode: "parallel", max: 10 }) },
  { key: "offline", kind: "alert", icon: "offline", title: "Device stopped responding", also: /offline|not responding|unavailable/i, needs: has(WATCH),
    desc: "An alert when a sensor or radiator valve stops answering, so you know before it matters. Motion sensors are left out unless you tick them: they only talk when they see someone.",
    fields: [{ id: "devices", label: "Devices to watch", type: "entities", filter: WATCH, pre: WATCH_DEF, min: 1 }, { id: "hours", label: "Alert once it's been silent for", type: "number", unit: "hours", def: 6, min: 1, max: 72 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "state", entity_id: f.devices, to: "unavailable", for: mins(60 * f.hours) }, START], conditions: [],
      actions: onStart([BEGAN, { delay: mins(60 * f.hours) }, each(f.devices, "is_state(repeat.item, 'unavailable') and " + sinceStart, tell(f, "Device not responding", itemName + " hasn't answered for " + +f.hours + " hours. It may need a new battery.", "offline-{{ repeat.item }}"))],
        tell(f, "Device not responding", "{{ trigger.to_state.name }} hasn't answered for " + +f.hours + " hours. It may need a new battery.", "offline-{{ trigger.entity_id }}")), mode: "parallel", max: 10 }) },
  // Matt, 10 Dec 2026: Bushby watches the hub's temperature on the status board; customers only get this alert if they choose it (off unless switched on).
  { key: "hub_hot", kind: "alert", icon: "hub", title: "Hub running hot", also: /hub.*(hot|temperature)|pi.*(hot|temperature)|processor/i, needs: has(HUBTEMP),
    desc: "An alert if the smart home hub itself gets too hot, for example if it's covered or shut in a warm cupboard.",
    fields: [{ id: "sensor", label: "Hub temperature", type: "entity", filter: HUBTEMP }, { id: "limit", label: "Alert above", type: "number", unit: "°C", def: 75, min: 50, max: 95 }, { id: "mins", label: "For at least", type: "number", unit: "minutes", def: 10, min: 5, max: 60 }, phonesF],
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: f.sensor, above: +f.limit, for: mins(+f.mins) }, START], conditions: realOrStart,
      actions: [{ if: [{ condition: "trigger", id: "start" }], then: [settled([f.sensor]), { delay: mins(+f.mins) }, only(`states('${f.sensor}') | float(0) > ${+f.limit}`)] },
        ...tell(f, "Hub running hot", "The smart home hub is at {{ states('" + f.sensor + "') | float(0) | round(0) | int }} °C. Make sure it has space around it and isn't covered.", "hub-hot")], mode: "single" }) },

  // ---- Automations ----
  // Matt, 16 Dec 2026: add your own, e.g. humidity goes above 60% -> the dehumidifier's plug comes on.
  { key: "custom", kind: "auto", icon: "custom", title: "Custom automation", multi: true, addLabel: "Add an automation", needs: () => has(CUSTOM_SENSOR)() && has(THINGS)(),
    desc: "Pick a sensor, what it has to do, and what should switch on or off. For example: when the bathroom goes above 60% humidity, switch on the dehumidifier's plug.",
    fields: [{ id: "name", label: "Name", type: "text", def: "", hint: "e.g. Dehumidifier" },
      { id: "sensor", label: "When this sensor", type: "entity", filter: CUSTOM_SENSOR, group: sensorGroup, groups: ["Humidity", "Temperature", "Air quality (CO₂)", "Doors and windows", "Movement", "Leaks", "Power"] },
      { id: "when", label: "Does this", type: "select", options: ["above", "below", "on", "off"], def: "above" },
      { id: "level", label: "Level", type: "number", unit: "%", def: 60, skip: (v) => !isLevel(v) },
      { id: "mins", label: "For at least (0 = straight away)", type: "number", unit: "minutes", def: 5, min: 0, max: 720 },
      { id: "act", label: "Then", type: "select", options: ["Switch on", "Switch off"], def: "Switch on" },
      { id: "devices", label: "What to switch", type: "entities", filter: THINGS, pre: () => false, min: 1 },
      { id: "back", label: "Switch back afterwards", type: "check", def: true },
      { id: "backlevel", label: "Switch back once it's below", type: "number", unit: "%", def: 55, skip: (v) => !v.back || !isLevel(v) },
      { id: "backmins", label: "Switch back after", type: "number", unit: "minutes", def: 2, min: 0, max: 720, skip: (v) => !v.back || isLevel(v) },
      { id: "from", label: "Only between (leave both empty for any time)", type: "time", def: "", optional: true },
      { id: "to", label: "and", type: "time", def: "", optional: true }, whoField, capField],
    title2: (f) => f.name, build: customBuild, wire: customWire, check: customProblem, summary: customSummary, runAfterSave: "always" },
  { key: "away_off", kind: "auto", icon: "away", title: "Switch off when everyone leaves", also: /gone out|everyone leaves|nobody home/i, needs: () => people() && has(LIGHTS)(),
    desc: "Once everyone has been out for a while, the lights and plugs you pick switch off. Uses the phones signed in to the home to know who is in.",
    fields: [{ id: "devices", label: "Switch off", type: "entities", filter: LIGHTS_PLUGS, pre: LIGHTS, min: 1 }, { id: "mins", label: "Once everyone has been out for", type: "number", unit: "minutes", def: 10, min: 1, max: 240 }],
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: "zone.home", below: 1, for: mins(+f.mins) }], conditions: [], actions: [turn(false, f.devices)], mode: "single" }) },
  { key: "welcome", kind: "auto", icon: "home", title: "Lights on when you get home after dark", also: /arriv|welcome|get home/i, needs: () => people() && has(LIGHTS)(),
    desc: "When the first person gets home after dark, the lights you pick come on.",
    fields: [{ id: "lights", label: "Lights", type: "entities", filter: LIGHTS, min: 1 }],
    build: (f) => ({ triggers: [{ trigger: "numeric_state", entity_id: "zone.home", above: 0 }], conditions: [{ condition: "state", entity_id: "sun.sun", state: "below_horizon" }], actions: [turn(true, f.lights)], mode: "single" }) },
  { key: "sunset", kind: "auto", icon: "sunset", title: "Lights on at sunset", also: /sunset/i, needs: has(LIGHTS),
    desc: "The lights you pick come on around sunset all year, and can go off again at a set time.",
    fields: [{ id: "lights", label: "Lights", type: "entities", filter: LIGHTS, min: 1 }, { id: "offset", label: "Minutes before (−) or after (+) sunset", type: "number", unit: "minutes", def: -15, min: -120, max: 120 }, { id: "off", label: "Switch off at (leave empty to keep them on)", type: "time", def: "", optional: true }],
    build: (f) => ({ triggers: [{ trigger: "sun", event: "sunset", offset: offset(f.offset), id: "on" }, ...(f.off ? [{ trigger: "time", at: f.off + ":00", id: "off" }] : []), START],
      variables: { missed: missed([["on", `(as_local(as_datetime(state_attr('sun.sun', 'next_setting'))) + timedelta(minutes=${+f.offset})) if state_attr('sun.sun', 'next_setting') else none`], ...(f.off ? [["off", clock(f.off)]] : [])], 300, { on: 6, off: 6 }) },
      conditions: dayOrMissed(null),
      actions: [waitIfStart(f.lights), { choose: [{ conditions: isOn, sequence: [turn(true, f.lights)] }], default: [turn(false, f.lights)] }], mode: "single" }) },
  { key: "bedtime", kind: "auto", icon: "night", title: "Lights off at bedtime", also: /bedtime|all lights off/i, needs: has(LIGHTS),
    desc: "The lights you pick switch off at the time you choose.",
    fields: [{ id: "lights", label: "Lights", type: "entities", filter: LIGHTS, pre: isDomain("light"), min: 1 }, { id: "time", label: "Time", type: "time", def: "23:30" }, { id: "days", label: "Days", type: "select", options: Object.keys(DAYS), def: "Every day" }],
    build: (f) => ({ triggers: [{ trigger: "time", at: f.time + ":00" }, START], variables: { missed: missed([["off", clock(f.time), DAYS[f.days]]], 5, { off: 6 }) }, conditions: dayOrMissed(f.days), actions: [waitIfStart(f.lights), turn(false, f.lights)], mode: "single" }) },
  { key: "motion", kind: "auto", icon: "motion", title: "Light on with movement", multi: true, also: /movement|motion/i, needs: () => has(MOTION)() && has(LIGHTS)(),
    desc: "A light comes on when someone walks in, and goes off once the room has been empty for a while. Add one per room.",
    fields: [{ id: "sensor", label: "Motion sensor", type: "entity", filter: MOTION }, { id: "lights", label: "Lights", type: "entities", filter: LIGHTS, pre: () => false, min: 1 }, { id: "mins", label: "Switch off after no movement for", type: "number", unit: "minutes", def: 2, min: 1, max: 120 }, { id: "dark", label: "Only when it's dark outside", type: "check", def: true }],
    title2: (f) => nameOf(f.sensor).replace(/\s*(motion|presence|occupancy)( sensor)?\s*$/i, ""),
    build: (f) => ({ triggers: [{ trigger: "state", entity_id: f.sensor, to: "on" }, START],
      // After a start: only finish a light this turned on itself (somebody is still there, or was a few minutes ago), so one
      // switched on by hand isn't touched.
      variables: { recent: `{{ this is defined and this and this.attributes.last_triggered and as_timestamp(now()) - as_timestamp(this.attributes.last_triggered) < (43200 if is_state('${f.sensor}', 'on') else ${(+f.mins + 10) * 60}) }}` },
      conditions: [{ condition: "or", conditions: [{ condition: "and", conditions: [tpl("trigger.id != 'start'"), ...(f.dark ? [{ condition: "state", entity_id: "sun.sun", state: "below_horizon" }] : [])] }, tpl("trigger.id == 'start' and recent")] }],
      actions: [{ if: [{ condition: "trigger", id: "start" }], then: [{ wait_template: `{{ is_state('${f.sensor}', 'off') }}`, timeout: "04:00:00", continue_on_timeout: true }, { delay: mins(+f.mins) }, only(`is_state('${f.sensor}', 'off')`), turn(false, f.lights), { stop: "Finished after a restart" }] },
        turn(true, f.lights), { wait_for_trigger: [{ trigger: "state", entity_id: f.sensor, to: "off", for: mins(+f.mins) }] }, turn(false, f.lights)], mode: "restart" }) },
  { key: "timer", kind: "auto", icon: "timer", title: "Lights and plugs on a timer", show: "Lights, plugs and more on a timer", multi: true, also: /timer/i, needs: has(THINGS),
    desc: "Switch lights or plugs on and off at set times, on the days you choose. Add as many timers as you like.",
    fields: [{ id: "name", label: "Name", type: "text", def: "Evening lamps" }, { id: "devices", label: "What to switch", type: "entities", filter: THINGS, pre: () => false, min: 1 }, { id: "on", label: "On at (leave empty to only switch off)", type: "time", def: "17:00", optional: true }, { id: "off", label: "Off at (leave empty to only switch on)", type: "time", def: "23:00", optional: true }, { id: "days", label: "Days", type: "select", options: Object.keys(DAYS), def: "Every day" }],
    title2: (f) => f.name, check: (f) => (f.on || f.off ? "" : "Fill in at least one time."),
    build: (f) => ({ triggers: [...(f.on ? [{ trigger: "time", at: f.on + ":00", id: "on" }] : []), ...(f.off ? [{ trigger: "time", at: f.off + ":00", id: "off" }] : []), START],
      variables: { missed: missed([...(f.on ? [["on", clock(f.on), DAYS[f.days]]] : []), ...(f.off ? [["off", clock(f.off), dayAfter(f.days, f.on, f.off)]] : [])], 5, { on: f.off ? 0 : 2, off: 6 }) }, conditions: dayOrMissed(f.days, f.off ? dayAfter(f.days, f.on, f.off) : null), // with no off time, a missed on is only caught up for 2 hours
      actions: [waitIfStart(f.devices), { choose: [{ conditions: isOn, sequence: [turn(true, f.devices)] }], default: [turn(false, f.devices)] }], mode: "single" }) },
  { key: "heat_schedule", kind: "auto", icon: "heat", title: "Heating schedule", multi: true, also: /heating schedule|comfort from|warm from/i, needs: has(CLIM),
    desc: "Rooms warm up and drop back at the times you choose, on the days you choose. Add one for mornings and one for evenings, or one per room.",
    fields: [{ id: "name", label: "Name", type: "text", def: "Evenings" }, { id: "heat", label: "Radiators or thermostats", type: "entities", filter: CLIM, min: 1 }, { id: "on", label: "Warm from", type: "time", def: "17:00" }, { id: "warm", label: "Warm temperature", type: "number", unit: "°C", def: 21, min: 10, max: 25 }, { id: "off", label: "Back down at", type: "time", def: "22:30" }, { id: "eco", label: "Lower temperature", type: "number", unit: "°C", def: 17, min: 7, max: 21 }, { id: "days", label: "Days", type: "select", options: Object.keys(DAYS), def: "Every day" }],
    title2: (f) => f.name,
    build: (f) => ({ triggers: [{ trigger: "time", at: f.on + ":00", id: "on" }, { trigger: "time", at: f.off + ":00", id: "off" }, START],
      variables: { missed: missed([["on", clock(f.on), DAYS[f.days]], ["off", clock(f.off), dayAfter(f.days, f.on, f.off)]], 5, { on: 0, off: 0 }) }, conditions: dayOrMissed(f.days, dayAfter(f.days, f.on, f.off)),
      actions: [waitIfStart(f.heat), { choose: [{ conditions: isOn, sequence: [{ action: "climate.set_temperature", target: { entity_id: f.heat }, data: { temperature: +f.warm } }] }],
        default: [{ action: "climate.set_temperature", target: { entity_id: f.heat }, data: { temperature: Math.max(7, +f.eco) } }] }], mode: "single" }) },
  { key: "window_heat", kind: "auto", icon: "window", title: "Heating pauses while a window is open", also: /window.*heat|heat.*window/i, needs: () => has(CLIM)() && has(WINDOWS)(),
    desc: "When a window or door stays open, the radiators you pick switch off, then go back to how they were once it's closed.",
    fields: [{ id: "windows", label: "Windows and doors", type: "entities", filter: WINDOWS, min: 1 }, { id: "heat", label: "Radiators or thermostats", type: "entities", filter: CLIM, min: 1 }, { id: "mins", label: "Once it's been open for", type: "number", unit: "minutes", def: 3, min: 1, max: 60 }],
    // The scene doesn't survive a restart, so a helper on the hub remembers which radiators were paused (their place in the list).
    prepare: () => helper("input_text", "Huso window heating"),
    build: (f) => {
      const back = [{ wait_template: "{{ wins | select('is_state', 'on') | list | count == 0 }}", timeout: "12:00:00", continue_on_timeout: true }, { delay: { minutes: 1 } }];
      const note = (value) => ({ action: "input_text.set_value", target: { entity_id: WINMEM }, data: { value } });
      return { variables: { wins: f.windows, heads: f.heat }, triggers: [{ trigger: "state", entity_id: f.windows, to: "on", for: mins(+f.mins) }, START], conditions: [],
        actions: [...onStart([
          { variables: { paused: `{% set ns = namespace(l=[]) %}{% for n in (states('${WINMEM}') if has_value('${WINMEM}') else '').split(',') if n[1:] | is_number and n[1:] | int < heads | count %}{% set ns.l = ns.l + [heads[n[1:] | int]] %}{% endfor %}{{ ns.l }}` } },
          tpl("paused | count > 0"), ...back, settled(f.heat),
          each("{{ paused }}", "is_state(repeat.item, 'off')", [{ action: "climate.turn_on", target: { entity_id: "{{ repeat.item }}" }, continue_on_error: true }])],
        [ { variables: { paused: "{{ heads | reject('is_state', ['off', 'unavailable', 'unknown']) | list }}" } }, tpl("paused | count > 0"),
          { action: "scene.create", data: { scene_id: "bushby_window_heat", snapshot_entities: "{{ paused }}" } },
          note("{% set ns = namespace(l=[]) %}{% for h in paused %}{% set ns.l = ns.l + ['h' ~ heads.index(h)] %}{% endfor %}{{ ns.l | join(',') }}"),
          { action: "climate.turn_off", target: { entity_id: "{{ paused }}" }, continue_on_error: true }, ...back,
          { action: "scene.turn_on", target: { entity_id: "scene.bushby_window_heat" } }]), note("")], mode: "single" };
    } },
];
// Sensors a home could add to get more alerts (shown as one line under the list).
const MISSING = [["leak sensor", LEAKS], ["smoke alarm", SMOKE], ["door sensor", DOORS], ["temperature sensor", TEMP], ["humidity sensor", HUM], ["smart plug with power reading", POWER], ["motion sensor", MOTION]];

const SVGI = {
  past: '<path d="M4 5v5h5"/><path d="M4.5 10a8 8 0 1 1-.3 4"/><path d="M12 8v4.5l3 1.8"/>',
  leak: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  smoke: '<path d="M12 22c4 0 7-2.7 7-6.5 0-3-2-5.5-3.5-7-.5 2-1.5 3-3 3.5.5-3-1-6.5-4-9 0 4-4.5 6.5-4.5 12C4 19.3 7.6 22 12 22z"/>',
  door: '<path d="M4 21h16"/><path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M14 12h.01"/>',
  away: '<path d="M14 3h5v18h-5"/><path d="M10 12H3"/><path d="m6 9-3 3 3 3"/>',
  cold: '<path d="M12 2v20"/><path d="m17 5-5 3-5-3"/><path d="m17 19-5-3-5 3"/><path d="M2 12h20"/><path d="m5 7 3 5-3 5"/><path d="m19 7-3 5 3 5"/>',
  damp: '<path d="M7 16a4 4 0 1 1 1-7.9A5 5 0 0 1 17.6 9 3.5 3.5 0 0 1 17 16z"/><path d="M8 19v1"/><path d="M12 19v2"/><path d="M16 19v1"/>',
  air: '<path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 16h7"/>',
  plug: '<path d="M9 2v6"/><path d="M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0z"/><path d="M12 18v4"/>',
  done: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  hub: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2"/><path d="M5 10v4"/>',
  offline: '<path d="M2 8.8a15 15 0 0 1 4.2-2.6"/><path d="M10.3 5.1A15 15 0 0 1 22 8.8"/><path d="M5 12.5a10 10 0 0 1 3.5-2"/><path d="M15.5 10.6a10 10 0 0 1 3.5 1.9"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M12 20h.01"/><path d="m3 3 18 18"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  sunset: '<path d="M3 18h18"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 6v3"/><path d="m5.6 10.6 1.4 1.4"/><path d="m18.4 10.6-1.4 1.4"/><path d="M9 22h6"/>',
  night: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  motion: '<circle cx="13" cy="4" r="2"/><path d="m9 21 2-6 3 3v3"/><path d="m6 12 3-3 4 1 3 3"/><path d="m11 15-1-5"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  custom: '<path d="M4 7h9"/><path d="M19 7h1"/><circle cx="16" cy="7" r="3"/><path d="M4 17h1"/><path d="M11 17h9"/><circle cx="8" cy="17" r="3"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/>',
  window: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M12 3v18"/><path d="M4 12h16"/>',
  heat: '<path d="M8 3c-1.5 2 1.5 3 0 5"/><path d="M12 3c-1.5 2 1.5 3 0 5"/><path d="M16 3c-1.5 2 1.5 3 0 5"/><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M7 11v10"/><path d="M12 11v10"/><path d="M17 11v10"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVGI[k] || SVGI.offline}</svg>`;
const lost = (err) => [1, 3].includes(err);
// The app may still be reconnecting after the phone was in another app: nothing was sent, so wait and try once more.
async function callHome(d, sv, data) {
  try { return await hass().callService(d, sv, data); }
  catch (err) { if (!lost(err)) throw err; await new Promise((r) => setTimeout(r, 4000)); return hass().callService(d, sv, data); }
}
const why = (err) => { const m = lost(err) ? "lost" : String((err && (err.message || err.code)) || err || ""); return /time|connect|socket|lost|network/i.test(m) ? "The connection to the home dropped. Try again in a moment." : "Home Assistant didn't accept that. Try again, or ask Huso."; };
const adminMsg = (err, what) => /401|403|unauthor|admin/i.test(String(err && (err.message || err.body || err.status_code || err)))
  ? `Only a Home Assistant admin can ${what} automations. Ask Huso, or sign in as an admin.`
  : `Couldn't ${what} it. ${why(err)}`;
const CSS_ESC = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/"/g, '\\"'));

// ---------- page ----------
const STYLE = `
.ba-open{font:inherit}
.ba-sheet{position:fixed;inset:0;z-index:50;background:rgba(15,27,45,.45);display:flex;justify-content:center}
.ba-card{width:100%;max-width:640px;height:100%;display:flex;flex-direction:column;background:#F8F5EF;color:#0F1B2D;font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-sizing:border-box;padding:calc(env(safe-area-inset-top,0px) + 14px) 16px calc(env(safe-area-inset-bottom,0px) + 12px)}
.ba-head{display:flex;align-items:center;gap:10px;margin-bottom:12px;padding-bottom:12px;border-bottom:3px solid #F2B33D}
.ba-head h2{flex:1;margin:0;font-size:22px}
.ba-back{border:1.5px solid #E6DCCB;background:#fff;color:#0F1B2D;border-radius:10px;height:42px;padding:0 14px;font:700 15px system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.ba-x{border:1.5px solid #E6DCCB;background:#FFFFFF;color:#0F1B2D;border-radius:12px;width:44px;height:44px;font-size:20px;cursor:pointer}
.ba-tabs{display:flex;gap:4px;margin-bottom:12px;background:#F4EFE6;border-radius:12px;padding:4px}
.ba-tab{flex:1;min-height:44px;padding:10px 6px;border-radius:9px;border:0;background:transparent;color:#5A6472;font:600 15px system-ui,sans-serif;cursor:pointer}
.ba-tab[aria-selected=true]{background:#FFFFFF;color:#0F1B2D;font-weight:700;box-shadow:0 1px 3px rgba(15,27,45,.15)}
.ba-tab:focus-visible,.ba-sw:focus-visible,.ba-btn:focus-visible,.ba-x:focus-visible,.ba-back:focus-visible,.ba-search:focus-visible,.ba-name:focus-visible{outline:3px solid #F2B33D;outline-offset:2px}
.ba-search{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:12px;border:1px solid #E6DCCB;background:#FFFFFF;color:#0F1B2D;font:inherit;margin-bottom:10px;outline:none}
.ba-list{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;display:grid;gap:8px;align-content:start;padding-bottom:8px}
.ba-intro{color:#5A6472;font-size:14px;margin:0 2px 4px}
.ba-item{background:#FFFFFF;border:1px solid #E6DCCB;border-radius:14px;padding:12px}
.ba-item.on{border-color:#F2B33D}
.ba-row{display:flex;align-items:center;gap:10px}
.ba-name{flex:1;min-width:0;background:none;border:0;padding:0;text-align:left;color:inherit;font:inherit;cursor:pointer}
.ba-name b{display:block;font-weight:650}
.ba-name small{color:#5A6472}
.ba-ico{flex:none;width:40px;height:40px;border-radius:11px;background:#F4EFE6;color:#13294B;display:grid;place-items:center}
.ba-sw{position:relative;width:50px;height:30px;flex:none;border-radius:15px;border:0;background:#B7C5CC;cursor:pointer;transition:background .2s}
.ba-sw::before{content:"";position:absolute;inset:-7px -2px}
.ba-sw::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;transition:left .2s}
.ba-sw[aria-checked=true]{background:#13294B}.ba-sw[aria-checked=true]::after{left:23px}
.ba-sw:disabled{opacity:.5}
.ba-btn{border:1px solid #E6DCCB;background:#fff;color:#0F1B2D;border-radius:10px;padding:9px 12px;font:600 14px system-ui,sans-serif;cursor:pointer;min-height:40px}
.ba-btn.go{background:#13294B;color:#fff;border-color:#13294B}
.ba-btn.del{color:#A3261C;border-color:rgba(163,38,28,.4)}
.ba-btn.add{border-style:dashed;color:#13294B;width:100%}
.ba-more{margin-top:12px;display:grid;gap:12px}
.ba-more p{margin:0;color:#5A6472;font-size:14px}
.ba-subs{margin-top:10px;display:grid;gap:6px}
.ba-sub{display:flex;align-items:center;gap:10px;border-top:1px solid #F4EFE6;padding-top:8px}
.ba-form{display:grid;gap:12px}
.ba-form label{display:grid;gap:6px;font-weight:600;font-size:14px}
.ba-form input[type=number],.ba-form input[type=time],.ba-form input[type=text],.ba-form select{padding:10px 12px;border-radius:12px;border:1px solid #E6DCCB;background:#FFFFFF;color:#0F1B2D;font:inherit}
.ba-picks{display:grid;gap:2px;max-height:220px;overflow:auto;background:#FFFFFF;border:1px solid #E6DCCB;border-radius:12px;padding:4px}
.ba-picks label{display:flex;gap:10px;align-items:center;font-weight:500;padding:7px 6px}
.ba-picks input,.ba-form input[type=checkbox]{width:20px;height:20px;accent-color:#13294B;flex:none}
.ba-form label.ba-check{display:flex;align-items:center;gap:10px;font-weight:500}
.ba-flabel{font-weight:600;font-size:14px;margin-bottom:6px}
.ba-note{color:#5A6472;font-size:13px}
.ba-also{background:#FFF7E6;border:1px solid #F0D9A8;border-radius:10px;padding:8px 10px;font-size:13px;color:#5A4410}
.ba-form [hidden]{display:none}
/* long device names must never push the page wider than the screen (Matt, 16 Dec 2026) */
.ba-list,.ba-subs,.ba-more,.ba-form,.ba-form label,.ba-picks,.ba-sum{grid-template-columns:minmax(0,1fr)}
.ba-list{overflow-x:hidden}
.ba-form select,.ba-form input[type=number],.ba-form input[type=time],.ba-form input[type=text]{width:100%;min-width:0;max-width:100%;box-sizing:border-box}
.ba-form select{text-overflow:ellipsis}
.ba-item,.ba-picks label,.ba-say,.ba-also,.ba-err,.ba-ok,.ba-desc{min-width:0;overflow-wrap:anywhere}
.ba-sum{display:grid;gap:8px}
.ba-say{background:#F4EFE6;border-radius:10px;padding:10px 12px;font-size:14px}
.ba-btns{display:flex;gap:8px;flex-wrap:wrap}
.ba-msg:empty{display:none}
.ba-err{color:#A3261C;font-size:14px}
.ba-ok{color:#13294B;font-size:14px}
.ba-empty{color:#5A6472;text-align:center;padding:30px 10px}
.ba-more-sensors{color:#5A6472;font-size:13px;padding:6px 4px}
.ba-card{position:relative}
.ba-focus .ba-tabs,.ba-focus .ba-back,.ba-focus .ba-item:not(.ba-now),.ba-focus .ba-intro,.ba-focus .ba-more-sensors,.ba-focus .ba-empty,.ba-focus .ba-now>.ba-row,.ba-focus .ba-now>.ba-subs,.ba-focus .ba-now .ba-more>p,.ba-focus [data-cancel]{display:none}
.ba-focus .ba-now{border:0;background:none;padding:0}.ba-focus .ba-more{margin:0}
.bg{background:#fff;border:1px solid #E6DCCB;border-radius:16px;padding:14px;display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
.bg h3{margin:0;font-size:13px;font-weight:700;color:#5A6472;text-transform:none}
.bg-sens{display:flex;align-items:center;gap:12px;width:100%;min-height:60px;padding:8px 10px;border:1.5px solid #E6DCCB;border-radius:14px;background:#fff;color:inherit;font:inherit;text-align:left;cursor:pointer}
.bg-t{flex:1;min-width:0}.bg-t b{display:block;font-size:17px;overflow-wrap:anywhere}.bg-t small{color:#5A6472;font-size:14px}
.bg-ch{flex:none;color:#13294B;font-weight:700;font-size:14px}
.bg-seg{display:flex;gap:4px;background:#F4EFE6;border-radius:14px;padding:4px}
.bg-seg button{flex:1;min-width:0;min-height:48px;border:0;border-radius:11px;background:transparent;color:#5A6472;font:600 15px/1.2 system-ui,sans-serif;cursor:pointer;padding:6px}
.bg-seg button[aria-checked=true]{background:#13294B;color:#fff}
.bg-level .ba-row{justify-content:space-between;gap:12px}
.bg-step{flex:none;width:56px;height:56px;border-radius:50%;border:1.5px solid #E6DCCB;background:#fff;color:#13294B;font:600 28px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none}
.bg-num{flex:1;min-width:0;display:flex;align-items:baseline;justify-content:center;gap:4px}
.ba-form .bg-num input[type=number]{flex:none!important;border:0;background:none;text-align:right;font:700 38px/1.1 system-ui,sans-serif;padding:4px 0;-moz-appearance:textfield;appearance:textfield}
.bg-num input::-webkit-inner-spin-button,.bg-num input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.bg-num .ba-note{font-size:20px;font-weight:600}
.bg .ba-picks{border:0;padding:0;max-height:none}
.bg .ba-picks label{min-height:48px;padding:4px 2px;font-size:16px;border-top:1px solid #F4EFE6}.bg .ba-picks>label:first-child{border-top:0}
.bg .ba-picks input,.ba-form .bg input[type=checkbox]{width:24px;height:24px}
.bg .ba-check{min-height:44px;font-size:16px}
.bg summary{cursor:pointer;font-weight:700;color:#13294B;min-height:44px;display:flex;align-items:center;list-style:none}.bg summary::-webkit-details-marker{display:none}
.bg summary::after{content:"";margin-left:auto;width:9px;height:9px;border:solid #13294B;border-width:0 2px 2px 0;transform:rotate(45deg) translate(-2px,-2px);margin-right:6px}.bg details[open]>summary::after,details.bg[open]>summary::after{transform:rotate(225deg)}
.bg-others summary{font-weight:600;font-size:15px;color:#5A6472}
.bg-more{padding:4px 14px}.bg-more[open]{padding-bottom:14px}.bg-more:not([open]){gap:0}
.bg-more>*:not(summary){margin-bottom:12px}
.bg-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}
.ba-focus .ba-say{font-size:16px;padding:14px;border-radius:16px}
.ba-focus .ba-btns{position:sticky;bottom:0;background:#F8F5EF;padding:10px 0 4px;margin:0}
.ba-focus .ba-btns .go{flex:1 0 100%;min-height:54px;font-size:17px;border-radius:14px}.ba-focus .ba-btns .ba-btn:not(.go){flex:1;min-height:46px}
.ba-focus .ba-msg{font-size:15px}
.bg-pick{position:absolute;inset:0;z-index:2;background:#F8F5EF;display:flex;flex-direction:column;padding:calc(env(safe-area-inset-top,0px) + 14px) 16px calc(env(safe-area-inset-bottom,0px) + 12px)}
.bg-kinds{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.bg-kinds button{display:flex;align-items:center;gap:6px;min-height:44px;padding:6px 14px 6px 10px;border-radius:22px;border:1.5px solid #E6DCCB;background:#fff;color:#0F1B2D;font:600 15px system-ui,sans-serif;cursor:pointer}
.bg-kinds button[aria-pressed=true]{background:#13294B;border-color:#13294B;color:#fff}
.bg-rows{flex:1;overflow:auto;margin:-6px;padding:6px;display:grid;gap:8px;align-content:start;grid-template-columns:minmax(0,1fr)}
.bg-rows button{display:flex;align-items:center;gap:12px;min-height:60px;padding:10px 16px;border-radius:14px;border:1.5px solid #E6DCCB;background:#fff;color:inherit;font:inherit;text-align:left;cursor:pointer}
.bg-rows b{flex:1;min-width:0;font-size:17px;overflow-wrap:anywhere}.bg-rows span{flex:none;color:#5A6472;font-size:16px}
.bg-rows button[aria-pressed=true]{border-color:#13294B;box-shadow:inset 0 0 0 1px #13294B}
.bg-sens:focus-visible,.bg-step:focus-visible,.bg-seg button:focus-visible,.bg-kinds button:focus-visible,.bg-rows button:focus-visible,.bg summary:focus-visible{outline:3px solid #F2B33D;outline-offset:2px}
.ba-focus .ba-list{padding-bottom:0}
.ba-habit{border-color:#F2B33D}.ba-habit p{margin:10px 0 2px;font-size:15px}.ba-habit .bg-t b{font-size:16px}.ba-habit .ba-btns{margin-top:10px}.ba-habit .ba-btns .ba-btn{flex:1 1 auto;min-height:46px}.ba-habit .ba-btns .go{flex:1 0 100%}
.ba-break{background:#F4EFE6;border-radius:14px;padding:10px 12px;margin:2px 0 8px;display:grid;gap:8px;font-size:15px}
.ba-break div{display:flex;flex-wrap:wrap;gap:8px}
.ba-break button{flex:1 1 auto;min-height:44px;padding:6px 14px;border:1.5px solid #13294B;border-radius:22px;background:#fff;color:#13294B;font:600 15px system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.ba-break button:disabled{opacity:.5}.ba-break button:focus-visible{outline:3px solid #F2B33D;outline-offset:2px}
.ba-rest{color:#8A5A00;font-weight:600}
.bg-look{display:flex;gap:10px;align-items:flex-start;padding:0 14px;font-size:15px;color:#3B4656}.bg-look[hidden]{display:none}
.bg-look svg{flex:none;width:20px;height:20px;margin-top:1px}
.bg-sub{margin:4px 0 0;font-size:15px;font-weight:700;color:#0F1B2D}
.bg-seg.sm button{font-size:14px;padding:6px 4px}
.ba-dot{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#F2B33D;color:#0F1B2D;font:700 12px/1 system-ui,sans-serif;margin-left:6px;vertical-align:1px}
#vMenu>.ba-dot{position:absolute;top:-6px;right:-6px;margin:0;border:2px solid #fff;min-width:24px;height:24px;border-radius:12px;pointer-events:none}
#bzmenu .ba-dot{margin-left:auto;min-width:24px;height:24px;border-radius:12px;font-size:13px}
.ba-day{margin:8px 2px 0;font-size:14px;font-weight:700;color:#5A6472}.ba-day:first-child{margin-top:0}
.ba-past .ba-row{align-items:flex-start;gap:12px}.ba-past b{font-size:16px}.ba-what{display:block;overflow-wrap:anywhere;margin:1px 0 3px}.ba-past small{font-size:13px}
@media (max-width:400px){.ba-tab{font-size:14px;padding:10px 2px}}
.ba-barred{display:none!important}
.ba-focus .ba-btns .ba-msg{flex:1 0 100%}
`;

let sheet = null, tab = "alert", query = "", openId = null, unsub = null;
const cfgCache = {};

function open(t) {
  if (barred()) { askHost().then(() => { if (!barred()) open(t); }); return; }
  if (t === "mine") t = "all";
  if (t === "alert" && !sheet && unseen()) t = "recent"; // something new: show it first
  if (t === "recent" && !recentLog()) t = "alert";
  if (!isHost) askHost();
  tab = t || tab;
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.className = "ba-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", "Alerts and automations");
    document.body.appendChild(sheet);
    document.addEventListener("keydown", onKey);
    unsub = B.onHass(() => { if (sheet && !sheet.querySelector(":focus") && !openId) render(true); });
    upgradeOld();
  }
  render();
}
function onKey(e) { if (e.key === "Escape" && sheet) close(); }
function close() { document.removeEventListener("keydown", onKey); if (unsub) unsub(); unsub = null; if (sheet) sheet.remove(); sheet = null; openId = null; window.__bushbyBack = null; }

function frame(body) {
  const keep = sheet.querySelector(".ba-list"), top = keep ? keep.scrollTop : 0;
  sheet.innerHTML = `<div class="ba-card">
    <div class="ba-head">${window.__bushbyBack ? `<button class="ba-back" type="button">‹ Menu</button>` : ""}<h2>Alerts &amp; automations</h2><button class="ba-x" type="button" aria-label="Close">✕</button></div>
    <div class="ba-tabs" role="tablist">
      ${recentLog() ? `<button class="ba-tab" role="tab" data-t="recent" aria-selected="${tab === "recent"}">Recent${unseen() ? `<i class="ba-dot">${unseen()}</i>` : ""}</button>` : ""}<button class="ba-tab" role="tab" data-t="alert" aria-selected="${tab === "alert"}">Alerts</button>
      <button class="ba-tab" role="tab" data-t="auto" aria-selected="${tab === "auto"}">Automations</button>
      <button class="ba-tab" role="tab" data-t="all" aria-selected="${tab === "all"}">All</button>
    </div>${body}</div>`;
  const l = sheet.querySelector(".ba-list"); if (l && keep) l.scrollTop = top;
  sheet.querySelector(".ba-x").onclick = close;
  const bk = sheet.querySelector(".ba-back");
  if (bk) bk.onclick = () => { const back = window.__bushbyBack; close(); if (back) back(); };
  sheet.querySelectorAll(".ba-tab").forEach((b) => (b.onclick = () => { tab = b.dataset.t; openId = null; query = ""; sheet.querySelector(".ba-list") && (sheet.querySelector(".ba-list").scrollTop = 0); render(); }));
}
function render(quiet) { if (!sheet) return; if (quiet && sheet.querySelector(".ba-form,.ba-break,.ba-habit")) return; tab === "recent" ? renderRecent() : tab === "all" ? renderAll(quiet) : renderStd(); }

// ---- the standard list ----
const autos = () => ents((id) => id.startsWith("automation."));
const cfgId = (id) => String((hass().states[id] || {}).attributes?.id || "");
function instances(key) {
  return autos().filter((id) => { const c = cfgId(id); return c === "bushby_std_" + key || c.startsWith("bushby_std_" + key + "__"); });
}
function others(t) { return autos().filter((id) => !cfgId(id).startsWith("bushby_std_") && t.also && t.also.test(nameOf(id))).map(nameOf); }

function renderStd() {
  const mine = (t) => hostDash && BY_HOST.includes(t.key) && !instances(t.key).length, list = STD.filter((t) => t.kind === tab && t.needs() && !mine(t));
  const intro = tab === "alert"
    ? `<p class="ba-intro">Choose what your phone is told about. Only alerts that work with the sensors in this home are shown.</p>`
    : `<p class="ba-intro">Choose what the home does by itself. Only choices that work with the devices in this home are shown.</p>`;
  const demo = B.demo ? `<p class="ba-intro"><b>Preview:</b> try the switches and settings. Nothing is saved or sent until your hub is installed.</p>` : "";
  const heat = tab === "auto" && ents(CLIM).length ? `<div class="ba-item"><div class="ba-row"><span class="ba-ico">${icon("heat")}</span><div class="ba-name" style="cursor:default"><b>Heating now</b><small>Turn a room up or down, or set the whole home to Comfort, Eco or Away.</small></div><button class="ba-btn go" type="button" data-climate>Open</button></div></div>` : "";
  const missing = tab === "alert" ? MISSING.filter(([, p]) => !ents(p).length).map(([n]) => n) : [];
  const more = missing.length ? `<div class="ba-more-sensors">More alerts appear here when the home has a ${esc(missing.join(", ").replace(/, ([^,]*)$/, " or $1"))}.</div>` : "";
  frame(`<div class="ba-list">${intro}${demo}${hostDash ? `<p class="ba-also">Booking heating and the door, cold and low battery alerts are set in <b>Huso Host</b>.</p>` : ""}${heat}${tab === "auto" ? spotCard() : ""}${list.map(card).join("") || `<div class="ba-empty">Nothing here yet for this home's devices.</div>`}${more}</div>`);
  const cl = sheet.querySelector("[data-climate]");
  if (cl) cl.onclick = openClimate;
  wireSpot();
  list.forEach(wireCard);
  if (tab === "auto" && !openId) { fillLast(); showHabit(); }
}
// What it last did. An automation's line is filled in once the logbook has answered.
function lastLine(t, id) {
  const p = pausedItem(id); if (p) return `<span class="ba-rest">${esc(pausedText(p))}</span>`;
  return t.kind === "alert" ? esc(lastSent(id, t)) : `<span data-last="${esc(id)}">${esc(didText(id, didCache && didCache[id]))}</span>`;
}
function card(t) {
  const ins = instances(t.key);
  const on = ins.some((id) => hass().states[id].state === "on");
  const status = !ins.length ? "Off" : t.multi ? `${ins.filter((id) => hass().states[id].state === "on").length} of ${ins.length} on` : on ? "On" : "Off";
  const sw = t.multi ? "" : `<button class="ba-sw" type="button" role="switch" aria-checked="${on}" aria-label="${esc(t.title)}"></button>`;
  const isOpen = openId === t.key || (openId || "").startsWith("new:" + t.key) || ins.some((id) => openId === cfgId(id));
  const subs = t.multi ? `<div class="ba-subs">${ins.map((id) => `<div class="ba-sub" data-sub="${esc(cfgId(id))}"><button class="ba-name" type="button" data-edit="${esc(cfgId(id))}"><b>${esc(nameOf(id).replace(t.title + ": ", ""))}</b><small>${lastLine(t, id)} · tap to change</small></button><button class="ba-sw" type="button" role="switch" aria-checked="${hass().states[id].state === "on"}" aria-label="${esc(nameOf(id))}" data-ent="${esc(id)}"></button></div>`).join("")}<button class="ba-btn add" type="button" data-new>+ ${t.addLabel || (ins.length ? "Add another" : "Set one up")}</button></div>` : "";
  return `<div class="ba-item${on ? " on" : ""}" data-k="${t.key}">
    <div class="ba-row"><span class="ba-ico">${icon(t.icon)}</span><button class="ba-name" type="button" data-toggle aria-expanded="${isOpen && !t.multi}"><b>${esc(t.show && has(EXTRA)() ? t.show : t.title)}</b><small>${t.multi || !ins.length ? status : pausedItem(ins[0]) ? lastLine(t, ins[0]) : on && (t.kind === "alert" || didCache) ? "On · " + lastLine(t, ins[0]) : status}${t.multi ? "" : " · settings"}</small></button>${sw}</div>
    ${subs}<div class="ba-slot"></div></div>`;
}
function wireCard(t) {
  const el = sheet.querySelector(`.ba-item[data-k="${t.key}"]`); if (!el) return;
  const ins = instances(t.key);
  el.querySelector("[data-toggle]").onclick = () => {
    if (t.multi) { openId = openId && openId.startsWith("new:" + t.key) ? null : "new:" + t.key; }
    else openId = openId === t.key ? null : t.key;
    render();
  };
  const sw = el.querySelector(".ba-row .ba-sw");
  if (sw) sw.onclick = async () => {
    const id = ins[0], on = sw.getAttribute("aria-checked") === "true";
    if (id) return flip(t, id, sw, el.querySelector(".ba-row"), el);
    // Not set up yet: switch on straight away with the standard settings when they're complete, else open settings.
    const vals = others(t).length ? null : await defaults(t); // the home already does something similar: show the warning first
    if (!vals) { openId = t.key; render(); return; }
    sw.disabled = true;
    try {
      await save(t, "bushby_std_" + t.key, vals);
      setTimeout(() => { render(); const e2 = sheet && sheet.querySelector(`.ba-item[data-k="${t.key}"]`); if (e2) say(e2, "Switched on with the standard settings. Tap the name to change them.", true); }, 400);
    }
    catch (err) { sw.disabled = false; say(el, adminMsg(err, "add")); }
  };
  el.querySelectorAll(".ba-sub .ba-sw").forEach((b) => (b.onclick = () => flip(t, b.dataset.ent, b, b.closest(".ba-sub"), el)));
  el.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => { openId = openId === b.dataset.edit ? null : b.dataset.edit; render(); }));
  const nb = el.querySelector("[data-new]"); if (nb) nb.onclick = () => { openId = "new:" + t.key; render(); };
  // settings form
  if (!t.multi && openId === t.key) form(t, el, ins[0] ? cfgId(ins[0]) : null);
  if (t.multi && openId === "new:" + t.key) form(t, el, null);
  if (t.multi && ins.some((id) => cfgId(id) === openId)) form(t, el, openId);
}
function say(el, msg, ok) {
  let m = el.querySelector(":scope > .ba-msg");
  if (!m) { m = document.createElement("div"); el.appendChild(m); }
  m.className = "ba-msg " + (ok ? "ba-ok" : "ba-err"); m.textContent = msg;
}

async function defaults(t) {
  const v = {};
  for (const f of t.fields) {
    if (f.needs && !f.needs()) continue;
    if (f.type === "phones") { v.phones = defaultPhones(await phones()); if (!v.phones.length) return null; }
    else if (f.type === "entities") { v[f.id] = ents(f.filter).filter(f.pre || (() => true)); if (v[f.id].length < (f.min || 0)) return null; }
    else if (f.type === "entity") { if (!f.optional) return null; v[f.id] = ""; }
    else if (f.def === "" && !f.optional) return null;
    else v[f.id] = f.def;
  }
  return v;
}
async function current(cid) {
  if (!cid) return null;
  if (cfgCache[cid]) return cfgCache[cid];
  const id = autos().find((x) => cfgId(x) === cid);
  try { const r = await hass().callWS({ type: "automation/config", entity_id: id }); cfgCache[cid] = (r && r.config && r.config.variables && r.config.variables.bushby && r.config.variables.bushby.vals) || {}; }
  catch (e) { cfgCache[cid] = {}; }
  return cfgCache[cid];
}
const STD_V = 2; // 2 (16 Dec 2026): checks again after a hub restart
async function save(t, cid, vals) {
  if (t.prepare) await t.prepare();
  const built = t.build(vals);
  const alias = t.title + (t.title2 ? ": " + t.title2(vals) : "");
  const cfg = { id: cid, alias, description: "Bushby standard " + (t.kind === "alert" ? "alert" : "automation") + ". " + t.desc + " Change it on the Alerts & automations page in the Huso app.",
    ...built, variables: Object.assign({}, built.variables || {}, { bushby: { key: t.key, v: STD_V, vals } }) };
  await hass().callApi("POST", "config/automation/config/" + cid, cfg);
  cfgCache[cid] = vals;
}

// Standard choices saved by an older page are saved again the new way, once, when an admin opens this page.
// One that somebody has changed by hand in Home Assistant, or that is running now, is left alone.
let upgrading = false;
async function upgradeOld() {
  const me = hass().user; // the Huso app's own connection has no user: then try, and stop at the first refusal
  if (upgrading || B.demo || (me && !me.is_admin)) return;
  upgrading = true;
  for (const t of STD) for (const id of t.key.startsWith("custom") ? [] : instances(t.key)) {
    try {
      const { config: c } = await hass().callWS({ type: "automation/config", entity_id: id }), b = c && c.variables && c.variables.bushby;
      if (!b || !b.vals || b.v >= STD_V || (hass().states[id].attributes.current || 0) > 0) continue;
      const old = JSON.stringify(c.triggers), now = JSON.stringify(t.build(b.vals).triggers.filter((x) => x.id !== "start"));
      if (old !== now) { console.info("Huso: left as it is, changed by hand:", id); continue; }
      await save(t, cfgId(id), b.vals);
    } catch (e) { console.info("Huso: couldn't bring up to date:", id, e && e.message); if (/401|403|unauthor/i.test(String((e && (e.status_code || e.message)) || e))) { upgrading = false; return; } }
  }
  upgrading = false;
}

// A level that's already been passed won't be crossed again, so look at it once straight after saving.
async function runSaved(cid) {
  if (B.demo) return;
  for (let i = 0; i < 10; i++) {
    const id = autos().find((x) => cfgId(x) === cid);
    if (id) { try { await hass().callService("automation", "trigger", { entity_id: id }); } catch (e) { /* saved either way; it runs at the next change */ } return; }
    await new Promise((r) => setTimeout(r, 300));
  }
}

// ---------- Recent: the alerts this home has sent to phones (Matt, 16 Dec 2026: "we should be able to see notifications in the app") ----------
// Kept by the hub in sensor.huso_alerts_sent (bushby_updates.yaml 2026-12-16c): newest first, whoever sent them. null = the hub doesn't keep one yet.
const RECENT = "sensor.huso_alerts_sent";
const demoLog = () => { const at = (h) => new Date(Date.now() - h * 36e5).toISOString(); return [{ t: at(2), title: "Too cold", msg: "Bedroom temperature is 7.5 °C. Check the heating.", to: ["bushby_phone"] }, { t: at(27), title: "Low battery", msg: "Front door sensor is at 15%. Change it soon.", to: ["bushby_phone"] }]; };
// Holiday lets (a home with a Guests staying switch), Matt 16 Dec 2026:
//  - guests never get this page: any login can switch automations off, and a leak alert must not be one tap away on the tablet.
//    It stays hidden until the hub has said this login is an admin.
//  - no Recent list: the hub doesn't keep one there, because alerts can mention bookings and nothing is written down about guests.
//  - where the Huso Host dashboard runs the booking rules, the choices it already covers are left to it, so nothing is sent or set twice.
const isLet = () => !B.demo && !!(hass() && hass().states && hass().states["input_boolean.guests_staying"]);
let isHost = false, hostDash = false;
const BY_HOST = ["door_open", "door_away", "cold", "battery", "heat_schedule"];
const barred = () => isLet() && !isHost;
async function askHost() {
  if (!isLet() || isHost) return;
  try { const u = await hass().callWS({ type: "auth/current_user" }); isHost = !!(u && u.is_admin); } catch (e) { /* stays hidden */ }
  if (isHost) { try { await hass().callWS({ type: "huso_host/guest" }); hostDash = true; } catch (e) { hostDash = false; } }
  badges();
}
function recentLog() {
  if (B.demo) return demoLog();
  if (isLet()) return null;
  const s = hass() && hass().states && hass().states[RECENT]; if (!s) return null;
  return Array.isArray(s.attributes.log) ? s.attributes.log : [];
}
const SEEN = "huso:alerts-seen:" + location.host;
let seenAt = null; // when this phone last looked at the list; kept here too in case the phone won't store it
const lastSeen = () => { if (seenAt === null) { try { seenAt = +localStorage.getItem(SEEN) || 0; } catch (e) { seenAt = 0; } if (!seenAt) markSeen(); } return seenAt; };
function markSeen() { seenAt = Date.now(); try { localStorage.setItem(SEEN, String(seenAt)); } catch (e) { /* private mode */ } }
const unseen = () => { if (B.demo) return 0; const l = recentLog(), at = l ? lastSeen() : 0; return l ? l.filter((x) => Date.parse(x.t) > at && !isTest(x)).length : 0; };
const isTest = (x) => /: test$/i.test(x.title);
const sinceHome = (t) => { const h = homeName() + ": "; return t.startsWith(h) ? t.slice(h.length).replace(/^./, (c) => c.toUpperCase()) : t; };
// Which picture: from the words, since any automation can send an alert.
const alertIcon = (x) => { const w = x.title + " " + x.msg, m = [[/smoke|carbon monoxide|\bgas\b/i, "smoke"], [/leak|\bwet\b|water/i, "leak"], [/batter/i, "battery"], [/cold|frost/i, "cold"], [/damp|humid/i, "damp"], [/co₂|co2|stuffy/i, "air"], [/door|window/i, "door"], [/iron|left on|plug|power/i, "plug"], [/heating|boiler|temperature/i, "heat"], [/motion|movement/i, "motion"], [/offline|respond|broadband|internet/i, "offline"]].find(([r]) => r.test(w)); return icon(m ? m[1] : "bell"); };
const dayOf = (d) => { const k = (x) => x.toDateString(), y = new Date(); y.setDate(y.getDate() - 1); return k(d) === k(new Date()) ? "Today" : k(d) === k(y) ? "Yesterday" : d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); };
function renderRecent() {
  const log = recentLog() || [], at = B.demo ? Date.now() : lastSeen(), rows = [];
  for (const x of log) { // the same alert again and again (a leak repeats every 5 minutes) is one line
    const p = rows[rows.length - 1];
    if (p && p.title === x.title && p.msg === x.msg && dayOf(new Date(p.t)) === dayOf(new Date(x.t))) { p.n++; continue; }
    rows.push(Object.assign({ n: 1, fresh: Date.parse(x.t) > at && !isTest(x) }, x));
  }
  const who = (to) => { let own = ""; return [...new Set((to || []).map((s) => phoneLabel("mobile_app_" + s)))].map((l) => { const o = (l.match(/^\S+'s? /) || [""])[0], r = o && o === own ? l.slice(o.length) : l; own = o; return r; }).join(", ").replace(/, ([^,]*)$/, " and $1"); };
  let day = "";
  const html = rows.map((x) => {
    const d = new Date(x.t), n = dayOf(d), head = n !== day ? `<h3 class="ba-day">${esc((day = n))}</h3>` : "";
    return `${head}<div class="ba-item ba-past${x.fresh ? " on" : ""}"><div class="ba-row"><span class="ba-ico">${alertIcon(x)}</span><div class="bg-t"><b>${esc(sinceHome(x.title) || "Alert")}</b><span class="ba-what">${esc(x.msg)}</span><small>${d.toTimeString().slice(0, 5)}${x.n > 1 ? ` · sent ${x.n} times` : ""} · ${esc(who(x.to))}</small></div></div></div>`;
  }).join("");
  frame(`<div class="ba-list">${html || `<div class="ba-empty"><b>No alerts yet</b><br>When this home sends an alert to a phone, it shows here too.</div>`}${html ? `<div class="ba-more-sensors">The last 30 alerts are kept.</div>` : ""}</div>`);
  if (!B.demo) { markSeen(); badges(); const dot = sheet.querySelector(".ba-dot"); if (dot) dot.remove(); }
}
// A small number on the Menu button and its Alerts & automations line, until the list has been looked at.
function badges() {
  if (isLet()) { // the Menu line and the button
    const off = barred(), row = [...document.querySelectorAll("#bzmenu .mi")].find((e) => /Alerts & automations/.test(e.textContent));
    for (const e of [row, document.getElementById("vAlerts"), ...document.querySelectorAll(".ba-open")]) if (e) e.classList.toggle("ba-barred", off);
    if (off && sheet) close();
  }
  const n = unseen(), put = (el) => { if (!el) return; let b = el.querySelector(":scope > .ba-dot"); if (!n) { if (b) b.remove(); return; } if (!b) { b = document.createElement("i"); b.className = "ba-dot"; el.appendChild(b); if (getComputedStyle(el).position === "static") el.style.position = "relative"; } const t = n > 9 ? "9+" : String(n); if (b.textContent !== t) { b.textContent = t; b.setAttribute("aria-label", n + " new alerts"); } };
  put(document.getElementById("vMenu"));
  put([...document.querySelectorAll("#bzmenu .mi")].find((e) => /Alerts & automations/.test(e.textContent)));
}

const whenWas = (ms) => { const d = new Date(ms), n = dayOf(d), t = d.toTimeString().slice(0, 5), days = (Date.now() - ms) / 864e5; return (n === "Today" || n === "Yesterday" ? n.toLowerCase() : d.toLocaleDateString("en-GB", days < 6 ? { weekday: "long" } : { day: "numeric", month: "long" })) + " " + t; };
// Alerts: from the hub's own list of what went to phones, so a check that sent nothing isn't called a run.
function lastSent(id, t) {
  const log = B.demo ? null : recentLog(), s = hass().states[id]; if (!s) return "";
  if (!log) return s.attributes.last_triggered ? ago(s.attributes.last_triggered).replace(/^Ran/, "Last checked") : "Not set off yet";
  const title = homeName() + ": " + nameOf(id).replace(t.title + ": ", "");
  const x = log.find((e) => !isTest(e) && (e.by ? e.by === id : t.multi && e.title === title));
  return x ? "Sent " + whenWas(Date.parse(x.t)) : log.length >= 30 ? "Nothing sent lately" : "Nothing sent yet";
}
// Automations: from the home's own logbook, counting only what this one really switched in the last 7 days.
let didCache = null, didAt = 0, didBusy = null;
async function whatHappened() {
  if (B.demo) return null;
  if (didCache && Date.now() - didAt < 60000) return didCache;
  return didBusy || (didBusy = (async () => {
    const out = {}, want = new Set();
    try {
      for (const t of STD) if (t.kind === "auto") for (const id of instances(t.key)) {
        const v = (await current(cfgId(id))) || {}, d = [].concat(...Object.values(v)).filter((x) => /^(light|switch|fan|humidifier|cover|vacuum|lock|media_player)\./.test(x));
        if (d.length) { out[id] = { n: 0 }; d.forEach((x) => want.add(x)); }
      }
      if (want.size) for (const e of await hass().callWS({ type: "logbook/get_events", start_time: new Date(Date.now() - 7 * 864e5).toISOString(), entity_ids: [...want] }))
        if (out[e.context_entity_id] && normState(e.entity_id, e.state)) { const o = out[e.context_entity_id]; o.n++; if (!(o.at > e.when * 1000)) { o.at = e.when * 1000; o.state = normState(e.entity_id, e.state); o.what = e.entity_id; } }
      didCache = out; didAt = Date.now();
    } catch (e) { didCache = null; }
    didBusy = null; return didCache;
  })());
}
const didText = (id, o) => (o ? (o.at ? `${nameOf(o.what)} ${{ cover: { on: "opened", off: "closed" }, lock: { on: "locked", off: "unlocked" }, vacuum: { on: "started", off: "finished" } }[o.what.split(".")[0]]?.[o.state] || o.state} ${whenWas(o.at)}` : "Nothing switched in the last 7 days") : ago((hass().states[id] || { attributes: {} }).attributes.last_triggered));
async function fillLast() {
  if (!sheet || tab !== "auto") return;
  const all = await whatHappened(); if (!sheet || !all) return;
  sheet.querySelectorAll("[data-last]").forEach((e) => { const x = didText(e.dataset.last, all[e.dataset.last]); if (e.textContent !== x) e.textContent = x; });
}

// Pausing is kept by the hub (sensor.huso_paused_alerts, bushby_updates.yaml 2026-12-16e), so it ends even if no phone is open.
const PAUSE = "script.huso_pause_alert";
const pausedItem = (id) => { const s = hass().states["sensor.huso_paused_alerts"], a = hass().states[id]; return s && a && a.state === "off" ? (s.attributes.list || []).find((x) => x.id === id) : null; };
const pausedText = (p) => (p.back ? "Paused until you're back" : "Paused until " + (dayOf(new Date(p.until)) === "Today" ? "" : "tomorrow ") + new Date(p.until).toTimeString().slice(0, 5));
async function canPause(t, id) {
  if (B.demo || t.kind !== "alert" || ["leak", "smoke"].includes(t.key) || !hass().states[PAUSE]) return false;
  if (t.key !== "custom_alert") return true;
  const v = (await current(cfgId(id))) || {};
  return !!v.sensor && CUSTOM_SENSOR(v.sensor) && !LEAKS(v.sensor); // not sure what it watches: don't offer it
}
async function pause(id, hours, back) {
  const v = cfgCache[cfgId(id)] || {};
  await callHome("script", "huso_pause_alert", { alert: id, hours, back: !!back, again: !!v.sensor && isLevel(v) });
}
// Switching an alert off asks, underneath, whether it was only for a while.
async function offerPause(t, id, host) {
  if (!(await canPause(t, id)) || !sheet || !host.isConnected || (hass().states[id] || {}).state === "on" && !host.off) return;
  const old = sheet.querySelector(".ba-break"); if (old) old.remove();
  const d = document.createElement("div"); d.className = "ba-break"; d.setAttribute("role", "group"); d.setAttribute("aria-label", "Only for a while?");
  d.innerHTML = `<span>Off. Only for a while?</span><div><button type="button" data-h="1">1 hour</button><button type="button" data-h="24">1 day</button>${hasPeople() ? `<button type="button" data-h="0">Until I'm back</button>` : ""}</div>`;
  d.querySelectorAll("button").forEach((b) => (b.onclick = async () => {
    d.querySelectorAll("button").forEach((x) => (x.disabled = true));
    try { await pause(id, +b.dataset.h, b.dataset.h === "0"); setTimeout(() => render(), 500); }
    catch (err) { d.querySelector("span").textContent = "It's off, but couldn't be paused. " + why(err); }
  }));
  host.after(d);
}
// One place for an automation's switch: ends a pause if there is one, and offers one when an alert goes off.
async function flip(t, id, sw, host, el) {
  const on = sw.getAttribute("aria-checked") === "true"; sw.setAttribute("aria-checked", String(!on));
  const b = sheet.querySelector(".ba-break"); if (b) b.remove();
  try {
    if (!on && pausedItem(id)) { await pause(id, 0, false); setTimeout(() => render(), 500); }
    else await hass().callService("automation", on ? "turn_off" : "turn_on", { entity_id: id });
    if (on) { host.off = true; offerPause(t, id, host); } else host.off = false;
  } catch (err) { sw.setAttribute("aria-checked", String(on)); say(el, "Couldn't switch it. " + why(err)); }
}

// "In the last 7 days this would have happened 3 times": plays the sensor's own history through the choices on screen.
// spans: [from, to, state] in ms; a sensor that was offline keeps its last reading, as it does for the real thing.
const histCache = {};
function history(id, want) {
  const days = want || (dc(id) === "power" ? 2 : 7), key = id + days + Math.floor(Date.now() / 6e5);
  return histCache[key] || (histCache[key] = (async () => {
    const t0 = Date.now() - days * 864e5, r = await hass().callWS({ type: "history/history_during_period", start_time: new Date(t0).toISOString(), entity_ids: [id], minimal_response: true, no_attributes: true, significant_changes_only: false });
    const out = [];
    for (const x of (r && r[id]) || []) {
      const s = x.s !== undefined ? x.s : x.state, at = Math.max(t0, x.lu ? x.lu * 1000 : x.lc ? x.lc * 1000 : Date.parse(x.last_updated || x.last_changed));
      if (s === "unavailable" || s === "unknown" || isNaN(at)) continue;
      const p = out[out.length - 1]; if (p && p[2] === s) continue;
      if (p) p[1] = at; out.push([at, Date.now(), s]);
    }
    return out;
  })().catch((e) => { delete histCache[key]; throw e; }));
}
const stretches = (spans, yes) => { const o = []; for (const [a, b, s] of spans) { const y = yes(s), p = o[o.length - 1]; if (!y) continue; if (p && p[1] === a) p[1] = b; else o.push([a, b]); } return o; };
function wouldHave(f, spans, whoSpans) {
  const level = isLevel(f), n = +f.level, w = whoOf(f), hold = (+f.mins || 0) * 6e4, t0 = spans[0][0];
  const hits = stretches(spans, level ? (s) => (f.when === "above" ? +s > n : +s < n) : (s) => s === f.when), who = w && whoSpans ? stretches(whoSpans, w.yes) : null;
  const hm = (ms) => new Date(ms).toTimeString().slice(0, 5), win = !!(f.from && f.to);
  const inWin = (ms) => { const t = hm(ms); return !win || (f.from < f.to ? t >= f.from && t < f.to : t >= f.from || t < f.to); };
  const inWho = (ms) => !who || who.some(([a, b]) => ms >= a && ms < b);
  const at = new Set();
  for (const [a, b] of hits) {
    const go = a + hold;
    if (a > t0 && go < b) at.add(go); // already so when the history starts: not a new one
    if (win) for (const d = new Date(Math.max(a, t0)); ; d.setDate(d.getDate() + 1)) { const [h, m] = f.from.split(":"); d.setHours(+h, +m, 0, 0); if (+d >= b) break; if (+d >= a && +d > t0) at.add(+d); }
    if (who && (level || !f.phones)) for (const [x, y] of who) { const g = x + 12e4; if (x > t0 && g < y && g >= a && g < b) at.add(g); }
  }
  // once it has happened it can't happen again until the reading has gone back, so count one per stretch and day
  const good = [...at].filter((ms) => inWin(ms) && inWho(ms)).sort((x, y) => x - y), one = [];
  for (const ms of good) { const s = hits.find(([a, b]) => ms >= a && ms < b); if (!one.some((o) => hits.find(([a, b]) => o >= a && o < b) === s && (!win || dayOf(new Date(o)) === dayOf(new Date(ms))))) one.push(ms); }
  const nums = level ? spans.map((s) => +s[2]).filter((x) => !isNaN(x)) : [];
  return { n: one.length, last: one[one.length - 1], days: (Date.now() - t0) / 864e5, low: Math.min(...nums), high: Math.max(...nums) };
}
async function lookBack(f, alert) {
  const spans = await history(f.sensor); if (!spans.length) return null;
  const w = whoOf(f), r = wouldHave(f, spans, w ? await history(w.src) : null);
  const d = Math.round(r.days), span = d < 1 ? "Since this sensor was added" : d === 1 ? "In the last day" : `In the last ${d} days`;
  const did = alert ? "this would have alerted you" : `this would have switched ${f.act === "Switch on" ? "on" : "off"}`;
  if (!r.n) return { text: `${span} ${did.replace("would have", "wouldn't have")}.` + (isLevel(f) && (f.when === "above" ? r.high > +f.level : r.low < +f.level) ? ` It did go ${f.when} ${withUnit(+f.level, f.sensor)}, but not ${[+f.mins ? "for long enough" : "", w || f.from ? "at the right time" : ""].filter(Boolean).join(" or ") || "since it was last back to normal"}.` : isLevel(f) && isFinite(r.low) ? ` The ${f.when === "above" ? "highest" : "lowest"} was ${withUnit(Math.round((f.when === "above" ? r.high : r.low) * 10) / 10, f.sensor)}.` : "") };
  return { text: `${span} ${did} ${r.n === 1 ? "once" : r.n === 2 ? "twice" : r.n + " times"}${r.n === 1 ? ":" : ", last"} ${whenWas(r.last)}.`, lots: r.n > d * 5 && r.n > 5 };
}
// The line under the sentence. Quiet if the home keeps no history or doesn't answer.
function lookLine(el, alert) {
  let timer = null, turn = 0;
  return (f, bad) => {
    clearTimeout(timer); const me = ++turn;
    if (B.demo || bad || !f.sensor) { el.hidden = true; return; }
    timer = setTimeout(async () => {
      let r = null; try { r = await lookBack(f, alert); } catch (e) { /* no history */ }
      if (me !== turn) return;
      el.hidden = !r; if (r) el.innerHTML = `${icon("past")}<span>${esc(r.text)}${r.lots ? ` <b>That's a lot.</b> Try ${isLevel(f) ? "another level, or " : ""}a longer time under More options.` : ""}</span>`;
    }, 350);
  };
}

// ---------- "spots your habits" (Matt, 16 Dec 2026; "thought it would spot all habits", the same day) ----------
// Off until somebody in the home switches it on (Matt: "it has to have an option to activate it. Some people won't want it").
// The switch is kept on the hub, so it's the same for everyone in the home. While it's off nothing is looked at.
// Looks at what people did by hand in the last 10 days, in this home's own logbook and history, and offers to do it for them:
//   time   things switched, opened, locked or started at the same time most days
//   leave  things switched off on the way out, and arrive: lights switched on after getting home in the dark
//   after  things switched just after a door opens or closes, or somebody moves
//   level  plugs and fans switched when a room gets damp, stuffy, hot or cold
//   heat   radiators turned up and down by hand at the same times
// It's worked out here on the screen each time: nothing is stored and nothing leaves the home.
// Homes only. In a holiday let those would be the guests' habits, so it never looks.
const HAB_DAYS = 10, HAB_WIN = 20, DAY = 864e5; // minutes either side of the usual time
const dayStart = 4 * 60; // a late night belongs to the day before
const median = (l) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];
// One word for what a device did, whatever kind it is. null: not something to copy.
function normState(id, s) {
  const d = id.split(".")[0];
  if (d === "cover") return /^open/.test(s) ? "on" : /^clos/.test(s) ? "off" : null;
  if (d === "lock") return s === "locked" ? "on" : s === "unlocked" ? "off" : null;
  if (d === "vacuum") return s === "cleaning" ? "on" : /^(docked|idle|returning)$/.test(s) ? "off" : null;
  if (d === "media_player") return s === "off" || s === "standby" ? "off" : /^(on|idle|playing|paused|buffering)$/.test(s) ? "on" : null;
  return /^(on|off)$/.test(s) ? s : null;
}
// What people did: [{id, act, t (ms), k (day), m (minutes after 04:00), wd, hand, user, v}]
const stamp = (t) => { const d = new Date(t), day = new Date(t - dayStart * 6e4); return { t, m: (d.getHours() * 60 + d.getMinutes() - dayStart + 1440) % 1440, k: day.toDateString(), wd: (day.getDay() + 6) % 7 }; };
function readActs(events) {
  const prev = {}, acts = [];
  for (const e of events) {
    const s = normState(e.entity_id, e.state), was = prev[e.entity_id];
    if (s === null) { if (/^(unavailable|unknown)$/.test(e.state)) prev[e.entity_id] = "gone"; continue; }
    prev[e.entity_id] = s; if (was === s) continue;
    if (was === "gone") continue; // a device coming back isn't somebody switching it
    acts.push(Object.assign({ id: e.entity_id, act: s, hand: !/^(automation|script)$/.test(e.context_domain || "") && !e.context_entity_id, user: !!e.context_user_id }, stamp(e.when * 1000)));
  }
  // The same minute again and again with nobody's name on it: a timer inside the device.
  for (const x of acts) if (x.hand && !x.user) {
    const like = acts.filter((y) => y.hand && !y.user && y.id === x.id && y.act === x.act && Math.abs(y.m - x.m) <= HAB_WIN), same = like.filter((y) => Math.abs(y.m - x.m) <= 1);
    x.machine = new Set(same.map((y) => y.k)).size >= 3 && same.length >= like.length * 0.7;
  }
  for (const x of acts) if (x.machine) x.hand = false;
  return acts;
}
const kindOfThing = (id) => { const d = id.split(".")[0]; return ["cover", "lock", "vacuum"].includes(d) ? d : ""; };
const KINDS = [["Every day", () => true], ["Weekdays", (w) => w < 5], ["Weekends", (w) => w > 4]];
function findTimes(acts) {
  const by = {}; for (const x of acts) { const b = (by[x.id + "|" + x.act] = by[x.id + "|" + x.act] || { hand: [], auto: [] }); (x.hand ? b.hand : b.auto).push(x); }
  const days = [...new Set(acts.filter((x) => x.hand).map((x) => x.k + "|" + x.wd))].map((s) => +s.split("|")[1]), count = (f) => days.filter(f).length, found = [];
  for (const key of Object.keys(by)) {
    const [id, state] = key.split("|"), { hand, auto } = by[key]; let best = null; if (!worthIt({ ids: [id], state })) continue;
    for (const [name, f] of KINDS) {
      const h = hand.filter((x) => f(x.wd)), all = count(f); if (all < 3) continue;
      if (name === "Every day" && (!count((w) => w > 4) || !h.some((x) => x.wd > 4))) continue; // never seen at a weekend: don't claim it
      for (const c of h) {
        const near = {}; for (const x of h) if (Math.abs(x.m - c.m) <= HAB_WIN && !(near[x.k] && Math.abs(near[x.k].m - c.m) <= Math.abs(x.m - c.m))) near[x.k] = x;
        const l = Object.values(near), ms = l.map((x) => x.m).sort((a, b) => a - b), n = l.length;
        if (n < 3 || n / all < 0.6 || ms[n - 1] - ms[0] < 3) continue; // on the dot every time: a timer somewhere already does it
        const mid = median(ms), score = n * (n / all);
        if (auto.filter((x) => f(x.wd) && Math.abs(x.m - mid) <= 45).length >= 2) continue; // an automation here already does it
        if (!best || score > best.score + 0.01) best = { ids: [id], state, days: name, m: mid, n, all, score, v: l[0].v === undefined ? undefined : Math.round(median(l.map((x) => x.v)) * 2) / 2 };
      }
    }
    if (best) found.push(best);
  }
  // done together: one offer
  found.sort((a, b) => b.score - a.score); const out = [];
  for (const h of found) { const g = out.find((o) => o.state === h.state && o.days === h.days && o.v === h.v && kindOfThing(o.ids[0]) === kindOfThing(h.ids[0]) && Math.abs(o.m - h.m) <= 10); if (g) { g.ids.push(...h.ids); g.n = Math.min(g.n, h.n); } else out.push(h); }
  const hm = (m) => { const t = (Math.round((m + dayStart) / 5) * 5) % 1440; return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"); };
  const res = out.filter((o) => o.m < 1200).map((o) => ({ kind: "time", ids: o.ids, state: o.state, days: o.days, at: hm(o.m), n: o.n, all: o.all, v: o.v })); // 00:00 to 04:00 is left alone: which day it belongs to isn't clear
  // on and off at their usual times: one timer
  const same = (a, b) => a.days === b.days && [...a.ids].sort().join() === [...b.ids].sort().join();
  for (const o of res) if (o.state === "on") { const p = res.find((x) => x.state === "off" && same(x, o) && x.at > o.at); if (p) { o.off = p.at; o.offv = p.v; o.n = Math.min(o.n, p.n); p.drop = true; } }
  return res.filter((x) => !x.drop);
}
const findHabits = (events) => findTimes(readActs(events));
// Some things aren't Huso's to do by itself.
const worthIt = (h) => { const d = h.ids[0].split(".")[0]; return d === "lock" ? h.state === "on" : d === "vacuum" ? h.state === "on" : d === "media_player" ? h.state === "off" : true; }; // never unlocks, and never starts the TV
// Things done just after something else happened. sensors: [{id, spans, motion}] with spans [from, to, "on"/"off"].
const stateAt = (acts, id, t) => { let s = null; for (const x of acts) { if (x.t >= t) break; if (x.id === id) s = x.act; } return s; };
function findAfter(acts, id, act, sensors) {
  const h = acts.filter((x) => x.id === id && x.act === act && x.hand); let best = null;
  if (h.length < 4 || new Set(h.map((x) => x.k)).size < 3) return null;
  for (const s of sensors) for (const when of s.motion ? ["on"] : ["on", "off"]) {
    const edges = s.spans.slice(1).filter((x) => x[2] === when).map((x) => x[0]).filter((t) => stateAt(acts, id, t) !== act), hit = new Set(), days = new Set(); let tries = 0, last = -1e15;
    for (const t of edges) { const a = h.find((x) => x.t >= t && x.t - t <= 18e4); if (a) { if (!hit.has(a.t)) { hit.add(a.t); days.add(a.k); tries++; } last = t; } else if (t - last > 6e5) { tries++; last = t; } }
    const n = hit.size; if (n < 4 || days.size < 3 || n / h.length < 0.6 || n / tries < 0.6 || acts.filter((x) => x.id === id && x.act === act && !x.hand && edges.some((t) => x.t >= t && x.t - t <= 18e4)).length >= 2) continue;
    const score = (n / tries) * (n / h.length) + (s.motion ? 0 : 0.05); if (!best || score > best.score) best = { kind: "after", ids: [id], state: act, sensor: s.id, when, n, all: tries, score };
  }
  return best;
}
// Things switched when a reading is unusually high or low. sensors: [{id, spans, near (same room), step}]
function findLevel(acts, id, act, sensors) {
  const h = acts.filter((x) => x.id === id && x.act === act && x.hand); let best = null;
  if (h.length < 3 || new Set(h.map((x) => x.k)).size < 3 || acts.filter((x) => x.id === id && x.act === act && !x.hand).length >= 2) return null;
  for (const s of sensors) {
    const num = s.spans.map(([a, b, v]) => [a, b, +v]).filter((x) => !isNaN(x[2])), total = num.reduce((t, x) => t + x[1] - x[0], 0); if (total < 2 * DAY) continue;
    const at = h.map((x) => num.find(([a, b]) => x.t >= a && x.t < b)).filter(Boolean).map((x) => x[2]); if (at.length < 3 || at.length < h.length * 0.8) continue;
    for (const when of ["above", "below"]) {
      const raw = when === "above" ? Math.min(...at) : Math.max(...at); let level = when === "above" ? Math.floor(raw / s.step) * s.step : Math.ceil(raw / s.step) * s.step; if (level === raw) level += when === "above" ? -s.step : s.step;
      const yes = (v) => (when === "above" ? +v > level : +v < level), hits = stretches(s.spans, yes), share = hits.reduce((t, [a, b]) => t + b - a, 0) / total; if (share > (s.near ? 0.25 : 0.1)) continue; // it's like that too often to be the reason
      const eps = []; for (const [a, b] of hits) { const p = eps[eps.length - 1]; if (p && a - p[1] < 18e5) p[1] = b; else eps.push([a, b]); } // short dips are the same spell
      const n = eps.filter(([a, b]) => h.some((x) => x.t >= a && x.t < b)).length; if (n < 3 || n / eps.length < 0.6) continue;
      const score = n / eps.length - share + (s.near ? 0.1 : 0); if (!best || score > best.score) best = { kind: "level", ids: [id], state: act, sensor: s.id, when, level, n, all: eps.length, score };
    }
  }
  return best;
}
// Going out and getting home. home: spans [from, to, "on" (somebody in) / "off"], made from the phones.
// Short blips are dropped: a phone's location jumps about.
const steady = (spans) => { const o = []; for (const x of spans) { const p = o[o.length - 1]; if (p && (p[2] === x[2] || x[1] - x[0] < 3e5)) p[1] = x[1]; else o.push([...x]); } return o; };
function findTrip(acts, id, act, home) {
  const out = act === "off", from = out ? -12e5 : -12e4, to = out ? 3e5 : 6e5; // the phone notices leaving some minutes late
  const mine = acts.filter((x) => x.id === id && x.act === act), days = new Set(); let n = 0, tries = 0, auto = 0;
  for (const [t, , s] of steady(home).slice(1)) {
    if (s !== (out ? "off" : "on") || stateAt(acts, id, t + from) === act) continue; // already off (or on): nothing to do
    const x = mine.find((a) => a.t >= t + from && a.t <= t + to), hr = new Date(t).getHours(); if (!out && hr >= 8 && hr < 16) continue;
    if (x && !x.hand) { auto++; continue; } tries++; if (x) { n++; days.add(x.k); }
  }
  return n >= 4 && days.size >= 3 && n / tries >= 0.6 && auto < 2 ? { kind: out ? "leave" : "arrive", ids: [id], state: act, n, all: tries, score: n / tries } : null;
}
// The same thing for several devices is one offer.
function together(l) { const o = []; for (const h of l) { const g = o.find((x) => x.kind === h.kind && x.state === h.state && x.sensor === h.sensor && x.when === h.when && x.level === h.level && kindOfThing(x.ids[0]) === kindOfThing(h.ids[0])); if (g) { g.ids.push(...h.ids); g.n = Math.min(g.n, h.n); g.all = Math.min(g.all, h.all); } else o.push(Object.assign({}, h, { ids: [...h.ids] })); } return o; }
// Radiators turned up and down by hand: the same clock habits, with the temperature that was set.
function heatActs(rows, busy) { // rows: {id: [[ms, set temperature or null]]}, busy: times a heating automation ran
  const acts = [];
  for (const id of Object.keys(rows)) { let was = null; for (const [t, v] of rows[id]) { if (v === null) { was = null; continue; } if (was !== null && v !== was) acts.push(Object.assign({ id, act: v > was ? "on" : "off", v, user: true, hand: !busy.some((b) => Math.abs(b - t) < 9e4) }, stamp(t))); was = v; } }
  return acts.sort((a, b) => a.t - b.t);
}

const NO_THANKS = "huso:no-habit:" + location.host;
// never offered to switch ON by itself: things that get hot (switching them off is fine)
const HOT = /\biron\b|_iron\b|heater|radiator|fire|oven|hob|cook|grill|toast|kettle|fry|hair|straighten|curl|tong|blanket|candle|solder|sauna|tub|3d.?print/i;
const habitKey = (h) => [h.kind, h.state, h.days, (h.at || "").slice(0, 2), h.sensor, h.when, [...h.ids].sort().join()].join("|");
const refused = () => { try { return JSON.parse(localStorage.getItem(NO_THANKS)) || []; } catch (e) { return []; } };
let habCache = null, habAt = 0;
const SPOT = "input_boolean.huso_spot_habits";
let spotDemo = false;
const spotOn = () => (B.demo ? spotDemo : (hass().states[SPOT] || {}).state === "on");
const spotCan = () => !isLet() && (ents((id) => THINGS(id) && !isDomain("media_player")(id)).length > 0 || ents(CLIM).length > 0);
const spotCard = () => (!spotCan() ? "" : `<div class="ba-item ba-spot${spotOn() ? " on" : ""}"><div class="ba-row"><span class="ba-ico">${icon("past")}</span><div class="ba-name" style="cursor:default"><b>Spot my habits</b><small>${spotOn() ? "On. Offers show at the top of this page. Nothing leaves your home." : "Off. Notices what you do by hand again and again, and offers to do it for you."}</small></div><button class="ba-sw" type="button" role="switch" aria-checked="${spotOn()}" aria-label="Spot my habits"></button></div></div>`);
function wireSpot() {
  const el = sheet.querySelector(".ba-spot"), sw = el && el.querySelector(".ba-sw"); if (!sw) return;
  sw.onclick = async () => {
    const on = !spotOn(); sw.setAttribute("aria-checked", String(on)); sw.disabled = true;
    try {
      if (B.demo) spotDemo = on;
      else {
        if (!hass().states[SPOT]) await hass().callWS({ type: "input_boolean/create", name: "Huso spot habits", icon: "mdi:lightbulb-auto-outline" });
        await callHome("input_boolean", on ? "turn_on" : "turn_off", { entity_id: SPOT });
        for (let i = 0; i < 15 && spotOn() !== on; i++) await new Promise((r) => setTimeout(r, 200));
      }
      habCache = null; const h = sheet && sheet.querySelector(".ba-habit"); if (h) h.remove(); render();
    } catch (err) { sw.disabled = false; sw.setAttribute("aria-checked", String(!on)); say(el, adminMsg(err, "change")); }
  };
}
async function lookAtHome() {
  const since = new Date(Date.now() - HAB_DAYS * DAY).toISOString(), ids = ents((id) => THINGS(id) && !isDomain("media_player")(id)), out = []; // not the TV: it drops on and off the network all day
  if (ids.length) {
    const acts = readActs(await hass().callWS({ type: "logbook/get_events", start_time: since, entity_ids: ids })), trips = [], phones = new Set(); let home = null;
    for (const id of Object.keys(hass().states)) if (id.startsWith("person.")) for (const d of (hass().states[id].attributes || {}).device_trackers || []) phones.add(d);
    if (phones.size) { // somebody is in when any phone says home
      const l = (await Promise.all([...phones].slice(0, 12).map((d) => history(d, HAB_DAYS).catch(() => [])))).filter((x) => x.length), cuts = [...new Set(l.flatMap((x) => x.map((y) => y[0])))].sort((a, b) => a - b);
      if (l.length) home = cuts.map((t, i) => [t, cuts[i + 1] || Date.now(), l.some((x) => x.some(([a, b, v]) => t >= a && t < b && v === "home")) ? "on" : "off"]);
    }
    if (home) for (const id of ids) for (const state of ["off", "on"]) if (state === "off" ? LIGHTS_PLUGS(id) : LIGHTS(id)) { const h = findTrip(acts, id, state, home); if (h) trips.push(h); }
    const trip = (id, state) => trips.some((t) => t.ids[0] === id && t.state === state), times = findTimes(acts.filter((x) => !trip(x.id, x.act))); out.push(...together(trips), ...times);
    // only what the clock doesn't explain, and only what happened often enough to bother reading sensors for
    const left = []; for (const id of ids) for (const state of ["on", "off"]) { const h = acts.filter((x) => x.id === id && x.act === state && x.hand); if (h.length >= 3 && new Set(h.map((x) => x.k)).size >= 3 && worthIt({ ids: [id], state }) && !trip(id, state) && !times.some((t) => t.ids.includes(id) && (t.state === state || t.off))) left.push([id, state]); }
    if (left.length) {
      const read = async (l, f) => (await Promise.all(l.map(async (id) => { try { const spans = await history(id, HAB_DAYS); return spans.length ? Object.assign({ id, spans }, f(id)) : null; } catch (e) { return null; } }))).filter(Boolean);
      const seen = sensorChoices(), trig = await read(seen.filter((id) => DOORS(id) || MOTION(id)), (id) => ({ motion: MOTION(id) }));
      const plug = (id) => !LIGHTS(id) && /^(switch|fan|humidifier)\./.test(id), lv = left.some(([id]) => plug(id)) ? await read(seen.filter((id) => scaleOf(id) && dc(id) !== "power"), (id) => ({ step: scaleOf(id).step })) : [];
      const rest = []; for (const [id, state] of left) { const h = findAfter(acts, id, state, trig) || (plug(id) && findLevel(acts, id, state, lv.map((s) => Object.assign({ near: !!areaOf(id) && areaOf(s.id) === areaOf(id) }, s)))); if (h) rest.push(h); }
      out.push(...together(rest));
    }
  }
  const rads = ents(CLIM).slice(0, 15);
  if (rads.length) {
    const r = await hass().callWS({ type: "history/history_during_period", start_time: since, entity_ids: rads, minimal_response: false, no_attributes: false, significant_changes_only: false }), rows = {};
    for (const id of rads) { let a = {}; rows[id] = ((r && r[id]) || []).map((x) => { const s = x.s !== undefined ? x.s : x.state; a = x.a || x.attributes || a; const v = a.temperature; return [(x.lc || x.lu) ? (x.lu || x.lc) * 1000 : Date.parse(x.last_updated), s === "unavailable" || s === "unknown" || v === undefined || v === null ? null : +v]; }); }
    const run = autos().filter((id) => /heat|radiator|thermostat|warm|comfort|\beco\b|boiler|away|climate/i.test(nameOf(id))), busy = run.length ? (await hass().callWS({ type: "logbook/get_events", start_time: since, entity_ids: run })).map((e) => e.when * 1000) : [];
    out.push(...findTimes(heatActs(rows, busy)).filter((h) => h.state === "on" && h.off && h.offv < h.v).map((h) => Object.assign(h, { kind: "heat" })));
  }
  return out;
}
async function habits() {
  if (B.demo || isLet() || !hass().states || !spotOn()) return [];
  if (!habCache || Date.now() - habAt > 18e5) { habCache = await lookAtHome(); habAt = Date.now(); }
  // already set up here: nothing to offer
  const got = async (k) => { const l = []; for (const id of instances(k)) l.push((await current(cfgId(id))) || {}); return l; };
  const timers = await got("timer"), heats = await got("heat_schedule"), customs = await got("custom"), aways = await got("away_off"), homes = await got("welcome"), no = refused();
  const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3), close = (a, b) => a && b && Math.abs(mins(a) - mins(b)) <= 45;
  const done = (h, id) => h.kind === "time" ? timers.some((v) => (v.devices || []).includes(id) && close(v[h.state], h.at)) : h.kind === "leave" ? aways.some((v) => (v.devices || []).includes(id)) : h.kind === "arrive" ? homes.some((v) => (v.lights || []).includes(id)) : h.kind === "heat" ? heats.some((v) => (v.heat || []).includes(id) && close(v.on, h.at)) : customs.some((v) => v.sensor === h.sensor && (v.devices || []).includes(id));
  const free = (h) => h.ids.filter((id) => hass().states[id] && (h.kind === "heat" ? CLIM(id) : THINGS(id)) && !(h.kind !== "heat" && h.state === "on" && HOT.test(nameOf(id) + " " + id)) && !done(h, id));
  return habCache.map((h) => Object.assign({}, h, { ids: free(h) })).filter((h) => h.ids.length && !no.includes(habitKey(h)));
}
const few = (ids) => (ids.length < 4 ? joined(ids) : ids.slice(0, 2).map(nameOf).join(", ") + ` and ${ids.length - 2} more`);
const DAYWORDS = { "Every day": "every day", Weekdays: "on weekdays", Weekends: "at weekends" };
// What it does, in the right words: "goes on", "open", "starts cleaning", "gets locked"
function does(ids, state) {
  const s = ids.length > 1 ? "" : "s", k = kindOfThing(ids[0]);
  return k === "cover" ? (state === "on" ? "open" + s : "close" + s) : k === "vacuum" ? `start${s} cleaning` : k === "lock" ? `get${s} locked` : `go${s ? "es" : ""} ${state}`;
}
const cut = (n) => (n.length > 40 ? n.slice(0, 39).trim() + "…" : n);
// The words and the settings for one offer
function offer(h) {
  const who = few(h.ids), what = does(h.ids, h.state), many = h.ids.length > 1, when = DAYWORDS[h.days];
  const kind = h.days === "Weekdays" ? "weekdays" : h.days === "Weekends" ? "weekend days" : "days", seen = `By hand on ${h.n} of the last ${h.all} ${kind} somebody was home.`, short = h.ids.length > 1 ? `${nameOf(h.ids[0])} and ${h.ids.length - 1} more` : nameOf(h.ids[0]);
  const cover = kindOfThing(h.ids[0]) === "cover", off = cover ? "close" + (many ? "" : "s") : "off", on = cover ? "open" + (many ? "" : "s") : what;
  if (h.kind === "time") return { std: "timer", title: `${who} usually ${on} around ${h.at}${h.off ? ` and ${off} around ${h.off}` : ""} ${when}`, small: seen, ask: `Want Huso to do it at ${h.at}${h.off ? ` and ${h.off}` : ""} ${when}?`, done: `${many ? "They" : "It"} ${on} at ${h.at}${h.off ? ` and ${off} at ${h.off}` : ""} ${when}`,
    vals: { name: cut(`${short} ${cover ? (h.state === "on" ? "open" : "close") : kindOfThing(h.ids[0]) === "lock" ? "lock" : h.state} ${h.at}`), devices: h.ids, on: h.state === "on" ? h.at : "", off: h.state === "off" ? h.at : h.off || "", days: h.days } };
  if (h.kind === "heat") return { std: "heat_schedule", title: `${who} usually go${many ? "" : "es"} up to ${h.v} °C around ${h.at} and down to ${h.offv} °C around ${h.off} ${when}`, small: seen.replace("By hand", "Turned by hand"), ask: "Want Huso to do it at those times?", done: `${h.v} °C from ${h.at}, ${h.offv} °C from ${h.off}, ${when}`,
    vals: { name: cut(`${short} ${h.at}`), heat: h.ids, on: h.at, warm: Math.min(25, Math.max(10, h.v)), off: h.off, eco: Math.min(21, Math.max(7, h.offv)), days: h.days } };
  if (h.kind === "leave" || h.kind === "arrive") { const out = h.kind === "leave", std = out ? "away_off" : "welcome", f = out ? "devices" : "lights", had = instances(std)[0], v = (had && cfgCache[cfgId(had)]) || {}; // added to what's already picked there
    return { std, title: `${who} usually ${what} when you ${out ? "leave" : "get home after dark"}`, small: `By hand ${h.n} of the last ${h.all} times the home ${out ? "emptied with " + (many ? "them" : "it") + " on" : "filled up again after dark"}.`, ask: out ? `Want Huso to switch ${many ? "them" : "it"} off 5 minutes after everyone's out?` : `Want Huso to switch ${many ? "them" : "it"} on when the first person gets home after dark?`, done: `${many ? "They" : "It"} ${what} when ${out ? "everyone's out" : "you get home after dark"}`,
      vals: Object.assign(out ? { mins: "5" } : {}, v, { [f]: [...new Set([...(v[f] || []), ...h.ids])] }) }; }
  const level = h.kind === "level", c = level && scaleOf(h.sensor), gap = level && Math.abs(c.above[0] - c.above[1]), back = level && h.state === "on", lvl = level && withUnit(h.level, h.sensor), bl = back && Math.min(c.max, Math.max(c.min, h.when === "above" ? h.level - gap : h.level + gap));
  const ev = level ? `${sayName(h.sensor)} is ${h.when} ${lvl}` : `${sayName(h.sensor)} ${(WHEN(h.sensor)[h.when] || "").toLowerCase()}`.replace(/ motion sees movement/, " sees movement");
  return { std: "custom", title: `${who} usually ${what} ${level ? "when" : "just after"} ${ev}`, small: `By hand ${h.n} of the last ${h.all} times it happened.`, ask: `Want Huso to do it every time${back ? `, and switch ${many ? "them" : "it"} ${h.state === "on" ? "off" : "on"} again ${h.when === "above" ? "below" : "above"} ${withUnit(bl, h.sensor)}` : ""}?`, done: `${many ? "They" : "It"} ${what} when ${ev}`,
    vals: Object.assign({ name: cut(`${short} ${h.state}: ${placeOf(h.sensor)}`), sensor: h.sensor, when: h.when, mins: level ? "5" : "0", act: h.state === "on" ? "Switch on" : "Switch off", devices: h.ids, back, from: "", to: "", who: "any", cap: "No limit" }, level ? { level: String(h.level) } : {}, back ? { backlevel: String(bl) } : {}) };
}
let seed = null; // a half filled form, for "Change it first": {key, vals}
async function showHabit() {
  if (!sheet || tab !== "auto" || openId || !spotOn()) return;
  let h = null; try { h = (await habits())[0]; } catch (e) { return; } // no logbook: say nothing
  const list = sheet && sheet.querySelector(".ba-list"); if (!list || tab !== "auto" || openId) return;
  const old = list.querySelector(".ba-habit"); if (!h) { if (old) old.remove(); return; }
  const o = offer(h), t = STD.find((x) => x.key === o.std); if (!t || !list.querySelector(`[data-k="${o.std}"]`) || (t.check && t.check(o.vals))) return;
  if (old && old.dataset.key === habitKey(h)) return; if (old) old.remove();
  const d = document.createElement("div"); d.className = "ba-item ba-habit"; d.dataset.key = habitKey(h);
  d.innerHTML = `<div class="ba-row"><span class="ba-ico">${icon("past")}</span><div class="bg-t"><b>${esc(o.title)}</b><small>${esc(o.small)}</small></div></div>
    <p>${esc(o.ask)}</p><div class="ba-btns"><button class="ba-btn go" type="button" data-yes>Yes, do it</button><button class="ba-btn" type="button" data-edit1>Change it first</button><button class="ba-btn" type="button" data-no>No thanks</button></div>`;
  const first = list.querySelector(".ba-item"); list.insertBefore(d, first);
  d.querySelector("[data-yes]").onclick = async (e) => {
    const b = d.querySelectorAll("button"); b.forEach((x) => (x.disabled = true)); e.target.textContent = "Saving…";
    try { const cid = `bushby_std_${o.std}` + (t.multi ? "__" + Date.now().toString(36) : ""); await save(t, cid, o.vals); if (h.kind === "level") await runSaved(cid); d.dataset.key = "done"; d.innerHTML = `<div class="ba-row"><span class="ba-ico">${icon("done")}</span><div class="bg-t"><b>Done. ${esc(o.done)}</b><small>Change or delete it any time under ${esc(t.show && has(EXTRA)() ? t.show : t.title)}.</small></div></div>`; d.classList.add("on"); }
    catch (err) { b.forEach((x) => (x.disabled = false)); e.target.textContent = "Yes, do it"; say(d, adminMsg(err, "add")); }
  };
  d.querySelector("[data-edit1]").onclick = () => { seed = { key: o.std, vals: o.vals }; openId = (t.multi ? "new:" : "") + o.std; render(); if (!t.wire) setTimeout(() => { const f = sheet && sheet.querySelector(`[data-k="${o.std}"] .ba-form`); if (f) f.scrollIntoView({ block: "center" }); }, 400); };
  d.querySelector("[data-no]").onclick = () => { try { localStorage.setItem(NO_THANKS, JSON.stringify([...refused(), habitKey(h)].slice(-50))); } catch (e) { habCache = []; } d.remove(); showHabit(); };
}

async function form(t, el, cid) {
  const slot = el.querySelector(".ba-slot");
  slot.innerHTML = `<div class="ba-more"><p>Loading…</p></div>`;
  const list = await phones();
  const seeded = !!seed && seed.key === t.key && (!cid || !t.multi), cur = (seeded ? seed.vals : await current(cid)) || {}; seed = null;
  const val = (f) => (cur[f.id] !== undefined ? cur[f.id] : f.def);
  const also = others(t);
  const field = (f) => {
    if (f.needs && !f.needs()) return "";
    if (f.type === "number") return `<label>${esc(f.label)}<span class="ba-row"><input type="number" name="${f.id}" value="${esc(val(f))}" min="${f.min}" max="${f.max}" step="1" inputmode="decimal" style="flex:1;min-width:0"><span class="ba-note">${esc(f.unit || "")}</span></span></label>`;
    if (f.type === "time") return `<label>${esc(f.label)}<input type="time" name="${f.id}" value="${esc(val(f) || "")}"></label>`;
    if (f.type === "text") return `<label>${esc(f.label)}<input type="text" name="${f.id}" value="${esc(val(f) || "")}" maxlength="${f.max || 40}"${f.hint ? ` placeholder="${esc(f.hint)}"` : ""}></label>`;
    if (f.type === "check") return `<label class="ba-check"><input type="checkbox" name="${f.id}" ${val(f) ? "checked" : ""}> ${esc(f.label)}</label>`;
    if (f.type === "select") return `<label>${esc(f.label)}<select name="${f.id}">${f.options.filter((o) => !f.show || f.show(o)).map((o) => `<option value="${esc(o)}" ${o === val(f) ? "selected" : ""}>${esc(f.labels ? f.labels(o) : o)}</option>`).join("")}</select></label>`;
    if (f.type === "phones") {
      if (!list.length) return `<div class="ba-err">No phone is set up for alerts yet. Sign in to the Huso app on a phone, then try again.</div>`;
      const pick = cur.phones || defaultPhones(list);
      return `<div><div class="ba-flabel">${esc(f.label)}</div><div class="ba-picks" data-f="phones">${list.map((p) => `<label><input type="checkbox" value="${esc(p.id)}" ${pick.includes(p.id) ? "checked" : ""}> ${esc(p.label)}</label>`).join("")}</div></div>`;
    }
    const opts = ents(f.filter);
    if (!opts.length) return f.optional ? "" : `<div class="ba-err">${esc(f.label)}: none found in this home.</div>`;
    if (f.type === "entity" && f.group) return `<label>${esc(f.label)}<select name="${f.id}">${cur[f.id] && !opts.includes(cur[f.id]) ? `<option value="" selected>Pick a sensor (the old one is gone)</option>` : ""}${f.groups.map((g) => [g, opts.filter((id) => f.group(id) === g)]).filter(([, l]) => l.length).map(([g, l]) => `<optgroup label="${esc(g)}">${l.map((id) => `<option value="${esc(id)}" ${id === val(f) ? "selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</optgroup>`).join("")}</select></label>`;
    if (f.type === "entity") return `<label>${esc(f.label)}<select name="${f.id}">${f.optional ? `<option value="">None</option>` : ""}${opts.map((id) => `<option value="${esc(id)}" ${id === val(f) ? "selected" : ""}>${esc(nameOf(id))}</option>`).join("")}</select></label>`;
    const chosen = cur[f.id] || opts.filter(f.pre || (() => true));
    return `<div><div class="ba-flabel">${esc(f.label)}</div><div class="ba-picks" data-f="${f.id}">${opts.map((id) => `<label><input type="checkbox" value="${esc(id)}" ${chosen.includes(id) ? "checked" : ""}> ${esc(nameOf(id))}${f.filter === THINGS ? esc(thingHint(id)) : ""}</label>`).join("")}</div></div>`;
  };
  const exists = !!cid;
  slot.innerHTML = `<div class="ba-more"><p>${esc(t.desc)}</p>
    ${also.length ? `<div class="ba-also">This home also has its own: ${esc(also.join(", "))}. Switch one off on the All tab if you'd get the same alert twice.</div>` : ""}
    <div class="ba-form">${t.fields.map(field).join("")}</div>
    <div class="ba-msg"></div>
    <div class="ba-btns"><button class="ba-btn go" type="button" data-save>${exists ? "Save changes" : "Switch it on"}</button>${exists ? `<button class="ba-btn" type="button" data-run>${t.kind === "alert" ? "Send a test" : "Run now"}</button><button class="ba-btn del" type="button" data-del>${t.multi ? "Delete" : "Remove"}</button>` : ""}<button class="ba-btn" type="button" data-cancel>Close</button></div></div>`;
  const msg = slot.querySelector(".ba-msg");
  const bad = (m) => { msg.className = "ba-msg ba-err"; msg.textContent = m; };
  if (t.wire) t.wire(slot, () => {
    const v = {};
    for (const f of t.fields) {
      const e = slot.querySelector(`[name="${f.id}"]`);
      v[f.id] = f.type === "entities" ? [...slot.querySelectorAll(`.ba-picks[data-f="${f.id}"] input:checked`)].map((x) => x.value) : f.type === "check" ? !!(e && e.checked) : e ? e.value.trim() : "";
    }
    return v;
  }, !exists && !seeded, t);
  slot.querySelector("[data-cancel]").onclick = () => { openId = null; render(); };
  slot.querySelector("[data-save]").onclick = async () => {
    const v = {};
    for (const f of t.fields) {
      if (f.needs && !f.needs()) continue;
      if (f.type === "entities" || f.type === "phones") {
        v[f.id] = [...slot.querySelectorAll(`.ba-picks[data-f="${f.id}"] input:checked`)].map((x) => x.value);
        if (v[f.id].length < (f.type === "phones" ? 1 : f.min || 0)) return bad(`Pick at least one: ${f.label}.`);
      } else if (f.type === "check") v[f.id] = slot.querySelector(`[name="${f.id}"]`).checked;
      else {
        const e = slot.querySelector(`[name="${f.id}"]`);
        v[f.id] = e ? e.value.trim() : "";
        if (f.skip && f.skip(v)) { delete v[f.id]; continue; }
        if (v[f.id] === "" && !f.optional) return bad(`Fill in: ${f.label}.`);
        if (f.type === "number" && (+v[f.id] < f.min || +v[f.id] > f.max)) return bad(`${f.label}: choose between ${f.min} and ${f.max}.`);
      }
    }
    if ((t.key === "timer" || t.key === "heat_schedule") && v.on && v.on === v.off) return bad("On and off times can't be the same.");
    const wrong = t.check && t.check(v); if (wrong) return bad(wrong);
    const btn = slot.querySelector("[data-save]"); btn.disabled = true; btn.textContent = "Saving…";
    const id = cid || (t.multi ? "bushby_std_" + t.key + "__" + Date.now().toString(36) : "bushby_std_" + t.key);
    try {
      const wasOff = exists && (hass().states[ent()] || {}).state === "off";
      await save(t, id, v);
      if (t.runAfterSave && !wasOff && (t.runAfterSave === "always" || !exists)) await runSaved(id);
      msg.className = "ba-msg ba-ok"; msg.textContent = exists ? "Saved." : "Done. It's switched on.";
      setTimeout(() => { openId = null; render(); }, 1100);
    } catch (err) { btn.disabled = false; btn.textContent = exists ? "Save changes" : "Switch it on"; bad(adminMsg(err, exists ? "change" : "add")); }
  };
  const ent = () => autos().find((x) => cfgId(x) === cid);
  const run = slot.querySelector("[data-run]");
  if (run) run.onclick = async () => {
    try {
      if (B.demo) { msg.className = "ba-msg ba-ok"; msg.textContent = t.kind === "alert" ? "In your home this sends a test alert to your phone." : "In your home this runs it straight away."; return; }
      if (t.kind === "alert") {
        const p = [...slot.querySelectorAll('.ba-picks[data-f="phones"] input:checked')].map((x) => x.value);
        if (!p.length) return bad("Pick at least one phone first.");
        msg.className = "ba-msg ba-ok"; msg.textContent = "Sending…";
        if (hass().states["script.huso_test_alert"]) {
          await callHome("script", "turn_on", { entity_id: "script.huso_test_alert", variables: { phones: p, title: homeName() + ": test", message: `This is how "${t.title}" alerts will arrive.` } });
          msg.textContent = "Sending in 10 seconds. Close the app now to see it arrive on your phone."; return;
        }
        const r = await Promise.allSettled(p.map((s) => callHome("notify", s, { title: homeName() + ": test", message: `This is how "${t.title}" alerts will arrive.` })));
        const no = r.filter((x) => x.status === "rejected"), who = (ok) => p.filter((_, i) => (r[i].status === "fulfilled") === ok).map((x) => (list.find((l) => l.id === x) || {}).label || x).join(" and ");
        if (no.length === p.length) throw no[0].reason;
        if (no.length) return bad(`Sent to ${who(true)}, but not to ${who(false)}.`);
        msg.textContent = `Sent to ${who(true)}. It should arrive in a few seconds.`;
      } else { await hass().callService("automation", "trigger", { entity_id: ent() }); msg.className = "ba-msg ba-ok"; msg.textContent = "Done: it ran just now."; }
    } catch (err) { bad((t.kind === "alert" ? "The test wasn't sent. " : "Couldn't run it. ") + why(err)); }
  };
  const del = slot.querySelector("[data-del]");
  if (del) del.onclick = async () => {
    if (!confirm(t.multi ? "Delete this one? This can't be undone." : `Remove "${t.title}" and its settings? You can switch it on again any time.`)) return;
    try { await hass().callApi("DELETE", "config/automation/config/" + cid); delete cfgCache[cid]; openId = null; setTimeout(() => render(), 800); }
    catch (err) { bad(adminMsg(err, "delete")); }
  };
}

function openClimate() {
  close();
  const btns = [...document.querySelectorAll("button")];
  const b = btns.find((x) => /^\s*Heating\s*$/.test(x.textContent)) || btns.find((x) => /^\s*Climate\s*$/.test(x.textContent));
  if (b) b.click();
}

// ---- All automations ----
function renderAll(refreshOnly) {
  const list = autos().filter((id) => !query || nameOf(id).toLowerCase().includes(query.toLowerCase()));
  const items = list.map((id) => {
    const s = hass().states[id], on = s.state === "on", std = cfgId(id).startsWith("bushby_std_");
    return `<div class="ba-item" data-id="${esc(id)}">
      <div class="ba-row">
        <button class="ba-name" type="button" data-more><b>${esc(nameOf(id))}</b><small>${s.state === "unavailable" ? "Unavailable" : esc(ago(s.attributes.last_triggered))}${std ? " · standard" : ""}</small></button>
        <button class="ba-sw" type="button" role="switch" aria-checked="${on}" aria-label="${esc(nameOf(id))}"></button>
      </div>
      ${openId === id ? `<div class="ba-more"><p class="ba-desc">Loading…</p><div class="ba-btns"><button class="ba-btn" data-run type="button">▶ Run now</button><button class="ba-btn del" data-del type="button">Delete</button></div></div>` : ""}
    </div>`;
  }).join("") || `<div class="ba-empty">No automations yet.</div>`;
  if (refreshOnly && sheet.querySelector(".ba-search")) sheet.querySelector(".ba-list").innerHTML = items;
  else {
    frame(`<input class="ba-search" type="search" placeholder="Search" value="${esc(query)}"><div class="ba-list">${items}</div>`);
    const q = sheet.querySelector(".ba-search");
    q.oninput = () => { query = q.value; renderAll(true); };
  }
  sheet.querySelectorAll(".ba-item").forEach((it) => {
    const id = it.dataset.id;
    it.querySelector(".ba-sw").onclick = async (e) => {
      const b = e.currentTarget, on = b.getAttribute("aria-checked") === "true";
      b.setAttribute("aria-checked", String(!on));
      try { await hass().callService("automation", on ? "turn_off" : "turn_on", { entity_id: id }); }
      catch (err) { b.setAttribute("aria-checked", String(on)); say(it, "Couldn't switch it. " + why(err)); }
    };
    it.querySelector("[data-more]").onclick = () => { openId = openId === id ? null : id; renderAll(true); };
    const run = it.querySelector("[data-run]");
    if (run) run.onclick = async () => { try { await hass().callService("automation", "trigger", { entity_id: id }); say(it, "Done: it ran just now.", true); } catch (err) { say(it, "Couldn't run it. " + why(err)); } };
    const del = it.querySelector("[data-del]");
    if (del) del.onclick = async () => {
      if (!confirm(`Delete "${nameOf(id)}"? This can't be undone.`)) return;
      try { await hass().callApi("DELETE", "config/automation/config/" + hass().states[id].attributes.id); openId = null; setTimeout(() => renderAll(true), 800); }
      catch (err) { say(it, adminMsg(err, "delete")); }
    };
  });
  if (openId) loadDesc(openId);
}
const descCache = {};
async function loadDesc(id) {
  const show = (t) => { const el = sheet && sheet.querySelector(`.ba-item[data-id="${CSS_ESC(id)}"] .ba-desc`); if (el) el.textContent = t; };
  if (descCache[id] != null) return show(descCache[id]);
  try { const r = await hass().callWS({ type: "automation/config", entity_id: id }); descCache[id] = (r && r.config && r.config.description) || "No description."; }
  catch (e) { descCache[id] = "Details are only visible to admin users."; }
  show(descCache[id]);
}

// ---------- the button on the 3D home ----------
export function install() {
  const st = document.createElement("style"); st.textContent = STYLE; document.head.appendChild(st);
  // 16 Dec 2026: the 3D model engine has its own built-in copy of this page and puts its button (#vAlerts) in the Menu.
  // This file is the one that gets updated, so it takes that button over; the built-in copy is only the fallback.
  const own = document.getElementById("vAlerts");
  if (own) own.onclick = () => open("alert");
  const bar = document.querySelector("header.bar") || document.querySelector(".bar");
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "btn ba-open"; btn.textContent = "Alerts & automations";
  btn.setAttribute("aria-label", "Alerts and automations");
  btn.onclick = () => open("alert");
  const anchor = [...document.querySelectorAll("button")].find((b) => /^\s*Climate\s*$/.test(b.textContent));
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(btn, anchor);
  else if (bar) bar.appendChild(btn);
  else { btn.style.cssText = "position:fixed;z-index:20;right:16px;bottom:120px"; document.body.appendChild(btn); }
  window.__bushbyAutomations = { open, close, STD };
  showArriving();
  askHost(); badges(); B.onHass(badges); document.addEventListener("click", () => setTimeout(badges, 120), true);
  // Quick access page (lights, plugs, hoover) and the Hot tub page live in their own files beside this one,
  // then the phone menu, which tidies the top buttons (it needs the Quick and Automations buttons to exist first)
  if (B.demo) return; // customer preview page: no other modules beside it
  import(new URL("./bushby-quick.js?t=" + Date.now(), import.meta.url).href).then((m) => m.install()).catch(() => {})
    .then(() => import(new URL("./bushby-hottub.js?t=" + Date.now(), import.meta.url).href)).then((m) => m.install()).catch(() => {}) // only shows if the home has a hot tub gateway
    .then(() => import(new URL("./bushby-alexa.js?t=" + Date.now(), import.meta.url).href)).then((m) => m.install()).catch(() => {}) // Alexa tile, only on homes set up for it
    .then(() => import(new URL("./bushby-menu.js?t=" + Date.now(), import.meta.url).href)).then((m) => m.install()).catch(() => {});
}
export { STD, STD as TEMPLATES };
