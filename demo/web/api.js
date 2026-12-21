// The API of the static demo: lambda/app.py as the page sees it, over the
// examples of seed/seed.json. Files and photos a visitor adds stay in their
// browser.
(function () {
  "use strict";

  const { site, serve, ApiError, refuse, iso, hex, sha256, files } = window.StaticDemo;

  const FUELS = ["petrol", "diesel", "lpg", "cng", "electric"];
  const KINDS = ["refuel", "service", "expense", "income"];
  const ROLES = ["read", "write", "owner"];
  const EXPORT_FORMATS = ["cars-serverless-aws", "cars.jagomann.com"];
  const FILE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "application/pdf": "pdf" };
  const FILE_MAX_BYTES = 10485760;
  const CARS_MAX = 50;
  const EVENTS_MAX = 20000;
  const REMINDERS_MAX = 200;
  const FILES_MAX = 20;
  const KEYS_MAX = 10;
  const SHARES_MAX = 20;
  const GRANTS_MAX = 100;
  const DRAFT_BYTES = 50000;
  const AMOUNT_MAX = 100000000;
  const ODOMETER_MAX = 10000000;
  const LEAD_DAYS = 14;
  const LEAD_KM = 1000;
  const EVENT_ID = /^[0-9a-f]{16}$/;
  const DRAFT_KEY = /^(?:[0-9a-f]{16}|new-(?:refuel|service|expense|income))$/;
  const KM_PER_MILE = 1.609344;

  // The page has a text of its own for every code.
  const fail = (status, code, detail) => { throw new ApiError(status, code, "", detail); };
  const bad = (detail) => fail(400, "bad_field", detail);
  const now = () => iso(new Date());
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const fold = (value) => String(value || "").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  const compact = (item) => Object.fromEntries(Object.entries(item).filter(([, value]) => !(value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length))));
  const omit = (item, ...keys) => Object.fromEntries(Object.entries(item).filter(([key]) => !keys.includes(key)));
  const pick = (item, keys) => Object.fromEntries(keys.filter((key) => item[key] !== undefined).map((key) => [key, item[key]]));

  // Days as YYYY-MM-DD, counted in UTC.
  const dayOf = (moment) => new Date(moment.getTime() - moment.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const time = (day) => Date.parse(`${day}T00:00:00Z`);
  const addDays = (day, count) => new Date(time(day) + count * 86400000).toISOString().slice(0, 10);
  const monthDay = (year, month, day) => {
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10);
  };

  // Fields -----------------------------------------------------------------------

  function text(payload, name, limit, required) {
    const value = payload[name] ?? "";
    if (typeof value !== "string" || value.length > limit || (required && !value.trim())) bad(name);
    return value.trim();
  }

  function number(payload, name, low, high, integer) {
    const value = payload[name] ?? "";
    if (value === "") return null;
    if (typeof value !== "number" || !(value >= low && value <= high) || (integer && !Number.isInteger(value))) bad(name);
    return value;
  }

  function flag(payload, name, value = payload[name] ?? false) {
    return typeof value === "boolean" ? value : bad(name);
  }

  function cleanEmail(value) {
    const email = String(value || "").trim().toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length <= 254 ? email : fail(400, "bad_email");
  }

  function fileEntry(entry, field) {
    if (!isObject(entry) || !/^\/files\/[0-9a-f]{20}\/[0-9a-f]{32}\.\w+$/.test(entry.path || "")) bad(field);
    return compact({ path: entry.path, name: text(entry, "name", 200), type: text(entry, "type", 100), size: number(entry, "size", 0, 1000000000, true) });
  }

  const eventFiles = ({ files: list }) => (Array.isArray(list || []) && (list || []).length <= FILES_MAX ? (list || []).map((entry) => fileEntry(entry, "files")) : bad("files"));
  const dropFiles = async (paths) => { for (const path of paths) await files.drop(path.slice(1)); };
  const pathsOf = (item) => (item.files || []).map((entry) => entry.path);

  async function presign({ content_type, size }) {
    if (!FILE_TYPES[content_type] || !(size >= 1 && size <= FILE_MAX_BYTES)) fail(400, "bad_file");
    const folder = Array.from((await sha256(site.email)).slice(0, 10), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const key = `files/${folder}/${hex(16)}.${FILE_TYPES[content_type]}`;
    return { post: { url: "/api/upload", fields: { key } }, path: `/${key}` };
  }

  // Cars --------------------------------------------------------------------------

  // What a user has: the cars by id, each with its events and reminders.
  const bookOf = (data, owner) => (data.books[owner] = data.books[owner] || { cars: {}, events: {}, reminders: {}, drafts: {} });
  const carsOf = (data, owner) => Object.values(bookOf(data, owner).cars).sort((a, b) => Boolean(a.sold) - Boolean(b.sold) || compare(a.created, b.created));
  const getCar = (data, owner, id) => bookOf(data, owner).cars[id] || fail(404, "car_not_found");

  function carFields(payload) {
    const unit = payload.unit ?? "kWh";
    const currency = text(payload, "currency", 3) || "EUR";
    if (!["kWh", "L"].includes(unit)) bad("unit");
    if (!/^[A-Z]{3}$/.test(currency)) bad("currency");
    if (payload.photo && !String(payload.photo.type || "").startsWith("image/")) bad("photo");
    return {
      name: text(payload, "name", 100, true), make: text(payload, "make", 100), model: text(payload, "model", 100),
      year: number(payload, "year", 1886, 2100, true), vin: text(payload, "vin", 32).toUpperCase(), plate: text(payload, "plate", 20),
      unit, currency, notes: text(payload, "notes", 5000), sold: flag(payload, "sold"),
      photo: payload.photo ? fileEntry(payload.photo, "photo") : null,
    };
  }

  function newCarId(cars) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => alphabet[byte % 36]).join("");
    return cars[id] ? newCarId(cars) : id;
  }

  function createCar(data, owner, payload, at = now()) {
    const book = bookOf(data, owner);
    if (Object.keys(book.cars).length >= CARS_MAX) fail(400, "too_many_cars");
    const id = newCarId(book.cars);
    book.cars[id] = compact({ id, ...carFields(payload), created: at, modified: at });
    book.events[id] = {};
    book.reminders[id] = {};
    book.drafts[id] = {};
    return book.cars[id];
  }

  async function saveCar(book, car, payload) {
    const item = compact({ ...carFields(payload), ...pick(car, ["id", "created", "imported", "last_event", "event_count", "source"]), modified: now() });
    book.cars[car.id] = item;
    if (car.photo && car.photo.path !== (item.photo || {}).path) await dropFiles([car.photo.path]);
    return item;
  }

  async function deleteCar(data, book, car) {
    const events = Object.values(book.events[car.id]);
    const items = events.length + Object.keys(book.reminders[car.id]).length;
    await dropFiles([...events.flatMap(pathsOf), ...(car.photo ? [car.photo.path] : [])]);
    [book.cars, book.events, book.reminders, book.drafts].forEach((part) => { delete part[car.id]; });
    data.grants = data.grants.filter((grant) => grant.owner !== site.email || grant.car !== car.id);
    return { deleted: car.id, items };
  }

  // The car keeps the day of its last event and how many it has.
  function countEvents(book, id) {
    const dates = Object.values(book.events[id]).map((event) => event.date).sort();
    const car = omit(book.cars[id], "last_event");
    book.cars[id] = { ...car, event_count: dates.length, ...(dates.length ? { last_event: dates[dates.length - 1] } : {}) };
  }

  // Events --------------------------------------------------------------------------

  function eventLocation(value) {
    if (!value || (isObject(value) && !Object.keys(value).length)) return null;
    const inside = (key, limit) => typeof value[key] === "number" && Math.abs(value[key]) <= limit;
    if (!inside("lat", 90) || !inside("lon", 180)) bad("location");
    const round = (part) => Math.round(part * 1e6) / 1e6;
    return compact({ lat: round(value.lat), lon: round(value.lon), accuracy: typeof value.accuracy === "number" ? Math.round(value.accuracy) : null });
  }

  function eventFields(payload) {
    const { kind } = payload;
    if (!KINDS.includes(kind)) bad("kind");
    const date = text(payload, "date", 16, true);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}:00Z`))) bad("date");
    const item = {
      kind, date, odometer: number(payload, "odometer", 0, ODOMETER_MAX), category: text(payload, "category", 100).replace(/\s+/g, " "),
      amount: number(payload, "amount", -AMOUNT_MAX, AMOUNT_MAX), excluded: flag(payload, "excluded"), notes: text(payload, "notes", 5000),
      link: text(payload, "link", 2000), files: eventFiles(payload), location: eventLocation(payload.location),
    };
    if (item.link && !item.link.startsWith("https://")) bad("link");
    if (kind === "refuel") {
      item.quantity = number(payload, "quantity", 0, 1000000);
      item.price = number(payload, "price", 0, 1000000);
      item.fuel = payload.fuel || null;
      if (item.fuel && !FUELS.includes(item.fuel)) bad("fuel");
      if (item.amount === null && item.quantity !== null && item.price !== null) item.amount = item.quantity * item.price;
    }
    item.amount = item.amount ?? 0;
    return compact(item);
  }

  function createEvent(book, car, payload, by) {
    const fields = eventFields(payload);
    const id = payload.id || hex(8);
    if (!EVENT_ID.test(id)) bad("id");
    const events = book.events[car.id];
    // An event that waited for a network may come twice.
    if (events[id]) return events[id];
    if (Object.keys(events).length >= EVENTS_MAX) fail(400, "too_many_events");
    const at = now();
    events[id] = { id, car: car.id, ...fields, created: at, modified: at, by };
    countEvents(book, car.id);
    const draft = book.drafts[car.id][`new-${fields.kind}`];
    if (draft && draft.event === id) delete book.drafts[car.id][`new-${fields.kind}`];
    return events[id];
  }

  async function eventRoute(method, [id, action], book, car, body, by) {
    const events = book.events[car.id];
    const current = events[id] || fail(404, "event_not_found");
    if (action === "files" && method === "POST") {
      const had = pathsOf(current);
      const list = [...(current.files || []), ...eventFiles(body).filter((entry) => !had.includes(entry.path))];
      if (list.length > FILES_MAX) bad("files");
      events[id] = compact({ ...current, files: list, modified: now() });
      return events[id];
    }
    if (action) return fail(404, "not_found");
    if (method === "PUT") {
      events[id] = { ...pick(current, ["id", "car", "created", "source"]), ...eventFields(body), modified: now(), by };
      const kept = pathsOf(events[id]);
      await dropFiles(pathsOf(current).filter((path) => !kept.includes(path)));
    } else if (method === "DELETE") {
      delete events[id];
      await dropFiles(pathsOf(current));
    } else {
      return fail(404, "not_found");
    }
    delete book.drafts[car.id][id];
    countEvents(book, car.id);
    return events[id] || { deleted: id };
  }

  function saveDraft(book, car, key, payload, by) {
    if (!isObject(payload.draft)) bad("draft");
    if (new TextEncoder().encode(JSON.stringify(payload.draft)).length > DRAFT_BYTES) fail(413, "too_large");
    const event = key.startsWith("new-") ? String(payload.event || "") : "";
    if (event && !EVENT_ID.test(event)) bad("event");
    book.drafts[car.id][key] = { key, at: text(payload, "at", 30), by, event, modified: now(), draft: payload.draft };
    return book.drafts[car.id][key];
  }

  // Reminders, as lambda/reminders.py ---------------------------------------------------

  const UNITS = { day: 36500, week: 5200, month: 1200, year: 100 };
  const CALENDAR_LEAD = { weekday: 1, monthday: 3 };

  function reminderFields(payload) {
    const repeat = payload.repeat || "period";
    if (!["period", "monthday", "weekday"].includes(repeat)) bad("repeat");
    const start = text(payload, "start", 10) || null;
    if (start && (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(time(start)))) bad("start");
    const item = {
      category: text(payload, "category", 100, true).replace(/\s+/g, " "), repeat, start, notes: text(payload, "notes", 1000), mail: flag(payload, "mail", payload.mail ?? true),
    };
    if (repeat === "monthday") return { ...item, day: number(payload, "day", 1, 31, true) || bad("day") };
    if (repeat === "weekday") {
      const days = payload.weekdays;
      if (!Array.isArray(days) || !days.length || !days.every((day) => [1, 2, 3, 4, 5, 6, 7].includes(day))) bad("weekdays");
      return { ...item, weekdays: [...new Set(days)].sort() };
    }
    const unit = payload.unit || "day";
    if (!UNITS[unit]) bad("unit");
    const every = "every" in payload ? number(payload, "every", 1, UNITS[unit], true) : number(payload, "days", 1, 36500, true);
    const km = number(payload, "km", 1, ODOMETER_MAX, true);
    if (!every && !km) bad("every");
    return { ...item, every, unit: every ? unit : null, km };
  }

  function addPeriod(day, every, unit) {
    if (unit === "day" || unit === "week") return addDays(day, every * (unit === "week" ? 7 : 1));
    const [year, month, date] = day.split("-").map(Number);
    const months = year * 12 + month - 1 + every * (unit === "year" ? 12 : 1);
    return monthDay(Math.floor(months / 12), months % 12, date);
  }

  // The first day of a calendar reminder later than this one.
  function nextDay(reminder, after) {
    if (reminder.repeat === "weekday") {
      const step = [1, 2, 3, 4, 5, 6, 7].find((count) => reminder.weekdays.includes(new Date(time(addDays(after, count))).getUTCDay() || 7));
      return addDays(after, step);
    }
    const [year, month] = after.split("-").map(Number);
    const found = monthDay(year, month - 1, reminder.day);
    return found > after ? found : monthDay(year + (month === 12 ? 1 : 0), month % 12, reminder.day);
  }

  const maxOdometer = (events) => events.reduce((most, event) => (event.odometer === undefined ? most : Math.max(most ?? 0, event.odometer)), null);

  function reminderStatus(reminder, events, today = dayOf(new Date())) {
    const found = events.filter((event) => fold(event.category) === fold(reminder.category));
    const result = {
      state: "never", count: found.length, current_km: maxOdometer(events), last_date: found.map((event) => event.date.slice(0, 10)).sort().pop() || null,
      last_km: maxOdometer(found), due_date: null, left_days: null, due_km: null, left_km: null,
    };
    const { start, repeat = "period", every, unit, km } = reminder;
    const last = result.last_date;
    const due = (day) => {
      result.due_date = day;
      result.left_days = Math.round((time(day) - time(today)) / 86400000);
    };
    if (repeat !== "period") {
      const since = start || String(reminder.created || today).slice(0, 10);
      due(last && last >= since ? nextDay(reminder, last) : nextDay(reminder, addDays(since, -1)));
      result.state = result.left_days < 0 ? "overdue" : result.left_days <= Math.min(LEAD_DAYS, CALENDAR_LEAD[repeat]) ? "soon" : "ok";
      return result;
    }
    if (!last && !start) return result;
    if (every) due(addPeriod([last, start].filter(Boolean).sort().pop(), every, unit));
    if (km && result.last_km !== null && result.current_km !== null) {
      result.due_km = result.last_km + km;
      result.left_km = result.due_km - result.current_km;
    }
    const within = (days, distance) => (result.left_days !== null && result.left_days < days) || (result.left_km !== null && result.left_km < distance);
    result.state = within(0, 0) ? "overdue" : within(LEAD_DAYS + 1, LEAD_KM + 1e-9) ? "soon" : "ok";
    return result;
  }

  const withStatus = (book, car, item) => ({ ...item, status: reminderStatus(item, Object.values(book.events[car.id])) });

  function saveReminder(book, car, current, payload) {
    const list = book.reminders[car.id];
    if (!current && Object.keys(list).length >= REMINDERS_MAX) fail(400, "too_many_reminders");
    const at = now();
    const { id, created } = current || { id: hex(8), created: at };
    list[id] = compact({ id, car: car.id, ...reminderFields(payload), created, modified: at });
    return withStatus(book, car, list[id]);
  }

  // The odometer from the car ---------------------------------------------------------------

  // Nothing is asked: a made-up reading, a little over the last event.
  function readOdometer(book, car) {
    if (!car.source) fail(409, "no_source");
    const km = Math.round((maxOdometer(Object.values(book.events[car.id])) || 0) + 18);
    return { km: car.source.unit === "mi" ? Math.round(Math.round(km / KM_PER_MILE) * KM_PER_MILE) : km, at: now(), cached: car.source.kind === "mqtt", source: car.source.kind };
  }

  function readCharge(car) {
    if (!car.source) fail(409, "no_source");
    if (!car.source.charge_entity && !car.source.charge_topic) fail(409, "no_charge_source");
    const reading = { kwh: 30.94, at: now(), cached: car.source.kind === "mqtt", source: car.source.kind };
    if (car.source.kind === "mqtt") return reading;
    // The history of Home Assistant: a plug moved to another socket, and a
    // charge three days before.
    const ago = (hours) => iso(Date.now() - hours * 3600000);
    return { ...reading, sessions: [
      { kwh: 30.94, start: ago(4), at: reading.at },
      { kwh: 6.2, start: ago(5), at: ago(4.1) },
      { kwh: 24.5, start: ago(77), at: ago(73) },
    ] };
  }

  function sourceFields(payload, old) {
    const { kind, unit = "auto" } = payload;
    if (!["ha", "mqtt"].includes(kind)) bad("kind");
    if (!["auto", "km", "mi"].includes(unit)) bad("unit");
    const url = text(payload, "url", 300, true).replace(/\/+$/, "");
    if (!(kind === "ha" ? /^https?:\/\/[^/@\s]+/ : /^mqtts?:\/\/[^/@\s]+/).test(url)) bad("url");
    const kept = Boolean(old && old.kind === kind && old.secret_set);
    if (kind === "ha") {
      const entity = text(payload, "entity", 200, true);
      if (!/^[a-z_]+\.[a-z0-9_]+$/.test(entity)) bad("entity");
      if (!text(payload, "token", 1000) && !kept) bad("token");
      const charge = text(payload, "charge_entity", 200);
      if (charge && !/^[a-z_]+\.[a-z0-9_]+$/.test(charge)) bad("charge_entity");
      return { kind, url, entity, unit, ...(charge ? { charge_entity: charge } : {}), secret_set: true };
    }
    const topic = text(payload, "topic", 300, true);
    if (/[+#]/.test(topic)) bad("topic");
    const charge = text(payload, "charge_topic", 300);
    if (/[+#]/.test(charge)) bad("charge_topic");
    const username = text(payload, "username", 200);
    const secret = Boolean(text(payload, "password", 500)) || (kept && username === old.username);
    return { kind, url, topic, username, json_key: text(payload, "json_key", 200), unit, ...(charge ? { charge_topic: charge, charge_json_key: text(payload, "charge_json_key", 200) } : {}), secret_set: secret };
  }

  function setSource(book, car, source) {
    book.cars[car.id] = { ...omit(car, "source"), ...(source ? { source } : {}), modified: now() };
    return book.cars[car.id];
  }

  // Import ----------------------------------------------------------------------------------

  const SCHEDULE = ["repeat", "every", "unit", "km", "day", "weekdays", "start"];
  const scheduleOf = (item) => JSON.stringify(SCHEDULE.map((key) => item[key] ?? (key === "repeat" ? "period" : null)));

  // The same event gives the same id at every import.
  async function importId(item, seen) {
    const key = [item.kind, item.date, fold(item.category), Math.round(item.odometer ?? -1), item.amount.toFixed(2)].join("|");
    seen[key] = (seen[key] || 0) + 1;
    return Array.from((await sha256(`${key}|${seen[key]}`)).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function mergeReminders(book, car, entries, at, result) {
    const list = book.reminders[car.id];
    entries.forEach((entry) => {
      const match = Object.values(list).find((item) => fold(item.category) === fold(entry.category));
      if (match) {
        if (!("repeat" in entry) && (match.repeat || "period") !== "period") return;
        if (scheduleOf(match) === scheduleOf(entry)) return;
        list[match.id] = { ...omit(match, ...SCHEDULE), ...compact(pick(entry, SCHEDULE)), modified: at };
        result.reminders_updated += 1;
      } else if (Object.keys(list).length < REMINDERS_MAX) {
        const id = hex(8);
        list[id] = { id, car: car.id, ...compact(entry), mail: true, created: at, modified: at };
        result.reminders_created += 1;
      }
    });
  }

  async function importEvents(book, car, entries, result, by, source, done) {
    const events = book.events[car.id];
    if (Object.keys(events).length + entries.length > EVENTS_MAX) fail(400, "too_many_events");
    const at = now();
    const seen = {};
    for (const entry of entries) {
      if (!isObject(entry)) fail(400, "bad_export");
      const fields = eventFields({ ...entry, files: [] });
      const id = EVENT_ID.test(entry.id || "") ? entry.id : await importId(fields, seen);
      if (events[id]) {
        result.unchanged += 1;
        continue;
      }
      events[id] = { id, car: car.id, ...fields, source: entry.source || source, created: entry.created || at, modified: at, by };
      result.created[fields.kind] += 1;
      done(entry, id);
    }
    return at;
  }

  const importResult = () => ({ created: { refuel: 0, service: 0, expense: 0, income: 0 }, unchanged: 0, reminders_created: 0, reminders_updated: 0 });

  async function importJson(book, car, payload, by) {
    if (!EXPORT_FORMATS.includes(payload.format) || !Array.isArray(payload.events) || !Array.isArray(payload.reminders || [])) fail(400, "bad_export");
    const result = { ...importResult(), event_ids: {} };
    const at = await importEvents(book, car, payload.events, result, by, "json", (entry, id) => { if (entry.id) result.event_ids[entry.id] = id; });
    mergeReminders(book, car, (payload.reminders || []).filter(isObject).map((entry) => compact(reminderFields(entry))), at, result);
    const filled = Object.fromEntries(Object.entries(pick(payload.car || {}, ["make", "model", "year", "vin", "plate", "notes"])).filter(([key, value]) => value && !car[key]));
    book.cars[car.id] = compact({ ...car, ...pick(carFields({ ...car, photo: null, ...filled }), Object.keys(filled)), imported: at });
    countEvents(book, car.id);
    return result;
  }

  async function importCarExpenses(book, car, payload, by) {
    const rate = number(payload, "rate", 0.000001, 1000) || 1;
    const found = window.CarExpenses.read(String(payload.text || ""), payload.vehicle, rate) || fail(400, "bad_carexpenses");
    const result = { vehicle: found.name, ...importResult(), expense_events: {}, car_id: found.vehicle_id };
    const at = await importEvents(book, car, found.events, result, by, "carexpenses", (entry, id) => { if (entry.ce_expense) result.expense_events[entry.ce_expense] = id; });
    mergeReminders(book, car, found.reminders, at, result);
    const filled = Object.fromEntries(Object.entries(found.vehicle).filter(([key, value]) => value && !car[key]));
    const notes = found.notes && !(car.notes || "").includes(found.notes.slice(0, 200)) ? `${car.notes || ""}\n\n${found.notes}`.trim().slice(0, 5000) : car.notes;
    book.cars[car.id] = compact({ ...car, ...filled, notes, imported: at });
    countEvents(book, car.id);
    return result;
  }

  // Keys, links and access --------------------------------------------------------------------

  const random = (bytes) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const newest = (items) => [...items].sort((a, b) => compare(b.created, a.created));
  const made = () => ({ created: now(), created_agent: navigator.userAgent.slice(0, 300), uses: 0 });

  function createKey(data, payload) {
    const scope = payload.scope ?? "read";
    if (!["read", "write"].includes(scope)) bad("scope");
    if (data.keys.length >= KEYS_MAX) fail(400, "too_many_keys");
    const id = hex(4);
    const key = `cars_${id}_${random(24)}`;
    const item = { id, name: text(payload, "name", 100) || "API", scope, hint: `cars_${id}_…${key.slice(-4)}`, ...made() };
    data.keys.push(item);
    return { ...item, key };
  }

  function createShare(data, payload) {
    const car = text(payload, "car", 32);
    if (car) getCar(data, site.email, car);
    const days = number(payload, "days", 1, 3650, true);
    if (data.shares.length >= SHARES_MAX) fail(400, "too_many_shares");
    const item = compact({ id: hex(4), name: text(payload, "name", 100), car, token: random(18), expires: days ? iso(Date.now() + days * 86400000) : null, ...made() });
    data.shares.push(item);
    return item;
  }

  function remove(data, list, id) {
    if (!data[list].some((item) => item.id === id)) fail(404, "not_found");
    data[list] = data[list].filter((item) => item.id !== id);
    return { deleted: id };
  }

  function users(data) {
    const ago = (days) => iso(Date.now() - days * 86400000);
    const user = { status: "CONFIRMED", enabled: true, admin: false, own_cars: true, mfa: false, self: false };
    return [
      { ...user, email: "alex@example.com", created: ago(310), mfa: true },
      { ...user, email: site.email, created: ago(730), admin: true, self: true },
      { ...user, email: "sam@example.com", status: "FORCE_CHANGE_PASSWORD", created: ago(4), own_cars: false },
    ].map((item) => ({ ...item, cars: carsOf(data, item.email).length }));
  }

  const given = (data) => data.grants.filter((grant) => grant.owner === site.email).map((grant) => omit(grant, "owner"));
  const roleIn = (data, owner, car) => (data.grants.find((grant) => grant.owner === owner && grant.car === car && grant.email === site.email) || {}).role;

  function give(data, payload) {
    const car = getCar(data, site.email, text(payload, "car", 32, true)).id;
    const email = cleanEmail(payload.email);
    const role = payload.role ?? "read";
    if (email === site.email) fail(400, "not_yourself");
    if (!ROLES.includes(role)) bad("role");
    if (!users(data).some((user) => user.email === email)) fail(404, "user_not_found");
    const known = data.grants.find((grant) => grant.owner === site.email && grant.car === car && grant.email === email);
    if (known) known.role = role;
    else if (given(data).length >= GRANTS_MAX) fail(400, "too_many_grants");
    else data.grants.push({ owner: site.email, car, email, role, created: now() });
    return { car, email, role };
  }

  function take(data, car, address) {
    const email = cleanEmail(address);
    const left = data.grants.filter((grant) => !(grant.owner === site.email && grant.car === car && grant.email === email));
    if (left.length === data.grants.length) fail(404, "not_found");
    data.grants = left;
    return { deleted: email, car };
  }

  function sharedCars(data) {
    return data.grants.filter((grant) => grant.email === site.email && bookOf(data, grant.owner).cars[grant.car]).map((grant) => ({
      ...pick(bookOf(data, grant.owner).cars[grant.car], ["id", "name", "make", "model", "year", "plate", "unit", "sold", "event_count", "last_event"]),
      owner: grant.owner, access: grant.role,
    }));
  }

  // Examples -------------------------------------------------------------------------------------

  function seed(moment) {
    const data = { books: {}, keys: [], shares: [], grants: [], prefs: { reminders: true } };
    const at = iso(moment);
    const today = dayOf(moment);
    site.seed.cars.forEach((entry) => {
      const owner = entry.owner || site.email;
      const book = bookOf(data, owner);
      const { id } = createCar(data, owner, entry.car, at);
      entry.events.forEach(({ days_ago, time: hour = "12:00", ...event }) => {
        const key = hex(8);
        book.events[id][key] = { id: key, car: id, ...eventFields({ ...event, date: `${addDays(today, -days_ago)}T${hour}` }), source: "seed", created: at, modified: at, by: owner };
      });
      countEvents(book, id);
      (entry.reminders || []).forEach((reminder) => saveReminder(book, book.cars[id], null, reminder));
      if (entry.source) setSource(book, book.cars[id], entry.source);
      Object.entries(entry.access || {}).forEach(([email, role]) => data.grants.push({ owner, car: id, email, role, created: at }));
    });
    return data;
  }

  // Requests ---------------------------------------------------------------------------------------

  // What each role may change; imports, the deletion and who may open a car
  // stay with its owner.
  const WRITES = { write: ["events", "reminders", "drafts", "files"], owner: ["events", "reminders", "drafts", "files", "source"] };

  async function carRoute(method, rest, query, body, data, owner, role) {
    const book = bookOf(data, owner);
    const guest = owner !== site.email || role === "share";
    const car = getCar(data, owner, rest[0]);
    const [section, id] = rest.slice(1);
    if (guest && method !== "GET" && !(WRITES[role] || []).includes(section) && !(role === "owner" && !section && method === "PUT")) fail(403, "read_only");
    const one = rest.length === 3;
    switch (`${method} ${section || ""}${one ? "/:id" : ""}`) {
      case "GET ": return { ...car, ...(guest && role !== "share" ? { access: role } : {}) };
      case "PUT ": return saveCar(book, car, guest ? { ...body, photo: car.photo } : body);
      case "DELETE ": return deleteCar(data, book, car);
      case "GET events": return { items: Object.values(book.events[car.id]) };
      case "POST events": return [201, createEvent(book, car, body, site.email)];
      case "GET drafts": return { items: Object.values(book.drafts[car.id]) };
      case "PUT drafts/:id": return DRAFT_KEY.test(id) ? saveDraft(book, car, id, body, site.email) : fail(404, "draft_not_found");
      case "DELETE drafts/:id":
        delete book.drafts[car.id][id];
        return { deleted: id };
      case "POST files": return presign(body);
      case "GET reminders": return { items: Object.values(book.reminders[car.id]).map((item) => withStatus(book, car, item)).sort((a, b) => compare(fold(a.category), fold(b.category))) };
      case "POST reminders": return [201, saveReminder(book, car, null, body)];
      case "PUT reminders/:id": return saveReminder(book, car, book.reminders[car.id][id] || fail(404, "reminder_not_found"), body);
      case "DELETE reminders/:id":
        if (!book.reminders[car.id][id]) fail(404, "reminder_not_found");
        delete book.reminders[car.id][id];
        return { deleted: id };
      case "GET odometer": return guest && !WRITES[role] ? fail(403, "read_only") : readOdometer(book, car);
      case "GET charge": return guest && !WRITES[role] ? fail(403, "read_only") : readCharge(car);
      case "GET source": return guest && role !== "owner" ? fail(403, "read_only") : { source: car.source || null };
      case "PUT source": return setSource(book, car, sourceFields(body, car.source));
      case "DELETE source": return setSource(book, car, null);
      case "POST import/:id":
        if (id === "json") return importJson(book, car, body, site.email);
        if (id === "carexpenses") return importCarExpenses(book, car, body, site.email);
        break;
      default:
    }
    if (section === "events" && id) return eventRoute(method, rest.slice(2), book, car, body, site.email);
    return fail(404, "not_found");
  }

  // /share/<token>/…: what the link shows, read only.
  function shareRoute(method, [token, ...rest], query, data) {
    const share = data.shares.find((item) => item.token === token && !(item.expires && item.expires < now())) || fail(404, "share_not_found");
    if (method !== "GET") fail(403, "read_only");
    Object.assign(share, { uses: share.uses + 1, last_used: now(), last_agent: navigator.userAgent.slice(0, 300) });
    if (!rest.length) return { name: share.name || "", car: share.car || null, expires: share.expires || null, lead_days: LEAD_DAYS, lead_km: LEAD_KM };
    const shown = carsOf(data, site.email).filter((car) => !share.car || car.id === share.car);
    if (rest[0] !== "cars" || ["odometer", "charge", "source"].includes(rest[2])) fail(404, "not_found");
    if (rest.length === 1) return { items: shown };
    if (!shown.some((car) => car.id === rest[1])) fail(404, "car_not_found");
    return carRoute("GET", rest.slice(1), query, {}, data, site.email, "share");
  }

  async function handle({ method, path, parts, query, body }, data) {
    const viewed = query.get("owner") ? cleanEmail(query.get("owner")) : site.email;
    if (parts[0] === "share") return shareRoute(method, parts.slice(1), query, data);
    if (parts[0] === "cars" && parts.length > 1) {
      const role = viewed === site.email ? "owner" : roleIn(data, viewed, parts[1]) || "read";
      return carRoute(method, parts.slice(1), query, body, data, viewed, role);
    }
    switch (`${method} ${path}`) {
      case "GET /me":
        return {
          email: site.email, admin: true, demo: true, prefs: data.prefs, mail: false, file_max_bytes: FILE_MAX_BYTES,
          lead_days: LEAD_DAYS, lead_km: LEAD_KM, own_cars: true,
        };
      case "PUT /me/prefs":
        if ("reminders" in body) data.prefs.reminders = typeof body.reminders === "boolean" ? body.reminders : fail(400, "bad_flag");
        return data.prefs;
      case "GET /version":
        return {
          version: site.version, repository: site.repository, url: `https://github.com/${site.repository}/releases`,
          latest: site.version, newer: [], checked_at: now(), error: null,
        };
      case "GET /cars":
        return { items: carsOf(data, viewed).map((car) => (viewed === site.email ? car : { ...car, access: roleIn(data, viewed, car.id) || "read" })) };
      case "POST /cars": return viewed === site.email ? [201, createCar(data, site.email, body)] : fail(403, "read_only");
      case "GET /shared": return { items: sharedCars(data) };
      case "GET /keys": return { items: newest(data.keys) };
      case "POST /keys": return [201, createKey(data, body)];
      case "DELETE /keys": return remove(data, "keys", query.get("id"));
      case "GET /shares": return { items: newest(data.shares) };
      case "POST /shares": return [201, createShare(data, body)];
      case "DELETE /shares": return remove(data, "shares", query.get("id"));
      case "GET /grants": return { items: given(data) };
      case "POST /grants": return [201, give(data, body)];
      case "DELETE /grants": return take(data, query.get("car"), query.get("email"));
      case "GET /admin/users": return { items: users(data) };
      case "GET /admin/owners": return { items: users(data).map(({ email, cars }) => ({ email, cars })) };
      case "POST /files": return presign(body);
      case "POST /upload":
        await files.put(body.get("key"), body.get("file"));
        return {};
      default: return parts[0] === "admin" ? refuse() : fail(404, "not_found");
    }
  }

  // The files of a visitor: shown by the page, and read by its export.
  files.showUnder("files/");
  const { fetch } = window;
  window.fetch = function (input, init) {
    const key = typeof input === "string" && input.startsWith("/files/") ? input.slice(1) : "";
    return files.has(key) ? Promise.resolve(new Response(files.blob(key))) : fetch.call(window, input, init);
  };

  serve({ seed, handle });
})();
