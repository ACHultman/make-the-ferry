/**
 * The page. State in, DOM out, no framework: there is one screen.
 *
 * Every time shown here comes from core/view.ts, which calls the MCP server's
 * own schedule and cutoff code. This file decides nothing about ferries.
 *
 * One rule does live here, because it is about what is drawn: a time to leave
 * is shown only for a sailing the person has said they checked with BC
 * Ferries. Until then the page shows what the schedule file expects, what was
 * found when that file was compared with the operator's site, and a link to
 * the operator's page for the route.
 */
import { ACCURACY, type AccuracyNote, accuracyNote } from "../../../src/accuracy.js";
import type { TravelMode } from "../../../src/cutoffs.js";
import { type HolidayWarning, holidayWarning } from "../../../src/holidays.js";
import { CAVEAT_NO_BOOKING } from "../../../src/plan.js";
import { type Terminal, destinationsFrom } from "../../../src/schedule.js";
import {
  type LocalDate,
  addDays,
  compactDate,
  formatClock,
  formatDate,
  formatDay,
  formatDuration,
  formatIso,
  localDateOf,
  offsetMinutes,
  parseClock,
  parseDate,
  wallTimeToInstant,
} from "../../../src/time.js";
import { CONFIRMED_KEY, type Confirmation, parseConfirmed, pruneConfirmed, withConfirmed, withoutConfirmed } from "../core/confirmed.js";
import { type Link, type Trust, assessTrust, formatAge } from "../core/freshness.js";
import {
  DEFAULTS,
  MAX_BUFFER,
  MAX_CUTOFF,
  MAX_FAVOURITES,
  MAX_PRESETS,
  MAX_TRAVEL,
  type RoutePair,
  STORAGE_KEY,
  type Settings,
  clampMinutes,
  parseSettings,
  serializeSettings,
} from "../core/settings.js";
import { type Answer, type Row, answer, network } from "../core/view.js";
import { clockOn, cutoffSentence, dayWord, formatCountdown, longDay, spoken, working } from "../core/words.js";
import { AppTooOldError, type Loaded, readStored, refresh } from "./store.js";
import { registerServiceWorker } from "./sw-client.js";

declare const __APP_VERSION__: string;

const CHECK_EVERY_MS = 15 * 60_000;
const RETRY_OFFLINE_MS = 60_000;
const RECHECK_ON_RETURN_MS = 5 * 60_000;

