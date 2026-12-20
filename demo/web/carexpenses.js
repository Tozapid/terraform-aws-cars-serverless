// The import of a backup of the Android app Car Expenses for the static
// demo: lambda/carexpenses.py in the browser, where the format is described.
(function () {
  "use strict";

  const number = (value) => Number.parseFloat(String(value || "").replace(",", ".")) || 0;
  const day = (value) => (/^\d{8}$/.test(value || "") ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}T12:00` : null);
  const parts = (value) => String(value || "").split(";").map((part) => part.trim());

  // { name: [{ column: value }] } of every section but the pictures.
  function sections(text) {
    const found = {};
    let rows = null;
    let columns = null;
    text.split(/\r\n|\r|\n/).forEach((line) => {
      const head = line.match(/^### (.+?) info(?: \((.+)\))?\s*$/);
      const cells = line.split("\t").map((cell) => cell.trim());
      if (head && !head[1].startsWith("image")) {
        rows = [];
        columns = null;
        found[head[1] + (head[2] ? ` (${head[2]})` : "")] = rows;
      } else if (line.startsWith("###")) {
        rows = null;
      } else if (rows && !columns) {
        columns = cells;
      } else if (rows && cells.some(Boolean)) {
        rows.push(Object.fromEntries(columns.slice(0, cells.length).map((column, index) => [column, cells[index]])));
      }
    });
    return found;
  }

  function fuelOf(name, tank) {
    const text = String(name || "").toLowerCase();
    if (/lpg|gpl|autogas|propane|butane|бутан|пропан|(?<![а-яё])газ(?![а-яё])/.test(text)) return "lpg";
    if (/cng|methane|метан|(?<![а-яё])гнв(?![а-яё])/.test(text)) return "cng";
    if (/diesel|gasoil|gazole|дизел|(?<![а-яё])дт(?![а-яё])/.test(text)) return "diesel";
    if (/electr|kwh|квт/.test(text)) return "electric";
    return tank === "2" ? "lpg" : "petrol";
  }

  // The vehicle, its events and reminders, or null for another file.
  function read(text, wanted, rate) {
    const found = sections(text);
    const vehicles = found.vehicle || [];
    if (!vehicles.length) return null;
    const car = vehicles.find((row) => row.name === wanted) || vehicles[0];
    const name = car.name || "";
    const of = (section) => found[`${section} (${name})`] || [];
    const byId = (rows) => Object.fromEntries(rows.map((row) => [row._id, row]));
    const categories = byId(found.category || []);
    const patterns = byId([...(found.pattern || []), ...of("pattern")]);
    const tanks = byId(found.fuel_type || []);
    const money = (value) => Math.round(Math.abs(number(value)) * rate * 100) / 100;
    const events = [];
    const notes = [];
    const used = new Set();

    of("records").forEach((row) => {
      const date = day(row.date);
      const odometer = number(row.mileage);
      const volume = number(row.volume);
      const cost = number(row.cost);
      if (!date) return;
      if (!volume && !cost) {
        if (odometer) events.push({ kind: "expense", date, odometer, category: "Пробег", amount: 0, excluded: true, notes: row.note || "" });
        else if (row.note) notes.push(row.note);
        return;
      }
      events.push({
        kind: "refuel", date, odometer: odometer || null, category: row.type || "", fuel: fuelOf(row.type, (tanks[row.id_fueltype] || {}).tank_numb),
        quantity: Math.round(volume * 1000) / 1000, price: Math.round(number(row.volumecost) * rate * 1e6) / 1e6, amount: money(cost), notes: row.note || "",
      });
    });

    of("expenses").forEach((row) => {
      const date = day(row.date);
      if (!date) return;
      const [part, work, comments] = [parts(row.costpart), parts(row.costwork), parts(row.comment)];
      const note = [row.name, row.note].filter(Boolean).join(" ").trim();
      parts(row.id_pattern).forEach((id, index) => {
        const pattern = patterns[id] || {};
        const income = (categories[pattern.id_category] || {}).expense_type === "0";
        events.push({
          kind: income ? "income" : ["3", "4"].includes(pattern.id_category) ? "service" : "expense",
          date, odometer: number(row.mileage) || null, category: pattern.name || comments[index] || "Car Expenses",
          amount: money(number(part[index]) + number(work[index])), notes: [note, comments[index]].filter(Boolean).join("\n"),
          ce_expense: index === 0 ? row._id : null,
        });
        used.add(id);
      });
    });

    const deal = (prefix, kind, category) => {
      if (number(car[`${prefix}_price`]) && day(car[`${prefix}_date`])) {
        events.push({ kind, date: day(car[`${prefix}_date`]), odometer: number(car[`${prefix}_mileage`]) || null, category, amount: money(car[`${prefix}_price`]), notes: "Car Expenses" });
      }
    };
    deal("buy", "expense", "Покупка машины");
    deal("sell", "income", "Продажа машины");

    const reminders = [...used].sort((a, b) => number(a) - number(b)).map((id) => patterns[id] || {}).map((pattern) => {
      const km = ["1", "3"].includes(pattern.period_type) ? Math.trunc(number(pattern.period_mileage)) : 0;
      const months = ["2", "3"].includes(pattern.period_type) ? Math.trunc(number(pattern.period_month)) : 0;
      const years = months && months % 12 === 0;
      return { category: pattern.name, every: years ? months / 12 : months || null, unit: years ? "year" : months ? "month" : null, km: km || null };
    }).filter((item) => item.category && (item.km || item.every));

    const year = Number((car.veh_birthday || "").slice(0, 4));
    return {
      name, vehicle_id: car._id || "", notes: notes.join("\n\n"), events, reminders,
      vehicle: {
        make: car.veh_manufacturer || "", model: [car.veh_model, car.veh_modification].filter(Boolean).join(" "), vin: car.veh_vin || "",
        year: year >= 1886 && year <= 2100 ? year : null, sold: Boolean(day(car.sell_date)),
      },
    };
  }

  window.CarExpenses = { read };
})();
