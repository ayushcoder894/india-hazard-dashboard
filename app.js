/* India Hazard Dashboard – prototype
 * Data: data/districts.geojson + data/states.geojson (Survey of India 2025 boundaries), data/districts.json (hazard levels),
 *       data/alerts.json (SACHET snapshot) and more (see README)
 */
(function () {
  "use strict";
  const C = window.HAZ_CONFIG;
  const HAZARDS = ["earthquake", "flood", "cyclone", "drought", "heatwave", "landslide"];
  const LV = C.levels;
  const fmt = new Intl.NumberFormat("en-IN");
  const state = { hazard: "overall", selected: null, upload: null,
    lang: (new URLSearchParams(location.hash.slice(1)).get("lang")) || localStorage.getItem("hazLang") || "en" };
  let D = {}, FEATURES = [], BY_UID = {}, ALERTS = { items: [] }, IMDW = null, SLINKS = {}, map, distLayer, stateLines, uploadLayer, hiLayer;
  const WARN = { // IMD colour codes
    warning: { label: "Warning – take action", color: "#d32f2f", fg: "#fff" },
    alert: { label: "Alert – be prepared", color: "#fb8c00", fg: "#fff" },
    watch: { label: "Watch – be updated", color: "#fdd835", fg: "#222" },
    none: { label: "No warning", color: "#e8f5e9", fg: "#2e7d32" },
  };
  const WRANK = { warning: 3, alert: 2, watch: 1, none: 0 };
  const TYPE_ORDER = { state: 0, district: 1, alias: 1, sub: 2 };
  let SDX = null; const SD_CACHE = {}; let sdLayer = null, sdSelected = null;
  let FPM = null, FPGRID = null; // flood probability model: metadata + decoded grid

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const lvOf = (rec, hz) => {
    if (hz === "overall") return overallLevel(HAZARDS.map((h) => rec.lv[h]));
    const v = rec.lv[hz];
    return v === undefined ? null : v;
  };
  // Multi-hazard rule (see config.js "overall.basis"):
  // Severe = 2+ severe hazards, or 1 severe + 2+ high · High = 1 severe, or 2+ high
  // Medium = 1 high, or 2+ medium · Low = everything else
  function overallLevel(vals) {
    vals = vals.filter((v) => v !== null && v !== undefined);
    if (!vals.length) return null;
    const n = (lv) => vals.filter((v) => v === lv).length;
    const sev = n(4), high = n(3), med = n(2);
    if (sev >= 2 || (sev === 1 && high >= 2)) return 4;
    if (sev === 1 || high >= 2) return 3;
    if (high === 1 || med >= 2) return 2;
    return 1;
  }
  // ---------- language ----------
  const T = () => window.I18N[state.lang] || window.I18N.en;
  const hzName = (h) => T().hz[h] || C.hazards[h].name;
  // make a non-button element usable with the keyboard (Tab to reach it, Enter / Space to activate)
  function clickable(el, fn, label) {
    el.addEventListener("click", fn);
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    if (label) el.setAttribute("aria-label", label);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } });
  }
  // Survey of India sub-district type field ("Cd_Block", "Sub_Division"…) -> readable, translated label
  const sdType = (t) => { const k = String(t || "").toLowerCase().replace(/[_\s-]+/g, ""); return (T().sdTypes && T().sdTypes[k]) || String(t || "").replace(/_/g, " "); };
  // ---------- past events nearby (IMD best tracks, USGS) ----------
  function eventsHtml(r) {
    if (!r || !r.ev) return "";
    const t = T(), e = r.ev, months = t.months;
    const cy = (e.cy || []).map(([nm, yr, mo, kt]) => `<li><b>${esc(nm || t.ev_unnamed)}</b> · ${mo ? esc(months[mo - 1]) + " " : ""}${yr} · ${t.ev_kt(kt)}</li>`).join("");
    const eq = (e.eq || []).map(([m, yr, place]) => `<li><b>M${m}</b> · ${yr}${place ? " · " + esc(place) : ""}</li>`).join("");
    if (!cy && !eq) return "";
    return `<h3>${esc(t.h_events)}</h3>
      ${cy ? `<div class="ev-block"><div class="ev-h">${esc(t.ev_cy(e.ncy))}</div><ul class="ev-list">${cy}</ul></div>` : ""}
      ${eq ? `<div class="ev-block"><div class="ev-h">${esc(t.ev_eq(e.neq))}</div><ul class="ev-list">${eq}</ul></div>` : ""}`;
  }

  // ---------- social vulnerability (Census 2011) ----------
  const SVI_COLORS = { 1: "#f2f0f7", 2: "#cbc9e2", 3: "#9e9ac8", 4: "#756bb1", 5: "#54278f" };
  const sviClassOf = (r) => (r && r.svi ? r.svi.c : null);
  function sviPill(c) {
    if (!c) return "";
    return `<span class="pill" style="background:${SVI_COLORS[c]};color:${c >= 4 ? "#fff" : "#222"}">${esc(T().svi_cls[c])}</span>`;
  }
  function sviHtml(r) {
    if (!r || !r.svi) return "";
    const t = T(), ind = r.svi.ind;
    const top = Object.keys(ind).sort((a, b) => ind[b] - ind[a]).slice(0, 4);
    return `<h3>${esc(t.h_svi)}</h3>
      <div class="haz-row svi-row"><span class="nm">${esc(t.svi_name)}</span>${sviPill(r.svi.c)}
      <span class="detail">${esc(t.svi_detail(Math.round(r.svi.s * 100)))}</span></div>
      <div class="svi-grid">${Object.keys(ind).map((k) => `<div class="svi-ind${top.includes(k) ? " top" : ""}" title="${esc(t.svi_rank_tip)}"><span>${esc(t.svi_ind[k])}</span><span class="pbar svi-bar"><i style="width:${Math.max(2, ind[k])}%"></i></span><b>${ind[k]}</b></div>`).join("")}</div>
      <p class="sub" style="margin-top:4px">${esc(t.svi_rank_note)}</p>`;
  }

  // ---------- "chance" map mode ----------
  const CHANCE_HZ = ["flood", "cyclone", "earthquake", "drought", "heatwave"];
  const CHANCE_BINS = [[0.5, "#7a0177"], [0.25, "#c51b8a"], [0.1, "#f768a1"], [0.02, "#fbb4b9"], [0, "#feebe2"]];
  const chanceColor = (p) => (p === null || p === undefined ? "#c4c4c4" : CHANCE_BINS.find(([t]) => p >= t)[1]);
  function chanceOf(r, h) { // district record -> probability for the chance map
    if (!r) return null;
    switch (h) {
      case "flood": return r.fm ? r.fm.mean : null;
      case "cyclone": return r.cyp ? r.cyp.cs : null;
      case "earthquake": return r.eqp ? r.eqp.p5 : null;
      case "drought": return r.drp ? r.drp.p : null;
      case "heatwave": return r.hwp ? r.hwp.p : null;
    }
    return null;
  }
  function sdChanceOf(p, h) { // sub-district properties (own value, else its district's)
    const own = { flood: p.pm, cyclone: p.cy, earthquake: p.e5, drought: p.dp, heatwave: p.hp }[h];
    return own !== undefined && own !== null ? own : chanceOf(D[p.uid], h);
  }
  const chanceMode = () => state.mode === "chance" && CHANCE_HZ.includes(state.hazard);
  const lvMeta = (v) => { const k = v === null || v === undefined ? "null" : v; return { ...LV[k], label: T().lv[k] || LV[k].label }; };
  const pill = (v) => {
    const m = lvMeta(v);
    const dark = v === 2 || v === 0 || v === null || v === undefined;
    return `<span class="pill" style="background:${m.color};color:${dark ? "#222" : "#fff"}">${esc(m.label)}</span>`;
  };

  // ---------- boot ----------
  Promise.all([
    fetch("data/districts.geojson").then((r) => r.json()),
    fetch("data/districts.json").then((r) => r.json()),
    fetch("data/alerts.json").then((r) => r.json()).catch(() => ({ items: [] })),
    fetch("data/imd_warnings.json").then((r) => r.json()).catch(() => null),
    fetch("data/state_links.json").then((r) => r.json()).catch(() => ({ states: {} })),
    fetch("data/flood_prob_meta.json").then((r) => r.json()).catch(() => null),
    fetch("data/states.geojson").then((r) => r.json()).catch(() => null),
  ]).then(([dist, data, alerts, imdw, slinks, fpm, states]) => {
    D = data; ALERTS = alerts; IMDW = imdw; SLINKS = slinks.states || {}; FPM = fpm;
    FEATURES = dist.features;
    FEATURES.forEach((f) => {
      f.properties.rec = D[f.properties.uid];
      f.properties.bbox = turf.bbox(f);
      BY_UID[f.properties.uid] = f;
    });
    initMap(states);
    initTabs();
    initSearch();
    initUpload();
    if (window.innerWidth < 900) document.getElementById("layers-box").open = false; // keep the map visible on phones
    window.addEventListener("hashchange", () => applyHash(location.hash)); // a pasted / edited link
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
    const startHash = location.hash; // read before showIntro() resets the URL
    document.getElementById("lang-btn").addEventListener("click", () => setLang(state.lang === "hi" ? "en" : "hi"));
    document.querySelectorAll("#mode-toggle button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    applyLangStatic();
    renderLegend();
    showIntro();
    applyHash(startHash);
  }).catch((e) => {
    document.getElementById("panel-body").innerHTML = `<p>Could not load data. If you opened this file directly, start a local web server in the <code>site</code> folder (see README).</p><pre>${esc(e)}</pre>`;
  });

  // ---------- map ----------
  function initMap(states) {
    map = L.map("map", { zoomSnap: 0.25, preferCanvas: true, minZoom: 4, maxZoom: 17, attributionControl: true });
    window.__hazmap = map; // handy for debugging in the browser console
    map.createPane("hi"); // selection outlines above every other layer
    map.getPane("hi").style.zIndex = 460;
    map.getPane("hi").style.pointerEvents = "none";
    map.attributionControl.setPrefix("Leaflet");
    map.attributionControl.addAttribution("Boundaries: Survey of India (2025 districts and sub-districts) · Hazards: BIS/NDEM, CWC, IMD, NRSC");
    distLayer = L.geoJSON(FEATURES, {
      style: styleFor,
      onEachFeature: (f, l) => {
        l.on("mouseover", (e) => { e.target.setStyle({ weight: 2, color: "#111" }); });
        l.on("mouseout", (e) => { distLayer.resetStyle(e.target); });
        l.on("click", () => selectDistrict(f.properties.uid, false));
        l.bindTooltip(() => tooltipHtml(f), { sticky: true, className: "dt" });
      },
    }).addTo(map);
    // state borders and the national outline (Survey of India state boundaries)
    stateLines = states ? L.geoJSON(states, { style: { color: "#1f2937", weight: 1.2, opacity: 0.85, fill: false }, interactive: false }).addTo(map) : null;
    map.fitBounds(distLayer.getBounds(), { padding: [10, 10] });
    map.createPane("subdist");
    map.getPane("subdist").style.zIndex = 420;
    sdLayer = L.layerGroup().addTo(map);
    map.on("moveend zoomend", refreshSubdistricts);

    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" });
    // IMD warning tiles sit in their own pane above the district fills (tile panes are below overlays)
    map.createPane("warnings");
    map.getPane("warnings").style.zIndex = 450;
    map.getPane("warnings").style.pointerEvents = "none";
    map.createPane("fprob");
    map.getPane("fprob").style.zIndex = 415;
    map.getPane("fprob").style.pointerEvents = "none";
    const fprob = FPM ? L.imageOverlay("data/flood_prob_display.png", FPM.display_bounds, { pane: "fprob", opacity: 0.9, attribution: "Flood probability: model trained on NRSC flood atlas" }) : null;
    if (FPM) document.getElementById("fprob-legend").innerHTML = FPM.legend.map(([t, c]) => `<span><i style="background:${c}"></i>${Math.round(t * 100)}%+</span>`).join("");
    document.getElementById("t-fprob").addEventListener("change", (e) => {
      document.getElementById("fprob-legend").hidden = !e.target.checked;
      if (!fprob) return;
      if (e.target.checked) { fprob.addTo(map); distLayer.setStyle((f) => ({ ...styleFor(f), fillOpacity: 0.25 })); }
      else { map.removeLayer(fprob); distLayer.setStyle(styleFor); }
    });
    map.createPane("seis");
    map.getPane("seis").style.zIndex = 416;
    let seisLayer = null;
    document.getElementById("t-seis").addEventListener("change", async (e) => {
      document.getElementById("seis-legend").hidden = !e.target.checked;
      if (e.target.checked) {
        const fc = await loadSeismic();
        if (!seisLayer) seisLayer = L.geoJSON(fc, { pane: "seis", interactive: false,
          style: (f) => ({ color: "#1f2937", weight: 0.8, fillColor: LV[{ 2: 1, 3: 2, 4: 3, 5: 4 }[f.properties.z]].color, fillOpacity: 0.55 }) });
        seisLayer.addTo(map);
      } else if (seisLayer) map.removeLayer(seisLayer);
    });
    // Building-level pilot (SunnyLivesAI, Delhi) – loaded on demand
    map.createPane("pilot");
    map.getPane("pilot").style.zIndex = 430;
    document.getElementById("t-pilot").addEventListener("change", (e) => togglePilot(e.target.checked, true));
    // districts with an active NDMA SACHET alert (from the CAP messages' district codes)
    let alertLayer = null;
    document.getElementById("t-alerts").addEventListener("change", (e) => {
      document.getElementById("alerts-legend").hidden = !e.target.checked;
      if (alertLayer) { map.removeLayer(alertLayer); alertLayer = null; }
      if (!e.target.checked) return;
      const act = activeAlertUids();
      const feats = Object.keys(act).map((u) => BY_UID[u]).filter(Boolean);
      alertLayer = L.geoJSON(turf.featureCollection(feats), {
        pane: "warnings",
        style: (f) => ({ color: SEV_COLORS[act[f.properties.uid].severity] || "#b71c1c", weight: 2.5, fillColor: SEV_COLORS[act[f.properties.uid].severity] || "#b71c1c", fillOpacity: 0.35 }),
      }).addTo(map);
      document.getElementById("alerts-legend").textContent = T().alertsCount(feats.length);
    });
    const imd = L.tileLayer.wms(C.imdWms.url, { pane: "warnings", layers: C.imdWms.layers, format: "image/png", transparent: true, env: C.imdWms.env, opacity: 0.8, attribution: "Warnings: IMD" });
    document.getElementById("t-osm").addEventListener("change", (e) => {
      if (e.target.checked) { osm.addTo(map); osm.bringToBack(); distLayer.setStyle((f) => ({ ...styleFor(f), fillOpacity: 0.55 })); }
      else { map.removeLayer(osm); distLayer.setStyle(styleFor); }
    });
    document.getElementById("t-imd").addEventListener("change", (e) => {
      document.getElementById("imd-legend").hidden = !e.target.checked;
      if (e.target.checked) imd.addTo(map);
      else map.removeLayer(imd);
    });
  }

  function styleFor(f) {
    const rec = f.properties.rec;
    const fo = document.getElementById("t-osm") && document.getElementById("t-osm").checked ? 0.55 : 0.88;
    if (state.hazard === "vulnerability") return { fillColor: SVI_COLORS[sviClassOf(rec)] || "#c4c4c4", fillOpacity: fo, color: "#ffffff", weight: 0.5, opacity: 1 };
    if (chanceMode()) return { fillColor: chanceColor(chanceOf(rec, state.hazard)), fillOpacity: fo, color: "#ffffff", weight: 0.5, opacity: 1 };
    const v = rec ? lvOf(rec, state.hazard) : null;
    return { fillColor: lvMeta(v).color, fillOpacity: fo, color: "#ffffff", weight: 0.5, opacity: 1 };
  }

  function tooltipHtml(f) {
    const r = f.properties.rec;
    if (!r) return esc(f.properties.n);
    const hz = state.hazard;
    if (hz === "vulnerability") return `<b>${esc(r.name)}</b>, ${esc(r.state)}<br>${esc(T().h_svi)}: <b>${esc(r.svi ? T().svi_cls[r.svi.c] : "–")}</b>`;
    const c = CHANCE_HZ.includes(hz) ? chanceOf(r, hz) : null;
    return `<b>${esc(r.name)}</b>, ${esc(r.state)}<br>${esc(hzName(hz))}: <b>${esc(lvMeta(lvOf(r, hz)).label)}</b>` +
      (c !== null ? `<br>${esc(T().chanceTip(hz))}: <b>${pct(c)}</b>` : "");
  }

  function highlight(geo) {
    if (hiLayer) map.removeLayer(hiLayer);
    hiLayer = geo ? L.geoJSON(geo, { pane: "hi", style: { color: "#0f172a", weight: 3, fill: false }, interactive: false }).addTo(map) : null;
  }

  function applyLangStatic() {
    const t = T();
    document.documentElement.lang = state.lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => { const k = el.dataset.i18n; if (typeof t[k] === "string") el.textContent = t[k]; });
    document.querySelectorAll("[data-i18n-ph]").forEach((el) => { const k = el.dataset.i18nPh; if (t[k]) el.placeholder = t[k]; });
    const btn = document.getElementById("lang-btn");
    if (btn) btn.textContent = state.lang === "hi" ? "English" : "हिंदी";
    document.querySelectorAll("#hazard-tabs button").forEach((b, i) => {
      const h = ["overall", ...HAZARDS, "vulnerability"][i];
      b.innerHTML = `<span class="ic">${C.hazards[h].icon}</span>${esc(hzName(h))}`;
    });
  }
  function setLang(l) {
    state.lang = l;
    localStorage.setItem("hazLang", l);
    applyLangStatic();
    renderLegend();
    if (state.view) setView(state.view);
    if (state.redraw) state.redraw();
  }

  // ---------- tabs & legend ----------
  function initTabs() {
    const nav = document.getElementById("hazard-tabs");
    ["overall", ...HAZARDS, "vulnerability"].forEach((h) => {
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = `<span class="ic">${C.hazards[h].icon}</span>${esc(hzName(h))}`;
      b.setAttribute("aria-pressed", h === state.hazard);
      b.addEventListener("click", () => setHazard(h));
      nav.appendChild(b);
    });
  }
  function setMode(m) {
    state.mode = m;
    distLayer.setStyle(styleFor);
    restyleSubdistricts();
    renderLegend();
    if (state.view) setView(state.view);
  }
  function setHazard(h) {
    state.hazard = h;
    if (state.view) setView(state.view);
    document.querySelectorAll("#hazard-tabs button").forEach((b, i) => b.setAttribute("aria-pressed", ["overall", ...HAZARDS, "vulnerability"][i] === h));
    distLayer.setStyle(styleFor);
    restyleSubdistricts();
    renderLegend();
    if (!state.selected) showIntro();
  }
  function renderLegend() {
    const h = state.hazard;
    const mt = document.getElementById("mode-toggle");
    if (mt) {
      mt.hidden = !CHANCE_HZ.includes(h);
      mt.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === (state.mode || "level"))));
    }
    if (h === "vulnerability") {
      const cnt = {}; Object.values(D).forEach((r) => { const c = sviClassOf(r); cnt[c] = (cnt[c] || 0) + 1; });
      document.getElementById("legend").innerHTML = `<h4>${esc(T().h_svi)}</h4>` + [5, 4, 3, 2, 1].map((c) =>
        `<div class="row"><span class="sw" style="background:${SVI_COLORS[c]}"></span>${esc(T().svi_cls[c])} <span style="margin-left:auto;color:#5f6b7a">${cnt[c] || 0}</span></div>`).join("");
      return;
    }
    if (chanceMode()) {
      const vals = Object.values(D).map((r) => chanceOf(r, h));
      const lab = [["≥ 50%", 0.5], ["25–50%", 0.25], ["10–25%", 0.1], ["2–10%", 0.02], ["< 2%", 0]];
      const cnt = lab.map(([, t], i) => vals.filter((v) => v !== null && v >= t && (i === 0 || v < lab[i - 1][1])).length);
      document.getElementById("legend").innerHTML = `<h4>${esc(hzName(h))} – ${esc(T().chanceTitle(h))}</h4>` +
        lab.map(([l, t], i) => `<div class="row"><span class="sw" style="background:${chanceColor(t)}"></span>${l} <span style="margin-left:auto;color:#5f6b7a">${cnt[i]}</span></div>`).join("");
      return;
    }
    const counts = {};
    Object.values(D).forEach((r) => { const v = lvOf(r, h); counts[v] = (counts[v] || 0) + 1; });
    const order = [4, 3, 2, 1, 0, null].filter((v) => counts[v]);
    document.getElementById("legend").innerHTML = `<h4>${esc(hzName(h))} ${esc(T().legendSuffix)}</h4>` +
      order.map((v) => `<div class="row"><span class="sw" style="background:${lvMeta(v).color}"></span>${esc(lvMeta(v).label)} <span style="margin-left:auto;color:#5f6b7a">${counts[v]}</span></div>`).join("");
  }

  // ---------- search ----------
  function initSearch() {
    const input = document.getElementById("search"), list = document.getElementById("search-results");
    const states = {};
    Object.entries(D).forEach(([uid, r]) => { (states[r.state] = states[r.state] || []).push(uid); });
    const index = [
      ...Object.keys(states).map((s) => ({ type: "state", label: s, sub: "State / UT", key: s.toLowerCase(), id: s })),
      ...Object.entries(D).map(([uid, r]) => ({ type: "district", label: r.name, sub: r.state, key: (r.name + " " + r.state).toLowerCase(), id: uid })),
    ];
    fetch("data/subdistricts/index.json").then((r) => r.json()).then((sx) => {
      SDX = sx;
      sx.items.forEach(([id, n, d, st, file, bb]) => index.push({ type: "sub", label: n, sub: `${d}, ${st}`, key: (n + " " + d + " " + st).toLowerCase(), id, file, bb }));
    }).catch(() => {});
    fetch("data/district_aliases.json").then((r) => r.json()).then((al) => {
      al.forEach((a) => index.push({ type: "alias", label: a.n, sub: `${a.s} · ${T().alias_sub(a.parent)}`, key: (a.n + " " + a.s).toLowerCase(), id: a.uid, alias: a }));
    }).catch(() => {});
    let active = -1, hits = [];
    const render = () => {
      list.innerHTML = hits.map((h, i) => `<li role="option" aria-selected="${i === active}" data-i="${i}">${esc(h.label)} <small>${h.type === "sub" ? esc(T().subTag) : ""}${esc(h.sub)}</small></li>`).join("");
      list.hidden = !hits.length;
    };
    const choose = (h) => {
      list.hidden = true; input.value = h.label; input.blur();
      if (h.type === "state") selectState(h.id, states[h.id]);
      else if (h.type === "sub") openSubdistrict(h.file, h.id, h.bb);
      else if (h.type === "alias") openAlias(h.alias);
      else selectDistrict(h.id, true);
    };
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) { hits = []; render(); return; }
      hits = index.filter((x) => x.key.includes(q))
        .sort((a, b) => (a.key.startsWith(q) ? 0 : 1) - (b.key.startsWith(q) ? 0 : 1) || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.label.localeCompare(b.label))
        .slice(0, 12);
      active = hits.length ? 0 : -1; render();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { active = Math.min(active + 1, hits.length - 1); render(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { active = Math.max(active - 1, 0); render(); e.preventDefault(); }
      else if (e.key === "Enter" && hits[active]) { choose(hits[active]); }
      else if (e.key === "Escape") { list.hidden = true; }
    });
    list.addEventListener("mousedown", (e) => { const li = e.target.closest("li"); if (li) choose(hits[+li.dataset.i]); });
    input.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 150));
  }

  // ---------- panels ----------
  const body = () => document.getElementById("panel-body");

  function showIntro() {
    state.selected = null; highlight(null);
    state.redraw = showIntro;
    if (map) setView({});
    state.csv = { rows: Object.keys(D).map((u) => districtRow(u)), name: "india_districts_hazard_levels" };
    const h = state.hazard;
    const sev = {};
    HAZARDS.forEach((hz) => { sev[hz] = Object.values(D).filter((r) => r.lv[hz] >= 3).length; });
    const latest = ALERTS.items.slice(0, 5);
    body().innerHTML = `
      <div class="intro">
        <h2>${esc(T().intro_h)}</h2>
        <p class="sub">${esc(T().introSub(Object.keys(D).length, SDX ? fmt.format(SDX.items.length) : "6,668"))}</p>
        <p>${T().intro_p}</p>
        <h3>${esc(T().intro_sev)}</h3>
        <div class="haz-list">${HAZARDS.map((hz) => `
          <div class="haz-row" data-h="${hz}"><span class="nm">${C.hazards[hz].icon} ${esc(hzName(hz))}</span><span>${esc(T().n_districts(sev[hz]))}</span>
          <span class="detail">${esc((T().basis && T().basis[hz]) || C.hazards[hz].basis)}</span></div>`).join("")}</div>
        <h3>${esc(T().h_prio)}</h3>
        <div id="prio-box">${priorityHtml(state.prio || "exposed")}</div>
        <p style="margin-top:12px"><button type="button" class="btn btn-ghost" id="dl-all">${esc(T().dl_all(Object.keys(D).length))}</button></p>
        <h3>${esc(T().h_latest)}</h3>
        ${alertsHtml(latest)}
        <p class="note">${T().snap(esc(ALERTS.snapshot_utc || "–"))}</p>
        <p class="note">${T().proto}</p>
      </div>`;
    body().querySelectorAll(".haz-row[data-h]").forEach((el) => clickable(el, () => setHazard(el.dataset.h), `${hzName(el.dataset.h)} map`));
    const dl = document.getElementById("dl-all");
    if (dl) dl.addEventListener("click", () => downloadCsv(state.csv.rows, state.csv.name));
    wirePriority();
  }

  function hazardDetail(hz, r) {
    const d = T().det, roman = ["", "", "II", "III", "IV", "V"];
    switch (hz) {
      case "earthquake": {
        if (!r.eq.zone) return d.eqNone;
        const parts = [2, 3, 4, 5].filter((z) => r.eq.pct[z] > 0).map((z) => `${roman[z]} ${r.eq.pct[z]}%`);
        return d.eq(roman[r.eq.zone], parts.join(", "));
      }
      case "flood": {
        const src = /Annexure/.test(r.flood.src || "") ? d.floodSrc.annex : /sub-district/.test(r.flood.src || "") ? d.floodSrc.sub : d.floodSrc.below;
        return r.flood.pct !== null ? d.flood(r.flood.pct, src) : d.floodSrc.below;
      }
      case "cyclone":
        return r.cyclone.p ? d.cyc(r.cyclone.p, d.cycWords[r.cyclone.p]) : d.cycNone;
      case "drought":
        return (r.drought.official ? d.drOn(r.drought.official) : d.drOff) + (r.drought.index !== null ? " · " + d.drIdx(r.drought.index) : "");
      case "heatwave":
        return (r.heat.list ? d.hwOn(r.heat.list <= 100 ? r.heat.list : null) : d.hwOff) + " · " + (r.heat.days !== null ? d.hwDays(fmt.format(r.heat.days)) : d.hwNoAtlas)
          + (r.hwp ? " · " + d.hwImd(r.hwp.days) : "");
      case "landslide":
        return r.landslide.rank ? d.ls(r.landslide.rank) : d.lsNone;
    }
    return "";
  }


  function districtAlerts(r) {
    const re = (s) => new RegExp("\\b" + s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+") + "\\b", "i");
    const dn = re(r.name), sn = re(r.state);
    const uid = Object.keys(D).find((u) => D[u] === r);
    const linked = (a) => Array.isArray(a.uids) && a.uids.length;
    const byDist = ALERTS.items.filter((a) => (linked(a) ? a.uids.includes(uid) : dn.test(a.title)))
      .sort((a, b) => Number(isActive(b)) - Number(isActive(a)));
    const byState = ALERTS.items.filter((a) => !byDist.includes(a) && !linked(a) && sn.test(a.title));
    return { byDist, byState };
  }

  const isActive = (a) => !!(a.expires && new Date(a.expires) > new Date());
  const SEV_COLORS = { Extreme: "#b71c1c", Severe: "#e65100", Moderate: "#f9a825", Minor: "#7cb342" };
  function activeAlertUids() { // uid -> most severe active alert
    const rank = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };
    const out = {};
    ALERTS.items.filter(isActive).forEach((a) => (a.uids || []).forEach((u) => {
      if (!out[u] || (rank[a.severity] || 0) > (rank[out[u].severity] || 0)) out[u] = a;
    }));
    return out;
  }
  function alertsHtml(items) {
    if (!items.length) return `<p class="sub">${esc(T().noAlerts)}</p>`;
    return items.map((a) => {
      const act = isActive(a), sev = a.severity ? `<span class="pill" style="background:${SEV_COLORS[a.severity] || "#999"};color:#fff">${esc(T().sev[a.severity] || a.severity)}</span> ` : "";
      const until = a.expires ? `${esc(act ? T().validUntil : T().expired)} ${esc(new Date(a.expires).toLocaleString(state.lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}` : esc(a.date);
      return `<div class="alert${act ? " active" : " old"}">${sev}${a.event ? `<b>${esc(a.event)}</b> – ` : ""}${esc(a.title)}<div class="meta">${esc(a.agency)} · ${until} · <a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(T().capMsg)}</a></div></div>`;
    }).join("");
  }

  function stateLinksHtml(states, levels) {
    const showHeat = levels && levels.heatwave >= 2;
    const blocks = states.map((st) => {
      const links = (SLINKS[st] || []).filter((l) => l.type !== "heat" || showHeat || states.length === 1);
      if (!links.length) return "";
      return `<div style="margin-bottom:8px"><b>${esc(st)}</b><ul class="links">${links.map((l) =>
        `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a>${l.verified === false ? ` <small style="color:#8a4b00">${esc(T().slow)}</small>` : ""}</li>`).join("")}</ul></div>`;
    }).join("");
    return blocks || `<p class="sub">${esc(T().noLinks)}</p>`;
  }

  function imdDays(uids) {
    // worst IMD warning per day across the given districts
    if (!IMDW) return null;
    const days = [0, 1, 2, 3, 4].map(() => ({ level: "none", hazards: new Set() }));
    let any = false;
    uids.forEach((u) => {
      const w = IMDW.by_uid[u];
      if (!w) return;
      any = true;
      w.days.forEach((d, i) => {
        if (WRANK[d.level] > WRANK[days[i].level]) days[i].level = d.level;
        d.hazards.forEach((h) => days[i].hazards.add(h));
      });
    });
    return any ? days : null;
  }

  function imdHtml(uids) {
    const days = imdDays(uids);
    if (!days) return `<p class="sub">${esc(T().imdNA)}</p>`;
    const base = IMDW.issued ? new Date(IMDW.issued + "T00:00:00") : null;
    const dl = (i) => base ? new Date(base.getTime() + i * 864e5).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : `Day ${i + 1}`;
    return `<div class="imd-days">${days.map((d, i) => {
      const m = WARN[d.level];
      return `<div class="imd-day" style="background:${m.color};color:${m.fg}" title="${esc(T().warnLabel[d.level])}">
        <div class="dd">${esc(dl(i))}</div><div class="dl">${esc(d.level === "none" ? T().imdNone : T().imdLvShort[d.level])}</div>
        <div class="dh">${esc([...d.hazards].map((x) => (T().imdHazards && T().imdHazards[x]) || x).join(", ") || "–")}</div></div>`;
    }).join("")}</div>
    <p class="sub" style="margin-top:6px">${esc(T().imdIssued(IMDW.issued || "–"))} <a href="https://mausam.imd.gov.in/responsive/districtWiseWarningGIS.php" target="_blank" rel="noopener">${esc(T().imdLatest)}</a></p>`;
  }

  const pct = (v) => (v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`);
  function fpStat(mean, hi, label, people) {
    if (mean === null || mean === undefined) return "";
    return `<div class="stat stat-wide"><div class="k">${esc(label || T().fp_label)}</div>
      <div class="v">${pct(mean)} <small class="muted">${esc(T().fp_avg)} · ${pct(hi)} ${esc(T().fp_area)}</small></div>
      ${people !== undefined && people !== null ? `<div class="k2">${esc(T().fp_people(fmt.format(Math.round(people))))}</div>` : ""}</div>`;
  }
  function loadFpGrid() {
    if (FPGRID) return FPGRID;
    FPGRID = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
        const rgba = ctx.getImageData(0, 0, img.width, img.height).data;
        const g = new Uint8Array(img.width * img.height);
        for (let i = 0; i < g.length; i++) g[i] = rgba[i * 4];
        resolve({ g, w: img.width, h: img.height });
      };
      img.onerror = reject;
      img.src = "data/flood_prob_grid.png";
    });
    return FPGRID;
  }
  let SEIS = null;
  function loadSeismic() { return (SEIS = SEIS || fetch("data/seismic_zones.json").then((r) => r.json())); }
  // share of the uploaded area in each seismic zone (polygon intersection)
  async function seismicForPolygons(polys) {
    const fc = await loadSeismic();
    const share = { 2: 0, 3: 0, 4: 0, 5: 0 };
    let tot = 0;
    polys.forEach((p) => {
      const a = turf.area(p); tot += a;
      fc.features.forEach((z) => {
        try { const i = turf.intersect(turf.featureCollection([p, z])); if (i) share[z.properties.z] += turf.area(i); } catch (e) { /* skip bad geometry */ }
      });
    });
    if (!tot) return null;
    Object.keys(share).forEach((k) => (share[k] = (share[k] / tot) * 100));
    const zs = [5, 4, 3, 2].filter((z) => share[z] >= 10);
    const zone = zs.length ? zs[0] : [5, 4, 3, 2].find((z) => share[z] > 0);
    return zone ? { zone, share } : null;
  }
  let POPGRID = null;
  function loadPopGrid() {
    if (POPGRID) return POPGRID;
    POPGRID = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, img.width, img.height).data;
        const g = new Uint32Array(img.width * img.height);
        for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 65536 + d[i * 4 + 1] * 256 + d[i * 4 + 2];
        resolve(g);
      };
      img.onerror = reject;
      img.src = "data/" + ((FPM && FPM.population && FPM.population.file) || "pop2025_grid.png");
    });
    return POPGRID;
  }
  // mean flood probability + share of cells >= 50% inside polygons (cell centres on the 0.01 deg grid),
  // plus 2025 population inside and population in cells >= 50%
  async function fpForPolygons(polys) {
    if (!FPM || !polys.length) return null;
    const [{ g, w, h }, pg] = await Promise.all([loadFpGrid(), loadPopGrid().catch(() => null)]);
    let ptot = 0, phi = 0;
    const { west, north, res, scale, nodata } = FPM.grid;
    let n = 0, sum = 0, hi = 0;
    polys.forEach((p) => {
      const [x0, y0, x1, y1] = turf.bbox(p);
      const c0 = Math.max(0, Math.floor((x0 - west) / res)), c1 = Math.min(w - 1, Math.floor((x1 - west) / res));
      const r0 = Math.max(0, Math.floor((north - y1) / res)), r1 = Math.min(h - 1, Math.floor((north - y0) / res));
      const cells = (c1 - c0 + 1) * (r1 - r0 + 1);
      const step = Math.max(1, Math.ceil(Math.sqrt(cells / 250000)));
      for (let r = r0; r <= r1; r += step) for (let c = c0; c <= c1; c += step) {
        const v = g[r * w + c];
        if (v === nodata) continue;
        const pt = [west + (c + 0.5) * res, north - (r + 0.5) * res];
        if (!turf.booleanPointInPolygon(pt, p)) continue;
        n++; sum += v / scale; if (v / scale >= 0.5) hi++;
        if (pg) { const pp = pg[r * w + c] * step * step; ptot += pp; if (v / scale >= 0.5) phi += pp; }
      }
    });
    return n ? { mean: sum / n, hi: hi / n, cells: n, pop: pg ? { total: ptot, floodHi: phi } : null } : null;
  }

  // ---------- "How likely?" – probabilities from the model and from historical records ----------
  function probHtml(x) {
    // x: {fm:{mean,hi}, cs, scs, ncy, e5, n5, maxM, maxY}
    const t = T(), rows = [];
    const bar = (p) => `<span class="pbar"><i style="width:${Math.max(2, Math.min(100, p * 100))}%"></i></span>`;
    if (x.fm) rows.push([hzName("flood"), x.fm.mean, t.p_flood(pct(x.fm.mean), pct(x.fm.hi))]);
    // zero events in the record means "below about 1 in the number of years observed", not "impossible"
    const hp = (v) => (v === 0 ? "<2%" : pct(v));
    if (x.cs !== undefined && x.cs !== null) rows.push([hzName("cyclone"), x.cs, x.cs === 0 ? t.p_cyclone0 : t.p_cyclone(hp(x.cs), x.scs ? hp(x.scs) : null, x.ncy), hp(x.cs)]);
    if (x.e5 !== undefined && x.e5 !== null) rows.push([hzName("earthquake"), x.e5, x.e5 === 0 ? t.p_quake0(x.maxM, x.maxY) : t.p_quake(hp(x.e5), x.n5, x.maxM, x.maxY), hp(x.e5)]);
    if (x.dr !== undefined && x.dr !== null) rows.push([hzName("drought"), x.dr, x.dr === 0 ? t.p_drought0 : t.p_drought(pct(x.dr), x.drs !== null && x.drs !== undefined ? pct(x.drs) : null), x.dr === 0 ? "<4%" : pct(x.dr)]);
    if (x.hw !== undefined && x.hw !== null) rows.push([hzName("heatwave"), x.hw, x.hw === 0 ? t.p_heat0 : t.p_heat(pct(x.hw), x.hwd), x.hw === 0 ? "<4%" : pct(x.hw)]);
    if (!rows.length) return "";
    return `<h3>${esc(t.h_prob)}</h3><div class="prob-list">${rows.map(([n, p, d, shown]) =>
      `<div class="prob-row"><span class="pn">${esc(n)}</span><span class="pv">${shown || pct(p)}</span>${bar(p)}<span class="pd">${d}</span></div>`).join("")}</div>
      <p class="sub" style="margin-top:4px">${esc(t.p_note)}</p>`;
  }
  const probForDistrict = (r) => ({ fm: r.fm, cs: r.cyp ? r.cyp.cs : null, scs: r.cyp ? r.cyp.scs : null, ncy: r.cyp ? r.cyp.n : null,
    e5: r.eqp ? r.eqp.p5 : null, n5: r.eqp ? r.eqp.n5 : null, maxM: r.eqp ? r.eqp.maxM : null, maxY: r.eqp ? r.eqp.maxY : null,
    dr: r.drp ? r.drp.p : null, drs: r.drp ? r.drp.ps : null, hw: r.hwp ? r.hwp.p : null, hwd: r.hwp ? r.hwp.days : null });

  // ---------- priority list (intro panel) ----------
  const RANKS = {
    exposed: { v: (r) => r.pfx || 0, f: (v) => fmt.format(Math.round(v)) },
    overall: { v: (r) => (lvOf(r, "overall") || 0) * 1e9 + HAZARDS.filter((h) => r.lv[h] >= 3).length * 1e8 + (r.p25 || 0) / 100, f: (v, r) => lvMeta(lvOf(r, "overall")).label },
    count: { v: (r) => HAZARDS.filter((h) => r.lv[h] >= 3).length * 1e9 + (r.p25 || 0), f: (v, r) => String(HAZARDS.filter((h) => r.lv[h] >= 3).length) },
    cyclone: { v: (r) => (r.cyp ? r.cyp.cs : 0), f: (v) => pct(v) },
    quake: { v: (r) => (r.eqp ? r.eqp.p5 : 0), f: (v) => pct(v) },
    drought: { v: (r) => (r.drp ? r.drp.p : 0), f: (v) => pct(v) },
    hxv: { v: (r) => (lvOf(r, "overall") || 0) * (r.svi ? r.svi.s : 0) * 1e6 + (r.pfx || 0) / 1e3, f: (v, r) => `${lvMeta(lvOf(r, "overall")).label} × ${r.svi ? T().svi_cls[r.svi.c] : "–"}` },
    heat: { v: (r) => (r.hwp ? r.hwp.p * 100 + r.hwp.days / 100 : 0), f: (v, r) => pct(r.hwp ? r.hwp.p : 0) },
  };
  function priorityHtml(key) {
    const t = T(), R = RANKS[key];
    const rows = Object.entries(D).map(([uid, r]) => ({ uid, r, v: R.v(r) })).sort((a, b) => b.v - a.v).slice(0, 15);
    return `<div class="prio-wrap"><label class="sub" for="prio-sel">${esc(t.prio_by)}</label>
      <select id="prio-sel">${Object.keys(RANKS).map((k) => `<option value="${k}"${k === key ? " selected" : ""}>${esc(t.prio_opts[k])}</option>`).join("")}</select></div>
      <table class="dist-table"><thead><tr><th>#</th><th>${esc(t.col_district)}</th><th>${esc(t.overall)}</th><th class="num">${esc(t.prio_col[key])}</th></tr></thead><tbody>
      ${rows.map((x, i) => `<tr data-uid="${x.uid}"><td>${i + 1}</td><td>${esc(x.r.name)}<br><small style="color:#5f6b7a">${esc(x.r.state)}</small></td>
        <td>${pill(lvOf(x.r, "overall"))}</td><td class="num">${esc(R.f(x.v, x.r))}</td></tr>`).join("")}</tbody></table>`;
  }
  function wirePriority() {
    const sel = document.getElementById("prio-sel");
    if (!sel) return;
    sel.addEventListener("change", () => { state.prio = sel.value; document.getElementById("prio-box").innerHTML = priorityHtml(state.prio); wirePriority(); });
    document.querySelectorAll("#prio-box tr[data-uid]").forEach((tr) => clickable(tr, () => selectDistrict(tr.dataset.uid, true)));
  }

  // ---------- plain-language summary (rule-based, from the data shown) ----------
  function summaryHtml(name, where, levels, floodPeople, uids, svi) {
    const t = T();
    const top = HAZARDS.filter((h) => levels[h] >= 3).sort((a, b) => levels[b] - levels[a])
      .map((h) => ({ h, hz: hzName(h), lv: lvMeta(levels[h]).label }));
    const days = uids ? imdDays(uids) : null;
    let imdToday = null;
    if (days && days[0].level !== "none") {
      const what = [...days[0].hazards].map((x) => (t.imdHazards && t.imdHazards[x]) || x).join(", ");
      imdToday = { level: t.imdLv[days[0].level], what };
    }
    const priority = top.slice(0, 2).map((x) => t.prio[x.h]).join(state.lang === "hi" ? "; " : "; ");
    const html = t.sum({ name, where, overall: lvMeta(overallLevel(HAZARDS.map((h) => levels[h]))).label, top,
      floodPeople, imdToday, priority, fmt: (n) => fmt.format(Math.round(n)) }) + (svi && svi.c >= 4 ? " " + t.svi_sum(t.svi_cls[svi.c].toLowerCase()) : "");
    return `<div class="summary"><div class="summary-h">${esc(t.h_summary)}</div><p>${html}</p></div>`;
  }

  // ---------- shareable links, CSV, print ----------
  function setView(v) {
    state.view = v || {};
    const q = new URLSearchParams();
    if (state.hazard !== "overall") q.set("h", state.hazard);
    if (state.lang !== "en") q.set("lang", state.lang);
    if (state.mode === "chance") q.set("m", "chance");
    Object.entries(state.view).forEach(([k, val]) => q.set(k, val));
    const h = q.toString();
    history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
  }
  function applyHash(hash) {
    const q = new URLSearchParams((hash || "").replace(/^#/, ""));
    const h = q.get("h");
    if (q.get("m") === "chance") state.mode = "chance";
    if (h && C.hazards[h]) setHazard(h);
    if (q.get("d") && D[q.get("d")]) selectDistrict(q.get("d"), true);
    else if (q.get("st")) {
      const uids = Object.keys(D).filter((u) => D[u].state === q.get("st"));
      if (uids.length) selectState(q.get("st"), uids);
    } else if (q.get("sd")) {
      const [file, id] = q.get("sd").split(".");
      openSubdistrict(+file, id);
    }
  }
  function toolbar(shareable) {
    return `<div class="toolbar">
      ${shareable ? `<button type="button" data-act="link" title="Copy a link that opens this view">${esc(T().b_link)}</button>` : ""}
      <button type="button" data-act="print" title="Print or save this panel as PDF">${esc(T().b_print)}</button>
      <button type="button" data-act="csv" title="Download the data shown here as a spreadsheet (CSV)">${esc(T().b_csv)}</button></div>`;
  }
  function districtRow(uid, share) {
    const r = D[uid];
    const row = { district: r.name, state: r.state, overall: lvMeta(lvOf(r, "overall")).label };
    HAZARDS.forEach((h) => (row[h] = lvMeta(r.lv[h]).label));
    Object.assign(row, {
      seismic_zone: r.eq.zone || "", flood_affected_pct_cwc: r.flood.pct ?? "", cyclone_proneness: r.cyclone.p ? "P" + r.cyclone.p : "",
      drought_official_list: r.drought.official ? "yes" : "no", heat_vulnerable_list: r.heat.list ? "yes" : "no",
      landslide_rank: r.landslide.rank || "", flood_probability_model_mean: r.fm ? r.fm.mean : "",
      flood_probability_model_share_above_50: r.fm ? r.fm.hi : "", population_2025: r.p25 ?? "",
      people_in_high_flood_probability_2025: r.pfx ?? "", population_2011: r.pop2011 ?? "", area_km2: r.area_km2 ?? "",
      social_vulnerability_index: r.svi ? r.svi.s : "", social_vulnerability_class: r.svi ? T().svi_cls[r.svi.c] : "",
    });
    if (share !== undefined && share < 0.999) row.share_inside_boundary = Math.round(share * 1000) / 1000;
    return row;
  }
  function downloadCsv(rows, name) {
    if (!rows || !rows.length) return;
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const cell = (v) => { v = String(v ?? ""); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const csv = "\ufeff" + [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = (name || "hazard-data").replace(/[^\w\-]+/g, "_") + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function todayBanner(uids) {
    const days = imdDays(uids);
    if (!days || days[0].level === "none") return "";
    const m = WARN[days[0].level];
    return `<div class="banner" style="border-color:${m.color}"><b>${esc(T().imdToday)}: ${esc(T().warnLabel[days[0].level])}</b> – ${esc([...days[0].hazards].map((x) => (T().imdHazards && T().imdHazards[x]) || x).join(", "))}</div>`;
  }

  function advisoriesFor(levels) {
    // levels: {hazard: level}; show advisories for hazards at High/Severe first, then Medium
    const hz = HAZARDS.filter((h) => levels[h] >= 3).concat(HAZARDS.filter((h) => levels[h] === 2));
    if (!hz.length) return `<p class="sub">${esc(T().noMed)}</p><ul class="links">${C.general.map(([t, u]) => `<li><a href="${u}" target="_blank" rel="noopener">${esc((T().adv && T().adv[u]) || t)}</a></li>`).join("")}</ul>`;
    return hz.map((h) => `
      <div style="margin-bottom:12px"><b>${C.hazards[h].icon} ${esc(hzName(h))}</b> ${pill(levels[h])}
        <ul class="links">${C.hazards[h].advisories.map(([t, u]) => `<li><a href="${u}" target="_blank" rel="noopener">${esc((T().adv && T().adv[u]) || t)}</a></li>`).join("")}</ul>
        ${levels[h] >= 3 ? `<ul class="actions-list">${((T().actions && T().actions[h]) || C.hazards[h].actions).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
      </div>`).join("") +
      `<p class="sub" style="margin-top:6px">${esc(T().always)} ${C.general.map(([t, u, short]) => `<a href="${u}" target="_blank" rel="noopener">${esc(state.lang === "en" ? (short || t) : ((T().adv && T().adv[u]) || short || t))}</a>`).join(" · ")}</p>`;
  }

  function hazardRows(levels, detailFn) {
    return HAZARDS.slice().sort((a, b) => (levels[b] ?? -1) - (levels[a] ?? -1)).map((h) => `
      <div class="haz-row" data-h="${h}"><span class="nm">${C.hazards[h].icon} ${esc(hzName(h))}</span>${pill(levels[h])}
      <span class="detail">${esc(detailFn(h))}</span></div>`).join("");
  }

  function selectDistrict(uid, zoom) {
    const f = BY_UID[uid], r = D[uid];
    if (!f || !r) return;
    state.selected = uid;
    state.redraw = () => selectDistrict(uid, false);
    setView({ d: uid });
    state.csv = { rows: [districtRow(uid)], name: `${r.name}_${r.state}` };
    highlight(f);
    if (zoom) map.fitBounds(L.geoJSON(f).getBounds(), { padding: [40, 40], maxZoom: 9 });
    const levels = {}; HAZARDS.forEach((h) => (levels[h] = r.lv[h]));
    const overall = lvOf(r, "overall");
    const popNow = r.p25 || r.pop2011;
    const density = popNow && r.area_km2 ? Math.round(popNow / r.area_km2) : null;
    const al = districtAlerts(r);
    body().innerHTML = `
      <button class="close" title="Close" aria-label="Close">×</button>
      <h2>${esc(r.name)}</h2>
      <div class="sub">${esc(r.state)} · ${esc(T().overall)} ${pill(overall)}</div>
      ${toolbar(true)}
      ${summaryHtml(r.name, r.state, levels, r.pfx, [uid], r.svi)}
      ${pilotNote(f)}
      ${todayBanner([uid])}
      <div class="stats">
        <div class="stat"><div class="k">${esc(T().area)}</div><div class="v">${fmt.format(r.area_km2)} km²</div></div>
        <div class="stat"><div class="k">${esc(T().pop25)}</div><div class="v">${popNow ? fmt.format(popNow) : "–"}</div>${r.pop2011 ? `<div class="k2">${esc(T().census)}: ${fmt.format(r.pop2011)}</div>` : ""}</div>
        <div class="stat"><div class="k">${esc(T().density)}</div><div class="v">${density ? fmt.format(density) + " /km²" : "–"}</div></div>
        <div class="stat"><div class="k">${esc(T().hazHigh)}</div><div class="v">${esc(T().countOf(HAZARDS.filter((h) => levels[h] >= 3).length))}</div></div>
        ${r.fm ? fpStat(r.fm.mean, r.fm.hi, undefined, r.pfx) : ""}
      </div>
      <h3>${esc(T().h_levels)}</h3>
      <div class="haz-list">${hazardRows(levels, (h) => hazardDetail(h, r))}</div>
      ${probHtml(probForDistrict(r))}
      ${eventsHtml(r)}
      ${sviHtml(r)}
      <h3>${esc(T().h_imd)}</h3>
      ${imdHtml([uid])}
      <h3>${esc(T().h_alerts)}</h3>
      ${al.byDist.length ? alertsHtml(al.byDist.slice(0, 5)) : `<p class="sub">${esc(T().noneDist(al.byState.length, r.state))}</p>${al.byState.length ? alertsHtml(al.byState.slice(0, 3)) : ""}`}
      <h3>${esc(T().h_adv)}</h3>
      ${advisoriesFor(levels)}
      <h3>${esc(r.state)} – ${esc(T().h_state)}</h3>
      ${stateLinksHtml([r.state], levels)}
      <p class="note">${esc(T().notePop)}</p>`;
    wirePanel();
  }

  function selectState(name, uids) {
    state.selected = name;
    setView({ st: name });
    const feats = uids.map((u) => BY_UID[u]);
    const fc = turf.featureCollection(feats);
    highlight(null);
    hiLayer = L.geoJSON(fc, { pane: "hi", style: { color: "#0f172a", weight: 1.8, fill: false }, interactive: false }).addTo(map);
    map.fitBounds(hiLayer.getBounds(), { padding: [30, 30] });
    areaPanel({
      title: name, subtitle: T().stateSub(uids.length),
      parts: uids.map((u) => ({ uid: u, share: 1 })),
    });
  }

  // Aggregate panel for a state or an uploaded area. parts: [{uid, share}] where share = fraction of district inside area
  function areaPanel(args) {
    state.redraw = () => areaPanel(args);
    let { title, subtitle, parts, areaKm2, note, fp, popExact, seis } = args;
    if (!fp) { // area-weighted from districts (state view)
      let a = 0, m = 0, hsum = 0;
      parts.forEach((p) => { const r = D[p.uid]; if (r.fm) { const w = r.area_km2 * p.share; a += w; m += r.fm.mean * w; hsum += r.fm.hi * w; } });
      if (a) fp = { mean: m / a, hi: hsum / a };
    }
    const levels = {}, counts = {};
    HAZARDS.forEach((h) => {
      levels[h] = null; counts[h] = { 3: 0, 4: 0 };
      parts.forEach((p) => {
        const v = D[p.uid].lv[h];
        if (v !== null && (levels[h] === null || v > levels[h])) levels[h] = v;
        if (v >= 3) counts[h][v]++;
      });
    });
    let pop = 0, popExposed = 0, area = 0;
    parts.forEach((p) => {
      const r = D[p.uid];
      const pp = (r.p25 || r.pop2011 || 0) * p.share;
      pop += pp; area += (r.area_km2 || 0) * p.share;
      if (HAZARDS.some((h) => r.lv[h] >= 3)) popExposed += pp;
    });
    if (areaKm2) area = areaKm2;
    let pfx = parts.reduce((t, p) => t + (D[p.uid].pfx || 0) * p.share, 0);
    if (popExact) { popExposed = popExact.total ? popExposed * (popExact.total / (pop || 1)) : popExposed; pop = popExact.total; pfx = popExact.floodHi; }
    state.csv = { rows: parts.map((p) => districtRow(p.uid, p.share)), name: title };
    const ownDetail = {};
    if (seis) {
      levels.earthquake = { 2: 1, 3: 2, 4: 3, 5: 4 }[seis.zone];
      const roman = { 2: "II", 3: "III", 4: "IV", 5: "V" };
      ownDetail.earthquake = T().det.inside([5, 4, 3, 2].filter((z) => seis.share[z] > 0.5).map((z) => `${roman[z]} ${Math.round(seis.share[z])}%`).join(", "));
    }
    const overall = overallLevel(HAZARDS.map((h) => levels[h]));
    const rows = parts.map((p) => ({ ...p, r: D[p.uid], ov: lvOf(D[p.uid], "overall") }))
      .sort((a, b) => b.ov - a.ov || (b.r.pop2011 || 0) * b.share - (a.r.pop2011 || 0) * a.share);
    body().innerHTML = `
      <button class="close" title="Close" aria-label="Close">×</button>
      <h2>${esc(title)}</h2>
      <div class="sub">${esc(subtitle)} · ${esc(T().overall)} ${pill(overall)}</div>
      ${toolbar(state.selected !== "upload")}
      ${summaryHtml(title, "", levels, fp ? pfx : null, parts.map((p) => p.uid))}
      <div class="stats">
        <div class="stat"><div class="k">${esc(T().area)}</div><div class="v">${fmt.format(Math.round(area))} km²</div></div>
        <div class="stat"><div class="k">${esc(T().pop25)}${popExact ? esc(T().insideB) : ""}</div><div class="v">${fmt.format(Math.round(pop))}</div></div>
        <div class="stat"><div class="k">${esc(T().peopleHigh)}</div><div class="v">${pop ? Math.round((popExposed / pop) * 100) : 0}%</div></div>
        <div class="stat"><div class="k">${esc(T().distCovered)}</div><div class="v">${parts.length}</div></div>
        ${fp ? fpStat(fp.mean, fp.hi, fp.cells ? T().fp_label_upload : undefined, pfx) : ""}
      </div>
      <h3>${esc(T().h_levels)}</h3>
      <div class="haz-list">${hazardRows(levels, (h) => {
        if (ownDetail[h]) return ownDetail[h];
        const c = counts[h];
        return c[3] + c[4] ? T().det.areaCount(c[4], c[3], parts.length) : T().det.areaNone;
      })}</div>
      ${probHtml((() => {
        const mx = (f) => parts.reduce((m, p) => { const v = f(D[p.uid]); return v !== null && v !== undefined && v > m ? v : m; }, -1);
        const cs = mx((r) => r.cyp && r.cyp.cs), scs = mx((r) => r.cyp && r.cyp.scs), e5 = mx((r) => r.eqp && r.eqp.p5);
        const dr = mx((r) => r.drp && r.drp.p), hw = mx((r) => r.hwp && r.hwp.p), hwd = mx((r) => r.hwp && r.hwp.days);
        const nn = (v) => (v < 0 ? null : v);
        return { fm: fp, cs: nn(cs), scs: nn(scs), ncy: null, e5: nn(e5), n5: null, maxM: null, maxY: null, dr: nn(dr), drs: null, hw: nn(hw), hwd: nn(hwd) };
      })())}
      <h3>${esc(T().h_adv)}</h3>
      ${advisoriesFor(levels)}
      <h3>${esc(T().h_state_res)}</h3>
      ${stateLinksHtml([...new Set(parts.map((p) => D[p.uid].state))], levels)}
      <h3>${esc(T().h_imd_worst)}</h3>
      ${imdHtml(parts.map((p) => p.uid))}
      <h3>${esc(T().h_districts)}</h3>
      <table class="dist-table"><thead><tr><th>${esc(T().col_district)}</th><th>${esc(T().col_overall)}</th><th class="num">${esc(parts.some((p) => p.share < 0.999) ? T().col_share : T().col_pop)}</th></tr></thead>
      <tbody>${rows.map((x) => `<tr data-uid="${x.uid}"><td>${esc(x.r.name)}<br><small style="color:#5f6b7a">${esc(x.r.state)}</small></td><td>${pill(x.ov)}</td>
        <td class="num">${parts.some((p) => p.share < 0.999) ? Math.round(x.share * 100) + "%" : x.r.pop2011 ? fmt.format(x.r.pop2011) : "–"}</td></tr>`).join("")}</tbody></table>
      ${note ? `<p class="note">${note}</p>` : ""}`;
    wirePanel();
    body().querySelectorAll(".dist-table tr[data-uid]").forEach((tr) => clickable(tr, () => selectDistrict(tr.dataset.uid, true)));
  }

  function wirePanel() {
    const sp = document.getElementById("show-pilot");
    if (sp) sp.addEventListener("click", () => togglePilot(true, true));
    body().querySelectorAll(".toolbar button").forEach((b) => b.addEventListener("click", () => {
      const act = b.dataset.act;
      if (act === "print") window.print();
      else if (act === "csv") downloadCsv(state.csv && state.csv.rows, state.csv && state.csv.name);
      else if (act === "link") {
        const done = () => { b.textContent = T().b_copied; setTimeout(() => (b.textContent = T().b_link), 1800); };
        (navigator.clipboard ? navigator.clipboard.writeText(location.href) : Promise.reject()).then(done).catch(() => prompt("Copy this link:", location.href));
      }
    }));
    const c = body().querySelector(".close");
    if (c) c.addEventListener("click", () => { if (uploadLayer) { map.removeLayer(uploadLayer); uploadLayer = null; } showIntro(); });
    body().querySelectorAll(".haz-row[data-h]").forEach((el) => clickable(el, () => setHazard(el.dataset.h), `${hzName(el.dataset.h)} map`));
  }


  // ---------- building-level pilot (SunnyLivesAI, Delhi) ----------
  const PILOT_COLORS = { Critical: "#7f0000", High: "#d32f2f", Medium: "#fb8c00", Low: "#7cb342" };
  const PILOT_BBOX = [77.0566, 28.6066, 77.1432, 28.6741];
  let pilotLayer = null, pilotData = null;
  async function togglePilot(on, fly) {
    const cb = document.getElementById("t-pilot");
    cb.checked = on;
    if (!on) { if (pilotLayer) map.removeLayer(pilotLayer); return; }
    if (!pilotData) pilotData = await fetch("data/pilot_delhi_buildings.json").then((r) => r.json());
    if (!pilotLayer) {
      pilotLayer = L.geoJSON(pilotData, {
        pane: "pilot",
        renderer: L.canvas({ pane: "pilot" }),
        style: (f) => ({ color: PILOT_COLORS[f.properties.l] || "#555", weight: 0.4, fillColor: PILOT_COLORS[f.properties.l] || "#999", fillOpacity: 0.85 }),
        onEachFeature: (f, l) => l.bindPopup(() => {
          const p = f.properties, t = T();
          return `<b>${esc(t.pilot_building)}</b><br>${esc(t.pilot_risk)}: <b>${esc(p.l)}</b> (${p.s})<br>${esc(t.pilot_water)}: ${fmt.format(p.w)} m` +
            (p.fp !== undefined ? `<br>${esc(t.fp_label)}: ${pct(p.fp)}` : "") + `<br><small>${esc(t.pilot_src)}</small>`;
        }),
      });
    }
    pilotLayer.addTo(map);
    if (fly) map.fitBounds([[PILOT_BBOX[1], PILOT_BBOX[0]], [PILOT_BBOX[3], PILOT_BBOX[2]]], { padding: [20, 20] });
  }
  function pilotNote(f) {
    const b = f.properties.bbox;
    if (!b || b[2] < PILOT_BBOX[0] || b[0] > PILOT_BBOX[2] || b[3] < PILOT_BBOX[1] || b[1] > PILOT_BBOX[3]) return "";
    return `<div class="banner" style="border-color:#7f0000">${T().pilot_note} <button type="button" class="linkbtn" id="show-pilot">${esc(T().pilot_show)}</button></div>`;
  }

  // ---------- older (2019) district names on the current map ----------
  function openAlias(a) {
    selectDistrict(a.uid, false);
    const g = { type: "Feature", properties: {}, geometry: a.g };
    if (hiLayer) map.removeLayer(hiLayer);
    hiLayer = L.featureGroup([
      L.geoJSON(BY_UID[a.uid], { pane: "hi", style: { color: "#0f172a", weight: 1.5, dashArray: "4 4", fill: false }, interactive: false }),
      L.geoJSON(g, { pane: "hi", style: { color: "#7c3aed", weight: 3.5, fill: false }, interactive: false }),
    ]).addTo(map);
    map.fitBounds(hiLayer.getBounds(), { padding: [40, 40], maxZoom: 10 });
    const note = document.createElement("div");
    note.className = "banner";
    note.style.borderColor = "#7c3aed";
    note.innerHTML = T().alias_note(esc(a.n), esc(a.parent), Math.round(a.share * 100));
    const sub = body().querySelector(".sub");
    if (sub) sub.after(note);
  }

  // ---------- sub-districts (Survey of India 2025) ----------
  const SD_MIN_ZOOM = 8;
  function loadSdFile(i) {
    if (!SD_CACHE[i]) SD_CACHE[i] = fetch(`data/subdistricts/${i}.json`).then((r) => r.json()).then((fc) => {
      fc.features.forEach((ft) => (ft.properties._f = i));
      const layer = L.geoJSON(fc, {
        pane: "subdist",
        style: sdStyle,
        onEachFeature: (f, l) => {
          l.bindTooltip(() => `<b>${esc(f.properties.n)}</b> (${esc(f.properties.t)})<br>${esc(f.properties.d)} district`, { sticky: true, className: "dt" });
          l.on("mouseover", (e) => e.target.setStyle({ weight: 2.2, color: "#111" }));
          l.on("mouseout", (e) => e.target.setStyle(sdStyle(f)));
          l.on("click", (e) => { L.DomEvent.stopPropagation(e); selectSubdistrict(f); });
        },
      });
      return { fc, layer };
    });
    return SD_CACHE[i];
  }
  function stateBounds() {
    if (!SDX) return [];
    if (!SDX._sb) {
      SDX._sb = SDX.states.map(() => [180, 90, -180, -90]);
      SDX.items.forEach(([, , , , i, b]) => { const s = SDX._sb[i]; s[0] = Math.min(s[0], b[0]); s[1] = Math.min(s[1], b[1]); s[2] = Math.max(s[2], b[2]); s[3] = Math.max(s[3], b[3]); });
    }
    return SDX._sb;
  }
  function refreshSubdistricts() {
    if (!sdLayer) return;
    if (map.getZoom() < SD_MIN_ZOOM) { sdLayer.clearLayers(); return; }
    const v = map.getBounds();
    stateBounds().forEach((b, i) => {
      if (b[2] < v.getWest() || b[0] > v.getEast() || b[3] < v.getSouth() || b[1] > v.getNorth()) return;
      loadSdFile(i).then(({ layer }) => { if (map.getZoom() >= SD_MIN_ZOOM && !sdLayer.hasLayer(layer)) sdLayer.addLayer(layer); });
    });
  }
  function openSubdistrict(file, id, bb) {
    loadSdFile(file).then(({ fc }) => {
      const f = fc.features.find((x) => x.properties.id === id);
      if (!f) return;
      bb = bb || turf.bbox(f);
      map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]], { padding: [40, 40], maxZoom: 11 });
      selectSubdistrict(f);
    });
  }
  function sdLevels(p) {
    const r = D[p.uid], levels = {}, src = {};
    HAZARDS.forEach((h) => { levels[h] = r ? r.lv[h] : null; src[h] = "district"; });
    if (p.eq) { levels.earthquake = { 2: 1, 3: 2, 4: 3, 5: 4 }[p.eq]; src.earthquake = "own"; }
    if (p.fl !== null && p.fl !== undefined) { levels.flood = p.fl >= 50 ? 4 : p.fl >= 15 ? 3 : p.fl >= 5 ? 2 : 1; src.flood = "own"; }
    return { levels, src };
  }
  function sdStyle(f) {
    const fo = document.getElementById("t-osm").checked ? 0.55 : 0.88;
    if (state.hazard === "vulnerability") return { color: "#475569", weight: 0.6, opacity: 0.9, fillColor: SVI_COLORS[f.properties.sv] || "#c4c4c4", fillOpacity: fo };
    if (chanceMode()) return { color: "#475569", weight: 0.6, opacity: 0.9, fillColor: chanceColor(sdChanceOf(f.properties, state.hazard)), fillOpacity: fo };
    const { levels } = sdLevels(f.properties);
    const v = state.hazard === "overall" ? overallLevel(HAZARDS.map((h) => levels[h])) : levels[state.hazard];
    return { color: "#475569", weight: 0.6, opacity: 0.9, fillColor: lvMeta(v).color, fillOpacity: fo };
  }
  function restyleSubdistricts() {
    Object.values(SD_CACHE).forEach((pr) => pr.then(({ layer }) => layer.setStyle(sdStyle)));
  }
  function selectSubdistrict(f) {
    const p = f.properties, r = D[p.uid];
    if (!r) return;
    state.selected = p.id;
    state.redraw = () => selectSubdistrict(f);
    setView({ sd: `${p._f}.${p.id}` });
    highlight(f);
    const { levels, src } = sdLevels(p);
    const sdRow = { subdistrict: p.n, type: p.t, ...districtRow(p.uid) };
    sdRow.earthquake = lvMeta(levels.earthquake).label; sdRow.flood = lvMeta(levels.flood).label;
    sdRow.seismic_zone = p.eq ?? sdRow.seismic_zone; sdRow.flood_affected_pct_cwc = p.fl ?? "";
    sdRow.flood_probability_model_mean = p.pm ?? ""; sdRow.flood_probability_model_share_above_50 = p.ph ?? "";
    sdRow.population_2025 = p.p25 ?? ""; sdRow.people_in_high_flood_probability_2025 = p.pfx ?? ""; sdRow.area_km2 = p.a;
    delete sdRow.population_2011;
    state.csv = { rows: [sdRow], name: `${p.n}_${p.d}` };
    const overall = overallLevel(HAZARDS.map((h) => levels[h]));
    const roman = ["", "", "II", "III", "IV", "V"];
    const detail = (h) => {
      if (h === "earthquake" && src.earthquake === "own") return T().det.ownEq(roman[p.eq], sdType(p.t).toLowerCase());
      if (h === "flood" && src.flood === "own") return T().det.ownFl(p.fl, sdType(p.t).toLowerCase());
      return T().det.distVal(r.name) + hazardDetail(h, r);
    };
    body().innerHTML = `
      <button class="close" title="Close" aria-label="Close">×</button>
      <h2>${esc(p.n)}</h2>
      <div class="sub">${esc(sdType(p.t))} · <a href="#" class="to-district">${esc(T().distLink(r.name))}</a>, ${esc(r.state)} · ${esc(T().overall)} ${pill(overall)}</div>
      ${toolbar(true)}
      ${summaryHtml(p.n, `${r.name}, ${r.state}`, levels, p.pfx, [p.uid], r.svi)}
      ${todayBanner([p.uid])}
      <div class="stats">
        <div class="stat"><div class="k">${esc(T().area)}</div><div class="v">${fmt.format(p.a)} km²</div></div>
        <div class="stat"><div class="k">${esc(T().pop25)}</div><div class="v">${p.p25 !== undefined ? fmt.format(p.p25) : p.p ? fmt.format(p.p) : "–"}</div></div>
        <div class="stat"><div class="k">${esc(T().hazHigh)}</div><div class="v">${esc(T().countOf(HAZARDS.filter((h) => levels[h] >= 3).length))}</div></div>
        <div class="stat"><div class="k">${esc(T().distOverall)}</div><div class="v">${pill(lvOf(r, "overall"))}</div></div>
        ${p.pm !== undefined ? fpStat(p.pm, p.ph, undefined, p.pfx) : ""}
      </div>
      <h3>${esc(T().h_levels)}</h3>
      <div class="haz-list">${hazardRows(levels, detail)}</div>
      ${probHtml({ fm: p.pm !== undefined ? { mean: p.pm, hi: p.ph } : r.fm, cs: p.cy ?? (r.cyp && r.cyp.cs), scs: p.cys ?? (r.cyp && r.cyp.scs),
        ncy: null, e5: p.e5 ?? (r.eqp && r.eqp.p5), n5: null, maxM: p.emx ? p.emx[0] : null, maxY: p.emx ? p.emx[1] : null,
        dr: p.dp ?? (r.drp && r.drp.p), drs: null, hw: p.hp ?? (r.hwp && r.hwp.p), hwd: p.hd ?? (r.hwp && r.hwp.days) })}
      ${sviHtml(r)}
      <h3>${esc(T().h_imd)}</h3>
      ${imdHtml([p.uid])}
      <h3>${esc(T().h_adv)}</h3>
      ${advisoriesFor(levels)}
      <h3>${esc(r.state)} – ${esc(T().h_state)}</h3>
      ${stateLinksHtml([r.state], levels)}
      <p class="note">${esc(T().sdNote(sdType(p.t).toLowerCase()))}</p>`;
    wirePanel();
    body().querySelector(".to-district").addEventListener("click", (e) => { e.preventDefault(); selectDistrict(p.uid, true); });
  }

  // ---------- upload ----------
  function initUpload() {
    const input = document.getElementById("upload");
    input.addEventListener("change", async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      body().innerHTML = `<h2>Analysing ${esc(file.name)}…</h2><p class="sub">Matching your boundary against ${FEATURES.length} districts.</p>`;
      try {
        let gj;
        if (/\.zip$/i.test(file.name)) gj = await shp(await file.arrayBuffer());
        else gj = JSON.parse(await file.text());
        if (Array.isArray(gj)) gj = turf.featureCollection(gj.flatMap((g) => g.features));
        if (gj.type === "Feature") gj = turf.featureCollection([gj]);
        if (gj.type !== "FeatureCollection") gj = turf.featureCollection([turf.feature(gj)]);
        analyseUpload(gj, file.name);
      } catch (e) {
        body().innerHTML = `<h2>Could not read ${esc(file.name)}</h2><p>Upload a GeoJSON file (.geojson/.json, in WGS84 longitude/latitude) or a zipped shapefile (.zip containing .shp, .dbf, .shx and ideally .prj).</p><pre style="white-space:pre-wrap">${esc(e.message || e)}</pre>`;
      }
    });
  }

  function analyseUpload(fc, name) {
    const feats = fc.features.filter((f) => f && f.geometry);
    const bb = turf.bbox(fc);
    if (!(bb[0] >= -180 && bb[2] <= 180 && bb[1] >= -90 && bb[3] <= 90)) {
      throw new Error("Coordinates are not longitude/latitude (WGS84). Re-project the file to EPSG:4326 or include the .prj file in the zip.");
    }
    if (bb[2] < 68 || bb[0] > 98 || bb[3] < 6 || bb[1] > 38) throw new Error("The boundary does not overlap India.");
    if (uploadLayer) map.removeLayer(uploadLayer);
    uploadLayer = L.geoJSON(fc, { pane: "hi", style: { color: "#7c3aed", weight: 2.5, fillColor: "#7c3aed", fillOpacity: 0.08, dashArray: "6 4" }, pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 6, color: "#7c3aed" }) }).addTo(map);
    map.fitBounds(uploadLayer.getBounds(), { padding: [40, 40], maxZoom: 10 });
    highlight(null);

    const polys = feats.filter((f) => /Polygon/.test(f.geometry.type));
    const points = feats.filter((f) => /Point/.test(f.geometry.type));
    const shares = {};
    let areaKm2 = 0;
    const overlaps = (a, b) => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
    polys.forEach((p) => {
      const pb = turf.bbox(p);
      areaKm2 += turf.area(p) / 1e6;
      FEATURES.forEach((d) => {
        if (!overlaps(pb, d.properties.bbox)) return;
        let inter = null;
        try { inter = turf.intersect(turf.featureCollection([d, p])); } catch (e) { inter = null; }
        if (!inter) return;
        const share = turf.area(inter) / turf.area(d);
        if (share > 0.0005) shares[d.properties.uid] = Math.min(1, (shares[d.properties.uid] || 0) + share);
      });
    });
    points.forEach((pt) => {
      turf.flatten(pt).features.forEach((p1) => {
        const d = FEATURES.find((d) => overlaps([...p1.geometry.coordinates, ...p1.geometry.coordinates], d.properties.bbox) && turf.booleanPointInPolygon(p1, d));
        if (d && !shares[d.properties.uid]) shares[d.properties.uid] = 1;
      });
    });
    const parts = Object.entries(shares).map(([uid, share]) => ({ uid, share }));
    if (!parts.length) throw new Error("The boundary does not overlap any district.");
    const panelArgs = {
      title: name.replace(/\.(geojson|json|zip)$/i, ""),
      subtitle: T().upSub(feats.length),
      parts, areaKm2: polys.length ? areaKm2 : null,
      note: T().upNote,
    };
    state.selected = "upload";
    areaPanel(panelArgs);
    const myUpload = (state.uploadSeq = (state.uploadSeq || 0) + 1);
    const flat = polys.flatMap((p) => turf.flatten(p).features);
    Promise.all([fpForPolygons(flat).catch(() => null), seismicForPolygons(flat).catch(() => null)]).then(([fp, seis]) => {
      if (state.uploadSeq !== myUpload || state.selected !== "upload") return;
      areaPanel({ ...panelArgs, fp: fp || undefined, popExact: fp ? fp.pop : null, seis });
    });
    state.selected = "upload";
    setView({});
  }
})();