// ---------------------------------------------------------------- DOM helpers

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} is missing from the page`);
  return node as T;
}

type Child = Node | string | false | undefined | null;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    node.setAttribute(name, value === true ? "" : value);
  }
  for (const child of children) {
    if (child === false || child === undefined || child === null) continue;
    node.append(child);
  }
  return node;
}

const present = (children: readonly Child[]): (Node | string)[] =>
  children.filter((c): c is Node | string => c !== false && c !== undefined && c !== null);

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

// ----------------------------------------------------------------------- state

interface State {
  settings: Settings;
  loaded: Loaded | undefined;
  link: Link;
  checking: boolean;
  lastAttempt: number;
  /** Undefined is today, whatever today is. */
  date: LocalDate | undefined;
  selected: number | undefined;
  tooOld: boolean;
  applyUpdate: (() => void) | undefined;
  /** Set when there is no schedule at all and the site cannot be reached. */
  failed: boolean;
  /** Sailings the person has said they checked with BC Ferries. */
  confirmed: Confirmation[];
  /** Whether the form for a time the file does not list is open, and what is wrong with what was typed. */
  otherOpen: boolean;
  otherError: string;
}

function loadSettings(): Settings {
  try {
    return parseSettings(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULTS;
  }
}

function loadConfirmed(): Confirmation[] {
  try {
    return parseConfirmed(localStorage.getItem(CONFIRMED_KEY), Date.now());
  } catch {
    return [];
  }
}

const state: State = {
  settings: loadSettings(),
  loaded: undefined,
  link: "unknown",
  checking: false,
  lastAttempt: 0,
  date: undefined,
  selected: undefined,
  tooOld: false,
  applyUpdate: undefined,
  failed: false,
  confirmed: loadConfirmed(),
  otherOpen: false,
  otherError: "",
};

let lastSignature = "";

function update(patch: Partial<Settings>): void {
  state.settings = { ...state.settings, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, serializeSettings(state.settings));
  } catch {
    // Private mode or a full disk. The choice holds until the tab closes.
  }
  render();
}

function setConfirmed(list: Confirmation[]): void {
  state.confirmed = list;
  try {
    // Nothing to keep, nothing kept.
    if (list.length === 0) localStorage.removeItem(CONFIRMED_KEY);
    else localStorage.setItem(CONFIRMED_KEY, JSON.stringify(list));
  } catch {
    // Private mode or a full disk. The confirmation holds until the tab closes.
  }
  render();
}

// ---------------------------------------------------------------------- routes

/** The network is worked out once per schedule, not once per tick. */
const networks = new WeakMap<object, ReturnType<typeof network>>();
function networkOf(loaded: Loaded): ReturnType<typeof network> {
  let net = networks.get(loaded.feed);
  if (!net) {
    net = network(loaded.feed);
    networks.set(loaded.feed, net);
  }
  return net;
}

function terminalName(id: string): string {
  return state.loaded?.feed.terminals.get(id)?.name ?? id;
}

function validPair(pair: RoutePair | undefined): pair is RoutePair {
  if (!pair || !state.loaded) return false;
  return networkOf(state.loaded).some((n) => n.terminal.id === pair.from && n.destinations.some((d) => d.id === pair.to));
}

/** Make sure the chosen route exists in the schedule in hand. Returns the pair to use, if there is any. */
function currentRoute(): RoutePair | undefined {
  if (!state.loaded) return undefined;
  if (validPair(state.settings.route)) return state.settings.route;
  const favourite = state.settings.favourites.find(validPair);
  if (favourite) return favourite;
  const fallback = { from: "vancouver-tsawwassen", to: "victoria-swartz-bay" };
  if (validPair(fallback)) return fallback;
  const first = networkOf(state.loaded)[0];
  const to = first?.destinations[0];
  return first && to ? { from: first.terminal.id, to: to.id } : undefined;
}

function chooseRoute(route: RoutePair): void {
  state.selected = undefined;
  state.otherOpen = false;
  state.otherError = "";
  update({ route });
}

function fillSelect(select: HTMLSelectElement, terminals: readonly Terminal[], value: string): void {
  const signature = terminals.map((t) => t.id).join("|");
  if (select.dataset["options"] !== signature) {
    select.replaceChildren(...terminals.map((t) => h("option", { value: t.id }, t.name)));
    select.dataset["options"] = signature;
  }
  if (select.value !== value) select.value = value;
  select.disabled = terminals.length === 0;
}

function renderRoute(route: RoutePair | undefined): void {
  const from = $<HTMLSelectElement>("from");
  const to = $<HTMLSelectElement>("to");
  const swap = $<HTMLButtonElement>("swap");
  const favourite = $<HTMLButtonElement>("favourite");
  const list = $<HTMLUListElement>("favourites");
  if (!state.loaded || !route) {
    swap.disabled = true;
    favourite.disabled = true;
    return;
  }
  const net = networkOf(state.loaded);
  fillSelect(from, net.map((n) => n.terminal), route.from);
  fillSelect(to, net.find((n) => n.terminal.id === route.from)?.destinations ?? [], route.to);

  swap.disabled = !validPair({ from: route.to, to: route.from });
  const isFavourite = state.settings.favourites.some((f) => f.from === route.from && f.to === route.to);
  favourite.disabled = !isFavourite && state.settings.favourites.length >= MAX_FAVOURITES;
  favourite.setAttribute("aria-pressed", String(isFavourite));

  const favourites = state.settings.favourites.filter(validPair);
  const signature = favourites.map((f) => `${f.from}>${f.to}`).join("|") + `#${route.from}>${route.to}`;
  if (list.dataset["sig"] !== signature) {
    list.dataset["sig"] = signature;
    list.hidden = favourites.length === 0;
    list.replaceChildren(
      ...favourites.map((f) => {
        const current = f.from === route.from && f.to === route.to;
        const button = h(
          "button",
          { type: "button", class: "chip", "aria-current": current ? "true" : undefined },
          terminalName(f.from),
          h("span", { "aria-hidden": "true" }, " → "),
          h("span", { class: "vh" }, " to "),
          terminalName(f.to),
        );
        button.addEventListener("click", () => chooseRoute(f));
        return h("li", {}, button);
      }),
    );
  }
}

// -------------------------------------------------------------------- controls

function setNumber(input: HTMLInputElement, value: number | undefined): void {
  // Leave a field alone while someone is typing in it, unless it is showing a different number.
  const text = value === undefined ? "" : String(value);
  if (document.activeElement === input && (input.value === "" || Number(input.value) === value)) return;
  if (input.value !== text) input.value = text;
}

function renderControls(): void {
  const s = state.settings;
  setNumber($<HTMLInputElement>("travel"), s.travelMinutes);
  setNumber($<HTMLInputElement>("buffer"), s.bufferMinutes);
  setNumber($<HTMLInputElement>("cutoff"), s.cutoffMinutes);
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) radio.checked = radio.value === s.mode;
  $<HTMLInputElement>("booking").checked = s.hasBooking;
  const theme = $<HTMLSelectElement>("theme");
  if (theme.value !== s.theme) theme.value = s.theme;
  if (s.theme === "auto") delete document.documentElement.dataset["theme"];
  else document.documentElement.dataset["theme"] = s.theme;

  const list = $<HTMLUListElement>("presets");
  const signature = s.presets.map((p) => `${p.name}=${p.minutes}`).join("|") + `#${s.travelMinutes}`;
  if (list.dataset["sig"] !== signature) {
    list.dataset["sig"] = signature;
    list.hidden = s.presets.length === 0;
    list.replaceChildren(
      ...s.presets.map((preset, index) => {
        const apply = h(
          "button",
          { type: "button", class: "chip", "aria-pressed": String(preset.minutes === s.travelMinutes) },
          `${preset.name}: ${preset.minutes} min`,
        );
        apply.addEventListener("click", () => update({ travelMinutes: preset.minutes }));
        const remove = h("button", { type: "button", class: "chip-remove", "aria-label": `Remove the saved travel time “${preset.name}”` }, "×");
        remove.addEventListener("click", () => {
          update({ presets: s.presets.filter((_, i) => i !== index) });
          $("preset-open").focus();
        });
        return h("li", { class: "chip-pair" }, apply, remove);
      }),
    );
  }
  $<HTMLButtonElement>("preset-open").disabled = s.presets.length >= MAX_PRESETS;
}

