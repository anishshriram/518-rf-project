// Presentation only: tints the "Right now" block by sky, fills the humidity
// bar, and draws the temperature range bar and the sun path. It reads what the
// page already shows plus /api/current, and changes no data.

const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";
const SKIES = { moon: "night", horizon: "twilight", sun: "clear", cloudSun: "partly", cloud: "cloud" };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function sky() {
  document.body.dataset.sky = SKIES[$("sky-icon").dataset.name ?? "sun"] ?? "clear";
}

function humidity() {
  const match = /\d+(?:\.\d+)?/.exec($("rh").textContent);
  $("now").style.setProperty("--rh", match ? clamp(Number(match[0]), 0, 100) : 0);
}

// Temperature range bar --------------------------------------------------
const therm = document.createElement("div");
therm.className = "therm";
therm.hidden = true;
therm.innerHTML = '<div class="therm-track" aria-hidden="true"><span class="therm-range"></span><span class="therm-now"></span></div>'
  + '<div class="therm-labels" aria-hidden="true"><span class="lo"></span><span class="hi"></span></div>';
$("temp-trend").after(therm);

function drawTherm(c) {
  const lo = c?.today?.temp_min_c, hi = c?.today?.temp_max_c, cur = c?.temp_c;
  if ([lo, hi, cur].some((v) => typeof v !== "number")) { therm.hidden = true; return; }
  let min = Math.min(lo, cur), max = Math.max(hi, cur);
  if (max - min < 4) { const mid = (max + min) / 2; min = mid - 2; max = mid + 2; }
  const pad = (max - min) * 0.08, a = min - pad, b = max + pad;
  const at = (v) => `${((v - a) / (b - a)) * 100}%`;
  const range = therm.querySelector(".therm-range");
  range.style.left = at(Math.min(lo, cur));
  range.style.width = `${((Math.max(hi, cur) - Math.min(lo, cur)) / (b - a)) * 100}%`;
  therm.querySelector(".therm-now").style.left = at(cur);
  therm.querySelector(".lo").textContent = `Low ${$("low").textContent}`;
  therm.querySelector(".hi").textContent = `High ${$("high").textContent}`;
  therm.hidden = false;
}

// Sun path ---------------------------------------------------------------
const W = 240, H = 70, BASE = 62, RX = 108, RY = 52;
const arc = `M${W / 2 - RX} ${BASE} A${RX} ${RY} 0 0 1 ${W / 2 + RX} ${BASE}`;
const sunpath = document.createElementNS(SVG, "svg");
sunpath.setAttribute("viewBox", `0 0 ${W} ${H}`);
sunpath.setAttribute("class", "sunpath");
sunpath.setAttribute("role", "img");
sunpath.innerHTML = `<line x1="4" y1="${BASE}" x2="${W - 4}" y2="${BASE}"/>`
  + `<path class="ahead" d="${arc}"/><path class="done" d="${arc}" pathLength="1" stroke-dasharray="0 1"/>`
  + `<circle r="7" cx="${W / 2}" cy="${BASE}"/>`;
sunpath.hidden = true;
document.querySelector(".light-card .inline-facts").after(sunpath);

function drawSun(c) {
  const rise = c?.sun?.sunrise_ms, set = c?.sun?.sunset_ms;
  if (typeof rise !== "number" || typeof set !== "number" || set <= rise) { sunpath.hidden = true; return; }
  // Simulated and replayed data run on their own clock: follow the data.
  const t = c.mode === "hardware" || c.mode == null ? c.server_ms : (c.last_reading_ms ?? c.server_ms);
  const f = (t - rise) / (set - rise);
  const up = f >= 0 && f <= 1, p = clamp(f, 0, 1);
  const dot = sunpath.querySelector("circle");
  dot.setAttribute("cx", W / 2 - RX * Math.cos(Math.PI * p));
  dot.setAttribute("cy", BASE - RY * Math.sin(Math.PI * p));
  dot.setAttribute("class", up ? "" : "below");
  sunpath.querySelector(".done").setAttribute("stroke-dasharray", `${up ? p : f > 1 ? 1 : 0} 1`);
  sunpath.setAttribute("aria-label", up
    ? `The sun is ${Math.round(p * 100)}% of the way from sunrise to sunset`
    : "The sun is below the horizon");
  sunpath.hidden = false;
}

// Refresh ----------------------------------------------------------------
async function refresh() {
  if (document.hidden) return;
  try {
    const response = await fetch("api/current", { cache: "no-store" });
    if (!response.ok) return;
    const c = await response.json();
    drawTherm(c);
    drawSun(c);
  } catch { /* the dashboard itself shows connection problems */ }
}

new MutationObserver(sky).observe($("sky-icon"), { attributes: true, attributeFilter: ["data-name"] });
new MutationObserver(humidity).observe($("rh"), { childList: true, characterData: true, subtree: true });
for (const id of ["low", "high"]) new MutationObserver(refresh).observe($(id), { childList: true, characterData: true, subtree: true });
sky();
humidity();
refresh();
setInterval(refresh, 5000);
document.addEventListener("visibilitychange", refresh);