// ---------------------------------------------------------------------- answer

function question(route: RoutePair): Parameters<typeof answer>[1] {
  const s = state.settings;
  return {
    fromId: route.from,
    toId: route.to,
    date: state.date,
    mode: s.mode,
    hasBooking: s.hasBooking,
    travelMinutes: s.travelMinutes,
    bufferMinutes: s.bufferMinutes,
    cutoffMinutes: s.cutoffMinutes,
    selectedDeparture: state.selected,
    confirmed: state.confirmed.filter((c) => c.from === route.from && c.to === route.to).map((c) => c.at),
  };
}

const time = (instant: Date, text: string): HTMLTimeElement => h("time", { datetime: formatIso(instant) }, text);

/** Zones that keep Vancouver's time. A device set to one of these and still off has old rules, not a different zone. */
const BC_ZONES = new Set(["America/Vancouver", "Canada/Pacific"]);

const SCHEDULES_URL = "https://www.bcferries.com/routes-fares/schedules";

function warning(title: string, detail: string, link?: { href: string; text: string }): HTMLElement {
  return h(
    "div",
    { class: "warning", role: "alert" },
    h("p", { class: "warning-title" }, title),
    h("p", {}, detail),
    link ? h("p", {}, h("a", { href: link.href, rel: "noopener noreferrer" }, link.text)) : undefined,
  );
}

function sailingPhrase(row: Row, today: LocalDate): string {
  return `the ${clockOn(row.departure, today)} sailing`;
}

/** What comparing the schedule file with the operator's site found for the route on show. */
function noteFor(ans: Answer | undefined, now: Date): AccuracyNote | undefined {
  if (!state.loaded || ans?.kind !== "ok") return undefined;
  const routes = destinationsFrom(state.loaded.feed, ans.from).get(ans.to.id)?.routes ?? [];
  return accuracyNote(ans.from.id, ans.to.id, routes, state.loaded.feed.info.version, localDateOf(now));
}

/** The link that is always next to the answer: the operator's page for this route, or its list of schedules. */
function checkLink(note: AccuracyNote, again: boolean): HTMLElement {
  return h(
    "p",
    { class: "check" },
    h("a", { id: "check-link", href: note.link.url, rel: "noopener noreferrer" }, again ? "Check this sailing with BC Ferries again" : "Check this sailing with BC Ferries"),
    note.link.exact ? " Their schedule for this route. Pick the date there." : " Their list of schedules. Pick this route and the date there.",
  );
}

function record(note: AccuracyNote): HTMLElement {
  return h(
    "p",
    { class: `record ${note.record}`, id: "record" },
    note.finding,
    " ",
    h("a", { href: ACCURACY.reportUrl, rel: "noopener noreferrer" }, "How I checked"),
    ".",
  );
}

function confirmation(ans: Extract<Answer, { kind: "ok" }>, row: Row): Confirmation {
  return { from: ans.from.id, to: ans.to.id, at: row.departure.getTime() };
}

/** For a sailing BC Ferries lists and the schedule file does not: the person types the time they read. */
function otherTime(ans: Extract<Answer, { kind: "ok" }>, typed: string): Child[] {
  if (!state.otherOpen) {
    const open = h("button", { type: "button", class: "link-button", id: "other-open" }, "BC Ferries shows a different time");
    open.addEventListener("click", () => {
      state.otherOpen = true;
      state.otherError = "";
      render();
      $("other-time").focus();
    });
    return [h("p", {}, open)];
  }
  const input = h("input", { id: "other-time", type: "time", required: true, autocomplete: "off", "aria-describedby": state.otherError ? "other-error" : undefined });
  input.value = typed;
  const cancel = h("button", { type: "button", id: "other-cancel" }, "Cancel");
  cancel.addEventListener("click", () => {
    state.otherOpen = false;
    state.otherError = "";
    render();
    $("answer").focus();
  });
  const form = h(
    "form",
    { id: "other-form", class: "other-form" },
    h("label", { for: "other-time" }, `Departure time on BC Ferries’ page for ${formatDay(ans.date)}`),
    h("div", { class: "row" }, input, h("button", { type: "submit" }, "Use this time"), cancel),
    state.otherError ? h("p", { id: "other-error", class: "field-error", role: "alert" }, state.otherError) : undefined,
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const clock = parseClock(input.value);
    if (!clock) {
      state.otherError = "Enter the departure time as it is on BC Ferries’ page, for example 12:00.";
      render();
      return;
    }
    const at = wallTimeToInstant(ans.date, clock.hour, clock.minute);
    if (at.getTime() < Date.now()) {
      state.otherError = "That time has already passed. Pick a later day below if it is for another date.";
      render();
      return;
    }
    state.otherOpen = false;
    state.otherError = "";
    state.selected = at.getTime();
    setConfirmed(withConfirmed(state.confirmed, { from: ans.from.id, to: ans.to.id, at: at.getTime() }, Date.now()));
    $("answer").focus();
  });
  return [form];
}

function renderAnswer(ans: Answer | undefined, trust: Trust | undefined, holiday: HolidayWarning | undefined, note: AccuracyNote | undefined, now: Date): void {
  const body = $("answer-body");
  const today = localDateOf(now);

  if (!state.loaded || !trust) {
    body.replaceChildren(
      state.failed
        ? warning(
            "No schedule yet",
            "This device has never downloaded the schedule and the site cannot be reached right now. Connect once and it will work offline after that.",
          )
        : h("p", { class: "kicker" }, "Loading the schedule"),
    );
    return;
  }
  if (trust.blocked) {
    body.replaceChildren(warning(trust.title, trust.detail, { href: SCHEDULES_URL, text: "Schedules at bcferries.com" }));
    return;
  }
  if (!ans || ans.kind === "no-route") {
    body.replaceChildren(h("p", { class: "kicker" }, "Pick a route"), h("p", {}, "The schedule has no direct sailing between those two terminals."));
    return;
  }
  if (ans.kind === "outside-window") {
    const info = state.loaded.feed.info;
    body.replaceChildren(
      warning(
        "Outside the published schedule",
        `The published schedule covers ${longDay(info.validFrom)} to ${longDay(info.validTo)}. ${formatDay(ans.date)} is outside that, so there is nothing honest to say about it yet.`,
      ),
    );
    return;
  }

  const nodes: Child[] = [];
  const s = state.settings;
  const row = ans.headline;
  // What is half typed into the form survives a redraw.
  const typed = (document.getElementById("other-time") as HTMLInputElement | null)?.value ?? "";

  if (ans.rule.notOffered) {
    nodes.push(
      h("p", { class: "kicker" }, "A reservation is required"),
      h("p", {}, `${ans.rule.notOffered} Tick “I have a reservation” below to see when to leave.`),
    );
    body.replaceChildren(...present(nodes));
    return;
  }

  // An old copy or a wrong clock is said first, whatever follows.
  if (trust.loud) nodes.push(warning(trust.title, trust.detail));
  if (holiday) nodes.push(warning(holiday.title, holiday.detail));
  const lead = h("p", { class: "lead", id: "lead" }, "Leave ", h("strong", {}, formatDuration(ans.lead)), " before the sailing you confirm.");
  const sum = `Departure, minus ${ans.rule.closesMinutes} min check-in cutoff, minus ${s.travelMinutes} min travel, minus ${s.bufferMinutes} min buffer.`;

  if (!row) {
    nodes.push(
      h("p", { class: "kicker" }, "Nothing listed"),
      h("p", {}, `The schedule file lists nothing from ${ans.from.name} to ${ans.to.name} in the two weeks from ${formatDay(ans.date)}. That does not mean nothing sails.`),
      note && record(note),
      note && checkLink(note, false),
      lead,
      ...otherTime(ans, typed),
    );
    body.replaceChildren(...present(nodes));
    return;
  }

  if (!row.confirmed) {
    // No time to leave here. The file has been wrong about real sailings, so the number waits for the person.
    const confirm = h("button", { type: "button", class: "confirm", id: "confirm" }, `I checked. The ${clockOn(row.departure, today)} is sailing`);
    confirm.addEventListener("click", () => {
      setConfirmed(withConfirmed(state.confirmed, confirmation(ans, row), Date.now()));
      $("answer").focus();
    });
    nodes.push(
      h("p", { class: "kicker unconfirmed" }, "Not confirmed"),
      h(
        "p",
        { class: "expected" },
        "The schedule file expects a ",
        h("strong", {}, time(row.departure, clockOn(row.departure, today))),
        ` sailing from ${ans.from.name}.`,
        row.verdict === "too_late" ? " If it runs as listed, it is too late to make." : "",
      ),
      note && record(note),
      lead,
      note && checkLink(note, false),
      h("p", {}, confirm),
      ...otherTime(ans, typed),
      h("p", { class: "working" }, sum),
    );
    if (!s.hasBooking && s.mode === "vehicle") nodes.push(h("p", { class: "caveat" }, CAVEAT_NO_BOOKING));
  } else {
    const byDay = dayWord(localDateOf(row.by), today);
    if (trust.level === "clock") {
      // The sum is right. The countdown would not be, so the big type stays away.
      nodes.push(
        h(
          "p",
          { class: "demoted" },
          "By your device's clock: ",
          row.verdict === "too_late" ? "you needed to leave by " : "leave by ",
          time(row.by, clockOn(row.by, today)),
          ` for ${sailingPhrase(row, today)}.`,
        ),
      );
    } else if (row.verdict === "too_late") {
      nodes.push(
        h("p", { class: "kicker late" }, `Too late for ${sailingPhrase(row, today)}`),
        h("p", { class: "big late" }, h("s", {}, time(row.by, formatClock(row.by)))),
        h("p", { class: "count" }, "You needed to leave by then. That was ", h("span", { id: "count", role: "timer" }, ""), " ago."),
      );
    } else {
      nodes.push(
        h("p", { class: `kicker ${row.verdict === "leave_now" ? "now" : ""}` }, row.verdict === "leave_now" ? "Leave now" : "Leave by", byDay ? ` · ${byDay}` : ""),
        h("p", { class: "big" }, time(row.by, formatClock(row.by))),
        h(
          "p",
          { class: "count" },
          row.verdict === "leave_now" ? "" : "in ",
          h("span", { id: "count", role: "timer" }, ""),
          row.verdict === "leave_now" ? " to spare" : "",
        ),
      );
    }
    const sailing = row.sailing;
    nodes.push(
      h(
        "p",
        { class: "for" },
        "To make ",
        h("strong", {}, sailingPhrase(row, today)),
        ` from ${ans.from.name}, which you checked with BC Ferries. `,
        sailing
          ? `The schedule file expects it at ${ans.to.name} at ${clockOn(sailing.arrival, localDateOf(row.departure))}.`
          : "The schedule file does not list it, so there is no arrival time here.",
        sailing && sailing.stops.length > 0 ? ` Via ${sailing.stops.map((t) => t.name).join(", ")}.` : "",
        sailing?.byRequest ? " This call is by request: phone the operator." : "",
      ),
    );
    if (row.earliest && row.verdict !== "too_late") {
      nodes.push(h("p", { class: "for" }, `Not before ${clockOn(row.earliest, today)}, or you arrive before check-in opens.`));
    }
    const undo = h("button", { type: "button", class: "link-button", id: "unconfirm" }, "I have not checked it");
    undo.addEventListener("click", () => {
      if (!row.sailing) state.selected = undefined;
      setConfirmed(withoutConfirmed(state.confirmed, confirmation(ans, row)));
      $("answer").focus();
    });
    nodes.push(note && checkLink(note, true), h("p", { class: "working" }, working(row, ans.rule, s.travelMinutes, s.bufferMinutes)));
    if (!s.hasBooking && s.mode === "vehicle") nodes.push(h("p", { class: "caveat" }, CAVEAT_NO_BOOKING));
    nodes.push(h("p", {}, undo), ...otherTime(ans, typed));
  }
  if (ans.picked) {
    const next = h("button", { type: "button", class: "link-button" }, "Show the next sailing I can make instead");
    next.addEventListener("click", () => {
      state.selected = undefined;
      render();
      $("answer").focus();
    });
    nodes.push(h("p", {}, next));
  }
  body.replaceChildren(...present(nodes));
}

function renderCountdown(ans: Answer | undefined, now: Date): void {
  const node = document.getElementById("count");
  if (!node || ans?.kind !== "ok" || !ans.headline?.confirmed) return;
  const delta = ans.headline.by.getTime() - now.getTime();
  setText(node, formatCountdown(Math.abs(delta)));
}

function renderSailings(ans: Answer | undefined, trust: Trust | undefined, now: Date): void {
  const list = $<HTMLOListElement>("sailings");
  const note = $("sailings-note");
  const today = localDateOf(now);
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset["departure"] : undefined;

  if (!ans || ans.kind !== "ok" || !trust || trust.blocked) {
    list.replaceChildren();
    setText(note, trust?.blocked ? "No times to show." : "");
    return;
  }
  const where = `${ans.from.name} to ${ans.to.name}, ${ans.isToday ? "today" : dayWord(ans.date, today) || formatDay(ans.date)} (${formatDay(ans.date)}).`;
  const old = trust.loud ? " This copy of the file is old or cannot be checked." : "";
  setText(
    note,
    ans.rows.length === 0
      ? `${where} ${ans.isToday ? "The schedule file lists nothing more today." : "The schedule file lists nothing that day."} That does not mean nothing sails.${old}`
      : `${where} ${ans.isToday ? "From now." : "The whole day."} From the schedule file: expected, not confirmed. Pick one to aim for it.${old}`,
  );

  list.replaceChildren(
    ...ans.rows.map((row) => {
      const departure = row.departure.getTime();
      const isHeadline = ans.headline?.departure.getTime() === departure;
      const sailing = row.sailing;
      // A time to leave only where the person has confirmed the sailing.
      const verdict = ans.rule.notOffered
        ? "reservation required"
        : !row.confirmed
          ? row.verdict === "too_late"
            ? "expected, too late to make"
            : "expected, not checked"
          : row.verdict === "too_late"
            ? "confirmed, too late to make"
            : row.verdict === "leave_now"
              ? `confirmed, leave now, by ${clockOn(row.by, today)}`
              : `confirmed, leave by ${clockOn(row.by, today)}`;
      const button = h(
        "button",
        {
          type: "button",
          class: `sailing ${row.verdict} ${row.confirmed ? "confirmed" : "expected"}${trust.loud ? " old" : ""}`,
          "aria-pressed": String(ans.picked && isHeadline),
          "data-departure": String(departure),
        },
        h("span", { class: "sailing-time" }, time(row.departure, formatClock(row.departure))),
        h(
          "span",
          { class: "sailing-detail" },
          sailing
            ? `arrives ${clockOn(sailing.arrival, row.localDate)}, ${formatDuration(Math.floor((sailing.arrival.getTime() - departure) / 60_000))}`
            : "the time you read on BC Ferries’ page. Not in the schedule file",
          sailing && sailing.stops.length > 0 ? `, via ${sailing.stops.map((t) => t.name).join(", ")}` : "",
          sailing?.byRequest ? ", by request" : "",
        ),
        h(
          "span",
          { class: "sailing-verdict" },
          verdict,
          isHeadline && !ans.picked ? h("span", { class: "tag" }, row.confirmed ? "next you can make" : "next, if it runs") : false,
        ),
      );
      button.addEventListener("click", (event) => {
        state.selected = state.selected === departure ? undefined : departure;
        render();
        // A tap far down the list changes a number that is off screen. Bring it back. Keyboard focus stays put.
        if (event.detail > 0) {
          const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
          $("answer").scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
        }
      });
      return h("li", {}, button);
    }),
  );
  if (focused) list.querySelector<HTMLElement>(`[data-departure="${focused}"]`)?.focus();
}

// ------------------------------------------------------------- data and notices

function renderDays(now: Date): void {
  const today = localDateOf(now);
  const tomorrow = addDays(today, 1);
  const chosen = state.date ?? today;
  const info = state.loaded?.feed.info;
  $("day-today").setAttribute("aria-pressed", String(state.date === undefined));
  const tomorrowButton = $<HTMLButtonElement>("day-tomorrow");
  tomorrowButton.setAttribute("aria-pressed", String(formatDate(chosen) === formatDate(tomorrow)));
  tomorrowButton.disabled = info !== undefined && info.validTo !== "" && compactDate(tomorrow) > info.validTo;
  const input = $<HTMLInputElement>("date");
  const min = info && info.validFrom > compactDate(today) ? parseDate(info.validFrom) : today;
  const max = info ? parseDate(info.validTo) : undefined;
  if (min) input.min = formatDate(min);
  if (max) input.max = formatDate(max);
  if (document.activeElement !== input && input.value !== formatDate(chosen)) input.value = formatDate(chosen);
}

function renderData(trust: Trust | undefined): void {
  const status = $("data-status");
  const loaded = state.loaded;
  if (!loaded || !trust) {
    setText(status, "");
    return;
  }
  const { source, builtAt } = loaded.index;
  const built = new Date(builtAt);
  const prefix = state.checking && state.link === "unknown" ? "Checking for a newer schedule. " : state.link === "offline" ? "Offline. " : "";
  setText(
    status,
    `${prefix}Published schedule for ${longDay(source.validFrom)} to ${longDay(source.validTo)}. ` +
      `Data built ${formatDay(localDateOf(built))} at ${formatClock(built)}, ${formatAge(trust.ageMs)} ago.`,
  );
  status.className = `data-status ${trust.level}`;

  const facts = $("data-facts");
  const signature = `${loaded.index.build}|${builtAt}|${state.link}`;
  if (facts.dataset["sig"] !== signature) {
    facts.dataset["sig"] = signature;
    const fact = (name: string, ...value: Child[]): Child[] => [h("dt", {}, name), h("dd", {}, ...value)];
    const again = h("button", { type: "button", class: "link-button" }, "Check again now");
    again.addEventListener("click", () => void check());
    facts.replaceChildren(
      ...([
        ...fact("Schedule covers", `${longDay(source.validFrom)} to ${longDay(source.validTo)}`),
        ...fact("Feed version", source.feedVersion || "not stated"),
        ...fact("Data built", `${formatDay(localDateOf(built))} ${localDateOf(built).year} at ${formatClock(built)} Pacific`),
        ...fact(
          "Last check from this device",
          state.link === "live" ? "reached the site" : state.link === "offline" ? "could not reach the site" : "in progress",
          " ",
          again,
        ),
      ].filter((n): n is Node => n instanceof Node)),
    );
    $("attribution").replaceChildren(
      `Schedule: ${source.name}, published by ${source.publisher || "a publisher the feed does not name"}, at `,
      h("a", { href: source.url, rel: "noopener noreferrer" }, "data.trilliumtransit.com"),
      `. ${source.license ? `Licence as stated in the feed: ${source.license}.` : "The feed states no licence."} ` +
        "The times here are worked out from that file by a build that runs a few times a day. Your browser never contacts BC Ferries or the feed's host.",
    );
  }
}

function renderNotices(now: Date): void {
  const box = $("notices");
  const deviceOffset = -now.getTimezoneOffset();
  const pacificOffset = offsetMinutes(now);
  const zone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return "";
    }
  })();
  const signature = `${state.applyUpdate ? 1 : 0}|${state.tooOld ? 1 : 0}|${deviceOffset - pacificOffset}|${zone}`;
  if (box.dataset["sig"] === signature) return;
  box.dataset["sig"] = signature;
  const nodes: Node[] = [];
  if (state.tooOld) {
    const reload = h("button", { type: "button" }, "Reload");
    reload.addEventListener("click", () => (state.applyUpdate ? state.applyUpdate() : location.reload()));
    nodes.push(
      h("div", { class: "notice strong", role: "alert" }, h("p", {}, "The schedule has moved to a format this copy of the app cannot read. Reload to get the current app."), reload),
    );
  } else if (state.applyUpdate) {
    const reload = h("button", { type: "button", id: "update-reload" }, "Reload");
    reload.addEventListener("click", () => state.applyUpdate?.());
    nodes.push(h("div", { class: "notice", role: "status" }, h("p", {}, "A new version of this app is ready."), reload));
  }
  if (deviceOffset !== pacificOffset) {
    const hours = Math.abs(deviceOffset - pacificOffset) / 60;
    const amount = `${Number.isInteger(hours) ? hours : hours.toFixed(1)} ${hours === 1 ? "hour" : "hours"}`;
    nodes.push(
      h(
        "div",
        { class: "notice", id: "zone-notice" },
        h(
          "p",
          {},
          // British Columbia stopped changing its clocks in 2026. A device that has not been updated since still falls back in November.
          BC_ZONES.has(zone)
            ? `Times here are Vancouver time. Your device is set to ${zone} but its clock is ${amount} ${deviceOffset > pacificOffset ? "ahead of" : "behind"} Vancouver, which usually means its time zone rules predate 2026. Update the device, or go by the times here.`
            : `Times here are Pacific time, as in Vancouver. Your device is set to ${zone || "another time zone"}, ${amount} ${deviceOffset > pacificOffset ? "ahead" : "behind"}.`,
        ),
      ),
    );
  }
  box.replaceChildren(...nodes);
}

// ---------------------------------------------------------------------- render

function render(): void {
  const now = new Date();
  const today = localDateOf(now);
  // "Tomorrow" becomes today at midnight, and a date in the past is no longer a question.
  if (state.date && formatDate(state.date) <= formatDate(today)) state.date = undefined;

  const route = currentRoute();
  const loaded = state.loaded;
  const measured = loaded
    ? assessTrust({ builtAt: loaded.index.builtAt, validFrom: loaded.feed.info.validFrom, validTo: loaded.feed.info.validTo }, now, state.link)
    : undefined;
  const ans = loaded && route ? answer(loaded.feed, question(route), now) : undefined;
  // The day being looked at, and the day of the sailing in the big type, which after the last boat is tomorrow.
  const shown = [state.date ?? today, ...(ans?.kind === "ok" && ans.headline ? [localDateOf(ans.headline.departure)] : [])];
  const trust = measured;
  const holiday = ans?.kind === "ok" && !trust?.blocked ? holidayWarning(shown) : undefined;
  const note = noteFor(ans, now);
  // Confirmations of sailings long gone are dropped, here and in storage.
  if (state.confirmed.some((c) => c.at < now.getTime() - 6 * 3_600_000)) {
    state.confirmed = pruneConfirmed(state.confirmed, now.getTime());
    try {
      if (state.confirmed.length === 0) localStorage.removeItem(CONFIRMED_KEY);
      else localStorage.setItem(CONFIRMED_KEY, JSON.stringify(state.confirmed));
    } catch {
      // Storage is unavailable. The list in memory is pruned all the same.
    }
  }
  // A picked sailing that has left is gone from the list. Stop aiming for it.
  if (ans?.kind === "ok" && state.selected !== undefined && !ans.picked) state.selected = undefined;

  renderRoute(route);
  renderControls();
  renderDays(now);
  renderNotices(now);
  renderData(trust);

  const signature = JSON.stringify([
    loaded?.index.build,
    state.failed,
    trust?.level,
    trust?.title,
    trust?.detail,
    holiday?.title,
    holiday?.detail,
    note?.finding,
    note?.link.url,
    state.otherOpen,
    state.otherError,
    formatDate(today),
    state.settings.travelMinutes,
    state.settings.bufferMinutes,
    state.settings.mode,
    state.settings.hasBooking,
    ans?.kind,
    ans?.kind === "ok"
      ? [ans.from.id, ans.to.id, formatDate(ans.date), ans.rule.text, ans.rule.closesMinutes, ans.picked, ans.headline?.departure.getTime(), ans.headline?.confirmed, ans.lead, ans.rows.map((r) => [r.departure.getTime(), r.by.getTime(), r.verdict, r.confirmed])]
      : ans?.kind === "outside-window"
        ? formatDate(ans.date)
        : "",
    ans?.kind === "ok" ? ans.headline?.verdict : "",
  ]);
  if (signature !== lastSignature) {
    lastSignature = signature;
    renderAnswer(ans, trust, holiday, note, now);
    renderSailings(ans, trust, now);
    if (ans?.kind === "ok") {
      const rule = ans.rule;
      const text = $("cutoff-text");
      text.replaceChildren(
        ...present([
          cutoffSentence(rule),
          rule.sourceUrl ? " " : "",
          rule.sourceUrl &&
            h("a", { href: rule.sourceUrl, rel: "noopener noreferrer" }, rule.basis === "terminal" ? "The page at bcferries.com" : "Terminal pages at bcferries.com"),
          rule.sourceUrl ? "." : "",
        ]),
      );
      const loud = trust?.loud ?? false;
      setText(
        $("announce"),
        trust?.blocked || ans.rule.notOffered ? "" : `${loud ? `${trust?.title}. ` : ""}${holiday ? `${holiday.title}. ` : ""}${spoken(ans.headline, now, ans.lead)}`,
      );
    } else {
      setText($("cutoff-text"), "");
      setText($("announce"), "");
    }
  }
  renderCountdown(ans, now);
}

// ---------------------------------------------------------------- data refresh

async function check(): Promise<void> {
  if (state.checking) return;
  state.checking = true;
  state.lastAttempt = Date.now();
  render();
  try {
    state.loaded = await refresh(state.loaded);
    state.link = "live";
    state.failed = false;
    state.tooOld = false;
  } catch (error) {
    if (error instanceof AppTooOldError) {
      state.tooOld = true;
      worker.check();
    }
    state.link = "offline";
    state.failed = state.loaded === undefined;
  } finally {
    state.checking = false;
    render();
  }
}

function checkIfDue(minimumGap: number): void {
  if (document.visibilityState === "visible" && Date.now() - state.lastAttempt >= minimumGap) void check();
}

const worker = registerServiceWorker({
  onReady: (apply) => {
    state.applyUpdate = apply;
    render();
  },
});

// ---------------------------------------------------------------------- events

function wire(): void {
  const from = $<HTMLSelectElement>("from");
  const to = $<HTMLSelectElement>("to");
  from.addEventListener("change", () => {
    if (!state.loaded) return;
    const destinations = networkOf(state.loaded).find((n) => n.terminal.id === from.value)?.destinations ?? [];
    const keep = destinations.find((d) => d.id === state.settings.route?.to) ?? destinations[0];
    if (keep) chooseRoute({ from: from.value, to: keep.id });
  });
  to.addEventListener("change", () => chooseRoute({ from: from.value, to: to.value }));
  $("swap").addEventListener("click", () => {
    const route = currentRoute();
    if (route && validPair({ from: route.to, to: route.from })) chooseRoute({ from: route.to, to: route.from });
  });
  $("favourite").addEventListener("click", () => {
    const route = currentRoute();
    if (!route) return;
    const without = state.settings.favourites.filter((f) => !(f.from === route.from && f.to === route.to));
    update({ route, favourites: without.length === state.settings.favourites.length ? [...without, route].slice(0, MAX_FAVOURITES) : without });
  });
  $("route").addEventListener("submit", (event) => event.preventDefault());

  const number = (id: string, max: number, apply: (value: number | undefined) => void, optional = false): void => {
    const input = $<HTMLInputElement>(id);
    const read = (): void => {
      if (input.value.trim() === "") {
        if (optional) apply(undefined);
        return;
      }
      apply(clampMinutes(input.value, max, 0));
    };
    input.addEventListener("input", read);
    // On leaving the field, show what is actually in use: an emptied or out-of-range entry snaps back.
    input.addEventListener("blur", () => renderControls());
  };
  number("travel", MAX_TRAVEL, (v) => v !== undefined && update({ travelMinutes: v }));
  number("buffer", MAX_BUFFER, (v) => v !== undefined && update({ bufferMinutes: v }));
  number("cutoff", MAX_CUTOFF, (v) => update({ cutoffMinutes: v }), true);

  const step = (id: string, by: number, key: "travelMinutes" | "bufferMinutes", max: number): void => {
    $(id).addEventListener("click", () => update({ [key]: clampMinutes(state.settings[key] + by, max, 0) }));
  };
  step("travel-less", -5, "travelMinutes", MAX_TRAVEL);
  step("travel-more", 5, "travelMinutes", MAX_TRAVEL);
  step("buffer-less", -5, "bufferMinutes", MAX_BUFFER);
  step("buffer-more", 5, "bufferMinutes", MAX_BUFFER);

  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
    radio.addEventListener("change", () => radio.checked && update({ mode: radio.value as TravelMode }));
  }
  const booking = $<HTMLInputElement>("booking");
  booking.addEventListener("change", () => update({ hasBooking: booking.checked }));
  const theme = $<HTMLSelectElement>("theme");
  theme.addEventListener("change", () => update({ theme: theme.value === "light" || theme.value === "dark" ? theme.value : "auto" }));

  const form = $<HTMLFormElement>("preset-form");
  const name = $<HTMLInputElement>("preset-name");
  const open = $<HTMLButtonElement>("preset-open");
  const close = (): void => {
    form.hidden = true;
    open.hidden = false;
    name.value = "";
  };
  open.addEventListener("click", () => {
    form.hidden = false;
    open.hidden = true;
    name.focus();
  });
  $("preset-cancel").addEventListener("click", () => {
    close();
    open.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const label = name.value.trim().slice(0, 24);
    if (!label) return;
    const presets = [...state.settings.presets.filter((p) => p.name !== label), { name: label, minutes: state.settings.travelMinutes }];
    close();
    update({ presets: presets.slice(-MAX_PRESETS) });
    open.focus();
  });

  $("day-today").addEventListener("click", () => {
    state.date = undefined;
    state.selected = undefined;
    state.otherOpen = false;
    state.otherError = "";
    render();
  });
  $("day-tomorrow").addEventListener("click", () => {
    state.date = addDays(localDateOf(new Date()), 1);
    state.selected = undefined;
    state.otherOpen = false;
    state.otherError = "";
    render();
  });
  const date = $<HTMLInputElement>("date");
  date.addEventListener("change", () => {
    state.date = parseDate(date.value);
    state.selected = undefined;
    state.otherOpen = false;
    state.otherError = "";
    render();
  });

  addEventListener("online", () => void check());
  addEventListener("offline", () => {
    state.link = "offline";
    render();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    render();
    checkIfDue(RECHECK_ON_RETURN_MS);
    worker.check();
  });
}

async function start(): Promise<void> {
  setText($("app-version"), `Version ${__APP_VERSION__}.`);
  wire();
  render();
  // Show the copy on this device straight away, then ask the site. Until the site answers, the page says it is checking.
  state.loaded = await readStored();
  render();

  // Align the tick to the second so the countdown and the device clock turn over together.
  // It starts before the site is asked: on a bad connection that question can take twenty seconds.
  const tick = (): void => {
    render();
    setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  };
  tick();
  await check();
  setInterval(() => checkIfDue(state.link === "offline" ? RETRY_OFFLINE_MS : CHECK_EVERY_MS), 30_000);
}

void start();
