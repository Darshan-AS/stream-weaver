// Tab 2 — AIOStreams & AIOMetadata Power Studio

import {
  createPosterOverlayElement,
  getViewportState,
  hasZeroWidthBadgeEncoding,
  renderNuvioStreamCard,
  resolveCustomizedPosterUrl,
  setViewportState,
} from "./nuvio_viewport.js";

let streamsSubTab = "sources"; // sources | look | metadata | addons
let previewClientMode = "nuvio"; // nuvio | stremio

export function setStreamsSubTab(tab) {
  if (["sources", "look", "metadata", "addons"].includes(tab)) {
    streamsSubTab = tab;
  }
}
let previewShowBadgesOverride = null; // null = follow active profile's nuvio_badges setting
let posterPreviewShape = "poster"; // poster | landscape
let inspectedStreamAddon = null;
let customManifestUrlInput = "";
let customGroupChoice = "primary";
let customTimeoutChoice = 10000;
let catalogOverrideFilter = "";
let keywordDraft = "";
let audioDrawerOpen = false;
let expertDrawerOpen = false;
let posterPatternDrawerOpen = false;

const DEFAULT_FORMATTER_PRESETS = [
  {
    id: "prism",
    label: "Prism Tech Badges",
    description: "Multi-line technical breakdown with HDR/DV, audio codecs, bit-depth, seeders, and file size.",
    sampleName: "TorBox · 4K DV\nGroup 1",
    sampleDescription: "Dune: Part Two (2024) REMUX\n2160p · Dolby Vision · HDR10+ · HEVC 10bit\nTrueHD Atmos 7.1 · 58.4 GB · 312 seeders",
  },
  {
    id: "compact_tv",
    label: "Compact TV 2-Line",
    description: "Clean sofa-readable 2-line card tailored for 10-foot Android TV & Apple TV screens.",
    sampleName: "4K DV · TB",
    sampleDescription: "Dune Part Two · TrueHD Atmos 7.1 · REMUX · 58.4 GB",
  },
  {
    id: "minimal",
    label: "Fast Minimalist",
    description: "Ultra-concise single-glance stream row showing resolution, cache status, and size.",
    sampleName: "2160p",
    sampleDescription: "DV · Atmos · 58.4 GB (TorBox)",
  },
];

const EXCLUDE_QUALITY_CHOICES = ["CAM", "TS", "TC", "SCR", "3D", "DVDRip", "HDTV", "HDRip"];
const CODEC_CHOICES = ["AV1", "HEVC", "AVC", "XviD", "DivX"];

function getDebridList(state) {
  const ds = state.debridServices;
  if (ds && Array.isArray(ds.available) && ds.available.length) {
    return ds.available.map((item, i) => ({
      id: item.id,
      label: item.label || item.id,
      enabled: Boolean(item.enabled),
      priority: item.priority ?? (i + 1),
      secretKeys: Array.isArray(item.secretKeys) ? item.secretKeys : (item.secretKey ? [item.secretKey] : []),
      configured: Boolean(item.configured),
    }));
  }
  const activeSingle = state.debrid?.active || "torbox";
  return (state.debrid?.options || []).map((opt, i) => ({
    id: opt.id,
    label: opt.label,
    enabled: opt.id === activeSingle,
    priority: i + 1,
    secretKeys: opt.secretKey ? [opt.secretKey] : [],
    configured: false,
  }));
}

function getFormatterPresets(fmtState) {
  if (!fmtState) return DEFAULT_FORMATTER_PRESETS;
  if (Array.isArray(fmtState.presets) && fmtState.presets.length) {
    return fmtState.presets.map(p => ({
      id: p.id,
      label: p.label || p.title || p.id,
      description: p.description || "",
      sampleName: p.sampleName || "4K",
      sampleDescription: p.sampleDescription || "",
    }));
  }
  if (fmtState.presets && typeof fmtState.presets === "object") {
    return Object.entries(fmtState.presets).map(([id, p]) => ({
      id,
      label: p.label || p.title || id,
      description: p.description || "",
      sampleName: p.sampleName || "4K",
      sampleDescription: p.sampleDescription || "",
    }));
  }
  return DEFAULT_FORMATTER_PRESETS;
}

const SUBTAB_INTROS = {
  sources: "Pick which Debrid / Usenet services search for playable files, plus everyday resolution, HDR, and instant-play caching.",
  look: "Choose how playable stream rows look on your TV and optionally add bilingual dual-subtitle pairs.",
  metadata: "Customize movie posters (ratings, upcoming banners, awards), pick metadata sources, or tweak individual catalogs.",
  addons: "Enable built-in scraper packs inside AIOStreams or open the upstream AIOStreams / AIOMetadata Configure portals.",
};

export function renderStreamsTab(root, ctx) {
  const { icon } = ctx.ui;
  const stack = document.createElement("div");
  stack.className = "section-stack";

  // Top Segmented Sub-Tabs
  const topBar = document.createElement("div");
  topBar.className = "row-between";
  topBar.style.flexWrap = "wrap";
  const seg = document.createElement("div");
  seg.className = "segmented";
  [
    ["sources", "Sources & Quality"],
    ["look", "Stream Look & Subtitles"],
    ["metadata", "Posters & Metadata"],
    ["addons", "Addons & Portals"],
  ].forEach(([fid, lbl]) => {
    const b = document.createElement("button");
    b.className = "seg-btn" + (streamsSubTab === fid ? " active" : "");
    b.textContent = lbl;
    b.onclick = () => {
      streamsSubTab = fid;
      ctx.render();
    };
    seg.appendChild(b);
  });
  topBar.appendChild(seg);
  stack.appendChild(topBar);

  const intro = document.createElement("div");
  intro.className = "tab-intro";
  intro.innerHTML = `<span>${icon("compass", 13)} ${SUBTAB_INTROS[streamsSubTab] || ""}</span>`;
  stack.appendChild(intro);

  if (streamsSubTab === "sources") {
    stack.appendChild(renderMultiDebridSection(ctx));
    stack.appendChild(renderAdvancedFiltersSection(ctx));
  } else if (streamsSubTab === "look") {
    stack.appendChild(renderFormatterSection(ctx));
    stack.appendChild(renderDualSubtitlesSection(ctx));
  } else if (streamsSubTab === "metadata") {
    stack.appendChild(renderMetadataPowerSection(ctx));
  } else if (streamsSubTab === "addons") {
    stack.appendChild(renderPacksAndCustomAddonsSection(ctx));
    stack.appendChild(renderUpstreamDeepLinksSection(ctx));
  }

  root.appendChild(stack);
}

// ---------------------------------------------------------------------------
// Multi-Debrid & Usenet Priority Stacker
// ---------------------------------------------------------------------------
function renderMultiDebridSection(ctx) {
  const { icon } = ctx.ui;
  const st = ctx.state;
  const providers = getDebridList(st);

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="card-eyebrow">${icon("zap", 12)} AIOStreams Backends</div>
    <h2>Multi-Debrid &amp; Usenet Priority Stacker</h2>
    <p class="sub">Enable one or more cached Debrid &amp; Usenet backends simultaneously. AIOStreams queries enabled services in top-to-bottom priority order.</p>
  `;

  const list = document.createElement("div");
  list.className = "col-list";

  const commitDebridList = (nextProviders) => {
    const normalized = nextProviders.map((item, idx) => ({
      ...item,
      priority: idx + 1,
    }));
    if (!st.debridServices) st.debridServices = {};
    st.debridServices.available = normalized;
    st.debridServices.active = normalized.filter(x => x.enabled).map(x => x.id);
    const primaryStandard = normalized.find(x => x.enabled && x.id !== "easynews");
    if (primaryStandard && st.debrid) {
      st.debrid.active = primaryStandard.id;
      ctx.markChanged("debrid");
    }
    ctx.saveSection("debridServices", true);
  };

  providers.forEach((prov, idx) => {
    const keysReady = prov.configured || (prov.secretKeys.length > 0 && prov.secretKeys.every(k => ctx.isEnvKeyReady(k)));
    const row = document.createElement("div");
    row.className = "col-item" + (prov.enabled ? " selected" : "");
    row.style.cursor = "default";
    row.style.flexWrap = "wrap";

    const left = document.createElement("div");
    left.className = "row-wrap";
    const sw = ctx.ui.makeSwitch(
      `${prov.label}`,
      prov.enabled,
      (checked) => {
        const enabledCount = providers.filter(p => p.enabled).length;
        if (!checked && enabledCount <= 1 && prov.enabled) {
          ctx.showLog("Keep at least one Debrid or Usenet provider enabled.", [], true);
          ctx.render();
          return;
        }
        providers[idx].enabled = checked;
        commitDebridList(providers);
      }
    );
    const rankPill = document.createElement("span");
    rankPill.className = "pill " + (prov.enabled ? "accent" : "");
    rankPill.textContent = prov.enabled ? `Priority #${idx + 1}` : "Disabled";

    const keyPill = document.createElement("span");
    keyPill.className = "pill " + (keysReady ? "ok" : (prov.enabled ? "warn" : ""));
    keyPill.textContent = keysReady ? "Key Ready" : `Needs ${prov.secretKeys.join(" + ")}`;

    left.append(sw, rankPill, keyPill);

    const enabledCount = providers.filter(p => p.enabled).length;
    const ctrls = document.createElement("div");
    ctrls.className = "col-controls";
    const up = document.createElement("button");
    up.className = "btn ghost icon-btn";
    up.innerHTML = icon("chevronUp", 13);
    up.title = "Raise provider priority";
    up.disabled = !prov.enabled || idx === 0;
    up.onclick = () => {
      [providers[idx - 1], providers[idx]] = [providers[idx], providers[idx - 1]];
      commitDebridList(providers);
    };
    const dn = document.createElement("button");
    dn.className = "btn ghost icon-btn";
    dn.innerHTML = icon("chevronDown", 13);
    dn.title = "Lower provider priority";
    dn.disabled = !prov.enabled || idx >= enabledCount - 1;
    dn.onclick = () => {
      [providers[idx + 1], providers[idx]] = [providers[idx], providers[idx + 1]];
      commitDebridList(providers);
    };
    ctrls.append(up, dn);
    row.append(left, ctrls);

    if (prov.enabled && !keysReady && prov.secretKeys.length) {
      const quickKeys = document.createElement("div");
      quickKeys.style.width = "100%";
      quickKeys.style.display = "grid";
      quickKeys.style.gridTemplateColumns = "repeat(auto-fit, minmax(220px, 1fr))";
      quickKeys.style.gap = "8px";
      quickKeys.style.marginTop = "6px";
      prov.secretKeys.forEach(sKey => {
        const inp = document.createElement("input");
        inp.type = "password";
        inp.placeholder = `Paste ${sKey}…`;
        inp.value = ctx.pendingEnvEdits[sKey] || "";
        inp.onchange = () => {
          ctx.setPendingEnv(sKey, inp.value);
          ctx.saveChanges(true);
        };
        quickKeys.appendChild(inp);
      });
      row.appendChild(quickKeys);
    }

    list.appendChild(row);
  });

  card.appendChild(list);
  return card;
}

// ---------------------------------------------------------------------------
// Stream Formatter & Live Stream Card Simulator
// ---------------------------------------------------------------------------
function renderFormatterSection(ctx) {
  const { escapeHtml, icon } = ctx.ui;
  const st = ctx.state;
  const fmt = st.streamFormatter || { preset: "prism", active: "prism" };
  const activeId = fmt.preset || fmt.active || fmt.id || "prism";
  const presets = getFormatterPresets(fmt);

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="row-between">
      <div>
        <div class="card-eyebrow">${icon("monitor", 12)} Presentation</div>
        <h2>Stream Result Formatter &amp; Live Card Preview</h2>
        <p class="sub">Choose how AIOStreams renders stream cards inside Nuvio &amp; Stremio.</p>
      </div>
      ${activeId === "custom" ? `<span class="pill warn">Custom Formatter Preserved</span>` : ""}
    </div>
  `;

  const layout = document.createElement("div");
  layout.className = "grid-equal";

  const choices = document.createElement("div");
  choices.className = "col-list";
  presets.forEach(pr => {
    const isAct = activeId === pr.id;
    const item = document.createElement("div");
    item.className = "pack-card" + (isAct ? " on" : "");
    item.style.cursor = "pointer";
    item.onclick = () => {
      if (!st.streamFormatter) st.streamFormatter = {};
      st.streamFormatter.preset = pr.id;
      st.streamFormatter.active = pr.id;
      st.streamFormatter.id = pr.id;
      ctx.saveSection("streamFormatter", true);
    };
    item.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(pr.label)}</strong>
        <span class="pill ${isAct ? "ok" : ""}">${isAct ? "Active" : pr.id}</span>
      </div>
      <div style="font-size:12px;color:var(--muted)">${escapeHtml(pr.description)}</div>
    `;
    choices.appendChild(item);
  });

  const activePreset = presets.find(p => p.id === activeId) || presets[0];
  const profile = ctx.currentProfile();
  const vp = getViewportState();
  const profileBadgesOn =
    profile?.badgesEnabled !== undefined
      ? Boolean(profile.badgesEnabled)
      : Boolean(profile?.compiledPreview?.badges?.enabled);
  const showBadges = previewShowBadgesOverride !== null ? previewShowBadgesOverride : profileBadgesOn;
  const badgePlacement =
    profile?.badges?.with?.badgePlacement || profile?.compiledPreview?.badges?.placement || vp.badgePlacement || "BOTTOM";
  const theme = profile?.settings?.with?.theme || profile?.compiledPreview?.settings?.theme || "ocean";
  const amoled =
    profile?.settings?.with?.amoledBlack !== undefined
      ? Boolean(profile.settings.with.amoledBlack)
      : (profile?.compiledPreview?.settings?.amoledBlack !== false);
  const isZeroWidthCustom = activeId === "custom" && hasZeroWidthBadgeEncoding(fmt);

  const previewWrap = document.createElement("div");
  previewWrap.className = "nv-device-frame";
  previewWrap.dataset.nuvioTheme = theme;
  previewWrap.dataset.nuvioAmoled = String(amoled);
  previewWrap.style.cssText = "padding:14px;display:flex;flex-direction:column;gap:11px;border-radius:12px";

  const previewTop = document.createElement("div");
  previewTop.className = "row-between";
  previewTop.style.flexWrap = "wrap";
  previewTop.innerHTML = `<span class="eyebrow" style="padding:0;color:var(--nv-muted)">Live ${previewClientMode === "nuvio" ? "Nuvio" : "Stremio"} Stream Card</span>`;

  const pControls = document.createElement("div");
  pControls.className = "row-wrap";
  pControls.style.gap = "6px";

  const clientSeg = document.createElement("div");
  clientSeg.className = "segmented";
  [["nuvio", "Nuvio"], ["stremio", "Stremio"]].forEach(([cm, lbl]) => {
    const b = document.createElement("button");
    b.className = "seg-btn" + (previewClientMode === cm ? " active" : "");
    b.textContent = lbl;
    b.onclick = () => {
      previewClientMode = cm;
      ctx.render();
    };
    clientSeg.appendChild(b);
  });
  pControls.appendChild(clientSeg);

  if (previewClientMode === "nuvio") {
    const badgeToggle = document.createElement("button");
    badgeToggle.className = "btn ghost icon-btn" + (showBadges ? " accent-outline" : "");
    badgeToggle.style.fontSize = "11px";
    badgeToggle.innerHTML = `${icon("shield", 11)} <span>Badges: ${showBadges ? "ON" : "OFF"}</span>`;
    badgeToggle.title = "Toggle Nuvio Elite-Badges preview (synced from active profile by default)";
    badgeToggle.onclick = () => {
      previewShowBadgesOverride = !showBadges;
      ctx.render();
    };
    pControls.appendChild(badgeToggle);

    if (showBadges) {
      const posBtn = document.createElement("button");
      posBtn.className = "btn ghost icon-btn";
      posBtn.style.fontSize = "11px";
      posBtn.textContent = badgePlacement;
      posBtn.title = "Toggle badge placement TOP vs BOTTOM";
      posBtn.onclick = () => {
        const nextPos = badgePlacement === "TOP" ? "BOTTOM" : "TOP";
        setViewportState({ badgePlacement: nextPos });
        if (profile && profile.badgesEnabled) {
          profile.badges = {
            enabled: true,
            ref: profile.badges?.ref || "default",
            with: { ...(profile.badges?.with || {}), badgePlacement: nextPos },
          };
          ctx.saveSection("profile", true);
        } else {
          ctx.render();
        }
      };
      pControls.appendChild(posBtn);
    }
  }

  previewTop.appendChild(pControls);
  previewWrap.appendChild(previewTop);

  previewWrap.appendChild(
    renderNuvioStreamCard(ctx, {
      profile,
      fmtPreset: activeId,
      showBadges,
      placement: badgePlacement,
      clientMode: previewClientMode,
    })
  );

  const note = document.createElement("div");
  note.style.cssText = "font-size:11px;color:var(--nv-muted);line-height:1.42";
  if (isZeroWidthCustom && previewClientMode === "nuvio") {
    note.textContent = showBadges
      ? "Zero-width Elite-Badges formatter detected: invisible markers in stream.name trigger Nuvio's crisp PNG badges without cluttering text."
      : "Zero-width Elite-Badges formatter detected: turn Badges ON (nuvio_badges) so Nuvio renders 4K, DV, Atmos, and Debrid icons.";
  } else if (previewClientMode === "stremio") {
    note.textContent = "Stremio renders a 2-column Name | Description split without Nuvio Elite-Badges PNG icons.";
  } else {
    note.textContent = `Showing ${activePreset ? activePreset.label : activeId} inside Nuvio's stacked StreamCard (${theme}${amoled ? " · AMOLED" : ""}).`;
  }
  previewWrap.appendChild(note);

  layout.append(choices, previewWrap);
  card.appendChild(layout);
  return card;
}

// ---------------------------------------------------------------------------
// Advanced Stream Filters & Global Audio Languages
// ---------------------------------------------------------------------------
function renderAdvancedFiltersSection(ctx) {
  const { escapeHtml, icon } = ctx.ui;
  const st = ctx.state;
  const sp = st.streamPreferences || { maxResolution: "2160p", cachedOnly: true, audioLanguages: ["English"] };
  st.streamPreferences = sp;
  const adv = st.advancedStreamFilters || {
    maxSizeGb: null,
    minSeeders: 0,
    hdrPolicy: "any",
    preferredCodecs: ["AV1", "HEVC", "AVC"],
    excludeQualities: ["CAM", "TS", "SCR", "3D"],
    excludeKeywords: [],
    rpdbPostersEnabled: false,
  };
  st.advancedStreamFilters = adv;

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="card-eyebrow">${icon("filter", 12)} Quality &amp; Speed</div>
    <h2>Stream Quality &amp; Filters</h2>
    <p class="sub">Choose resolution, HDR, and instant-play caching. Open the drawers below for audio languages or advanced codec/keyword rules.</p>
  `;

  const topGrid = document.createElement("div");
  topGrid.className = "grid-equal";

  const resLbl = document.createElement("label");
  resLbl.className = "field";
  resLbl.textContent = "Max Stream Resolution";
  const resSel = document.createElement("select");
  const resLabels = {
    "2160p": "4K UHD + HDR/DV (2160p)",
    "1080p": "Full HD Cap (1080p)",
    "720p": "Data-Saver HD (720p)",
  };
  (sp.resolutionOptions || ["2160p", "1080p", "720p"]).forEach(v => {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = resLabels[v] || v;
    if (sp.maxResolution === v) o.selected = true;
    resSel.appendChild(o);
  });
  resSel.onchange = () => {
    sp.maxResolution = resSel.value;
    ctx.saveSection("streamPreferences", true);
  };
  resLbl.appendChild(resSel);

  const hdrLbl = document.createElement("label");
  hdrLbl.className = "field";
  hdrLbl.textContent = "HDR / Dolby Vision Policy";
  const hdrSel = document.createElement("select");
  [
    ["any", "Allow All (DV + HDR10+ + SDR)"],
    ["prefer_dv_hdr", "Prioritize Dolby Vision & HDR10+"],
    ["sdr_only", "SDR Only (Exclude DV / HDR)"],
  ].forEach(([val, txt]) => {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = txt;
    if ((adv.hdrPolicy || "any") === val) o.selected = true;
    hdrSel.appendChild(o);
  });
  hdrSel.onchange = () => {
    adv.hdrPolicy = hdrSel.value;
    ctx.saveSection("advancedStreamFilters", true);
  };
  hdrLbl.appendChild(hdrSel);

  topGrid.append(resLbl, hdrLbl);
  card.appendChild(topGrid);

  const cacheCard = document.createElement("div");
  cacheCard.className = "pack-card" + (sp.cachedOnly ? " on" : "");
  cacheCard.style.marginTop = "12px";
  cacheCard.appendChild(
    ctx.ui.makeSwitch("Instant-Play Cached Streams Only", Boolean(sp.cachedOnly), (v) => {
      sp.cachedOnly = v;
      ctx.saveSection("streamPreferences", true);
    })
  );
  cacheCard.insertAdjacentHTML("beforeend", `<div style="font-size:11.5px;color:var(--muted)">Hides uncached magnet torrents so every listed stream starts immediately.</div>`);
  card.appendChild(cacheCard);

  // Global Wanted Audio Languages (21 langs) inside progressive disclosure drawer
  if (Array.isArray(sp.audioLanguageOptions) && sp.audioLanguageOptions.length) {
    const curAudio = sp.audioLanguages || ["English"];
    const audioSummaryText = curAudio.length <= 2
      ? curAudio.join(", ")
      : `${curAudio.slice(0, 2).join(", ")} +${curAudio.length - 2}`;

    const audioDrawer = document.createElement("details");
    audioDrawer.className = "adv-drawer";
    audioDrawer.open = audioDrawerOpen;
    audioDrawer.ontoggle = () => { audioDrawerOpen = audioDrawer.open; };
    audioDrawer.innerHTML = `
      <summary>
        <span class="adv-drawer-title">Stream Audio Languages</span>
        <span class="pill">${escapeHtml(audioSummaryText)}</span>
      </summary>
    `;
    const audioBody = document.createElement("div");
    audioBody.className = "adv-drawer-body";
    audioBody.innerHTML = `
      <div style="font-size:11.5px;color:var(--muted);margin-bottom:8px">Select every dubbed/audio language AIOStreams should accept and rank (Original &amp; Multi are always allowed).</div>
    `;
    const aChips = document.createElement("div");
    aChips.className = "chip-row";
    sp.audioLanguageOptions.forEach(lang => {
      const lbl = document.createElement("label");
      lbl.className = "switch chip" + (curAudio.includes(lang) ? " active" : "");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = curAudio.includes(lang);
      chk.onchange = () => {
        const liveAudio = Array.isArray(sp.audioLanguages) ? sp.audioLanguages : ["English"];
        const next = sp.audioLanguageOptions.filter(l => (l === lang ? chk.checked : liveAudio.includes(l)));
        if (!next.length) {
          chk.checked = true;
          return;
        }
        sp.audioLanguages = next;
        ctx.saveSection("streamPreferences", true);
      };
      lbl.append(chk, document.createTextNode(lang));
      aChips.appendChild(lbl);
    });
    audioBody.appendChild(aChips);
    audioDrawer.appendChild(audioBody);
    card.appendChild(audioDrawer);
  }

  // Expert Filters Drawer (Size cap, P2P seeders, RPDB posters, Codecs, Quality & Keyword Exclusions)
  const curExQual = Array.isArray(adv.excludeQualities) ? adv.excludeQualities : [];
  const curKw = Array.isArray(adv.excludeKeywords) ? adv.excludeKeywords : [];
  const expertDrawer = document.createElement("details");
  expertDrawer.className = "adv-drawer";
  expertDrawer.open = expertDrawerOpen;
  expertDrawer.ontoggle = () => { expertDrawerOpen = expertDrawer.open; };
  expertDrawer.innerHTML = `
    <summary>
      <span class="adv-drawer-title">Advanced Filters — Size Cap, Seeders, Codecs &amp; Excluded Keywords</span>
      <span class="pill">${curExQual.length} tags · ${curKw.length} keywords</span>
    </summary>
  `;
  const expertBody = document.createElement("div");
  expertBody.className = "adv-drawer-body";

  const expertTopGrid = document.createElement("div");
  expertTopGrid.className = "grid-equal";

  const sizeLbl = document.createElement("label");
  sizeLbl.className = "field";
  sizeLbl.textContent = "Max File Size (GB — 0 or blank = Unlimited)";
  const sizeIn = document.createElement("input");
  sizeIn.type = "number";
  sizeIn.min = "0";
  sizeIn.max = "250";
  sizeIn.placeholder = "Unlimited";
  sizeIn.value = adv.maxSizeGb ? String(adv.maxSizeGb) : "";
  sizeIn.onchange = () => {
    const num = Number(sizeIn.value);
    adv.maxSizeGb = num > 0 ? Math.round(num) : null;
    ctx.saveSection("advancedStreamFilters", true);
  };
  sizeLbl.appendChild(sizeIn);

  const seedLbl = document.createElement("label");
  seedLbl.className = "field";
  seedLbl.textContent = "Minimum P2P Seeders";
  const seedIn = document.createElement("input");
  seedIn.type = "number";
  seedIn.min = "0";
  seedIn.max = "500";
  seedIn.value = String(adv.minSeeders ?? 0);
  seedIn.onchange = () => {
    adv.minSeeders = Math.max(0, Math.round(Number(seedIn.value) || 0));
    ctx.saveSection("advancedStreamFilters", true);
  };
  seedLbl.appendChild(seedIn);
  expertTopGrid.append(sizeLbl, seedLbl);
  expertBody.appendChild(expertTopGrid);

  const rpdbCard = document.createElement("div");
  rpdbCard.className = "pack-card" + (adv.rpdbPostersEnabled ? " on" : "");
  rpdbCard.style.marginTop = "12px";
  rpdbCard.appendChild(
    ctx.ui.makeSwitch("RPDB Rating Posters in AIOStreams Catalogs", Boolean(adv.rpdbPostersEnabled), (v) => {
      adv.rpdbPostersEnabled = v;
      ctx.saveSection("advancedStreamFilters", true);
    })
  );
  rpdbCard.insertAdjacentHTML("beforeend", `<div style="font-size:11.5px;color:var(--muted)">Wires <code>{{SECRET_RPDB_API_KEY}}</code> into AIOStreams catalog poster rendering.</div>`);
  expertBody.appendChild(rpdbCard);

  // Codecs & Excluded Qualities
  const chipsGrid = document.createElement("div");
  chipsGrid.className = "grid-equal";

  const codecBox = document.createElement("div");
  codecBox.className = "rows-box";
  codecBox.innerHTML = `<div style="font-size:12.5px;font-weight:600;margin-bottom:8px">Preferred Video Codecs</div>`;
  const codecRow = document.createElement("div");
  codecRow.className = "chip-row";
  const codecChoices = Array.isArray(adv.codecOptions) && adv.codecOptions.length ? adv.codecOptions : CODEC_CHOICES;
  const curCodecs = Array.isArray(adv.preferredCodecs) ? adv.preferredCodecs : ["AV1", "HEVC", "AVC"];
  codecChoices.forEach(codec => {
    const lbl = document.createElement("label");
    lbl.className = "switch chip" + (curCodecs.includes(codec) ? " active" : "");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = curCodecs.includes(codec);
    chk.onchange = () => {
      const liveCodecs = Array.isArray(adv.preferredCodecs) ? adv.preferredCodecs : [];
      const next = codecChoices.filter(c => (c === codec ? chk.checked : liveCodecs.includes(c)));
      adv.preferredCodecs = next.length ? next : ["HEVC", "AVC"];
      ctx.saveSection("advancedStreamFilters", true);
    };
    lbl.append(chk, document.createTextNode(codec));
    codecRow.appendChild(lbl);
  });
  codecBox.appendChild(codecRow);

  const qualBox = document.createElement("div");
  qualBox.className = "rows-box";
  qualBox.innerHTML = `<div style="font-size:12.5px;font-weight:600;margin-bottom:8px">Excluded Low-Quality / Theatrical Tags</div>`;
  const qualRow = document.createElement("div");
  qualRow.className = "chip-row";
  const qualChoices = Array.isArray(adv.qualityOptions) && adv.qualityOptions.length ? adv.qualityOptions : EXCLUDE_QUALITY_CHOICES;
  qualChoices.forEach(q => {
    const lbl = document.createElement("label");
    lbl.className = "switch chip" + (curExQual.includes(q) ? " active" : "");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = curExQual.includes(q);
    chk.onchange = () => {
      const liveQual = Array.isArray(adv.excludeQualities) ? adv.excludeQualities : [];
      const set = new Set(liveQual);
      if (chk.checked) set.add(q);
      else set.delete(q);
      adv.excludeQualities = Array.from(set);
      ctx.saveSection("advancedStreamFilters", true);
    };
    lbl.append(chk, document.createTextNode(q));
    qualRow.appendChild(lbl);
  });
  qualBox.appendChild(qualRow);
  chipsGrid.append(codecBox, qualBox);
  expertBody.appendChild(chipsGrid);

  // Excluded Keywords Tag Builder
  const kwBox = document.createElement("div");
  kwBox.className = "rows-box";
  kwBox.innerHTML = `<div style="font-size:12.5px;font-weight:600;margin-bottom:8px">Excluded Release Keywords</div>`;
  const kwChips = document.createElement("div");
  kwChips.className = "chip-row";
  curKw.forEach((kw, idx) => {
    const pill = document.createElement("span");
    pill.className = "chip";
    pill.innerHTML = `<code>${escapeHtml(kw)}</code>`;
    const rm = document.createElement("button");
    rm.className = "btn ghost icon-btn danger";
    rm.innerHTML = icon("x", 12);
    rm.onclick = () => {
      adv.excludeKeywords.splice(idx, 1);
      ctx.saveSection("advancedStreamFilters", true);
    };
    pill.appendChild(rm);
    kwChips.appendChild(pill);
  });
  const kwForm = document.createElement("div");
  kwForm.style.display = "flex";
  kwForm.style.gap = "8px";
  kwForm.style.marginTop = curKw.length ? "8px" : "0";
  const kwIn = document.createElement("input");
  kwIn.type = "text";
  kwIn.placeholder = "Add keyword to exclude (e.g. hardcoded, sample, telesync)…";
  kwIn.value = keywordDraft;
  kwIn.oninput = () => { keywordDraft = kwIn.value; };
  const kwAdd = document.createElement("button");
  kwAdd.className = "btn accent-outline";
  kwAdd.style.whiteSpace = "nowrap";
  kwAdd.innerHTML = `${icon("plus", 13)} <span>Exclude Keyword</span>`;
  kwAdd.onclick = () => {
    const val = kwIn.value.trim();
    if (!val) return;
    if (!Array.isArray(adv.excludeKeywords)) adv.excludeKeywords = [];
    if (!adv.excludeKeywords.includes(val)) {
      adv.excludeKeywords.push(val);
      keywordDraft = "";
      ctx.saveSection("advancedStreamFilters", true);
    }
  };
  kwForm.append(kwIn, kwAdd);
  kwBox.append(kwChips, kwForm);
  expertBody.appendChild(kwBox);

  expertDrawer.appendChild(expertBody);
  card.appendChild(expertDrawer);

  return card;
}

// ---------------------------------------------------------------------------
// Modular Addon Packs & Universal Custom `manifest.json` Addon Installer
// ---------------------------------------------------------------------------
function renderPacksAndCustomAddonsSection(ctx) {
  const { escapeHtml, icon } = ctx.ui;
  const st = ctx.state;

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="card-eyebrow">${icon("package", 12)} Scrapers &amp; Extensions</div>
    <h2>Modular Addon Packs &amp; Universal Custom Addon Installer</h2>
    <p class="sub">Addons here run <strong>inside AIOStreams</strong> so streams are merged, deduplicated, and formatted together. For standalone catalog or client addons (like BingeCat or Cinemeta), use <strong>Cloud Sync &amp; Addons</strong>.</p>
  `;

  const pGrid = document.createElement("div");
  pGrid.className = "cards-grid";
  (st.packs || []).forEach(pk => {
    const c = document.createElement("div");
    c.className = "pack-card" + (pk.enabled ? " on" : "");
    const sw = ctx.ui.makeSwitch(pk.title, pk.enabled, (v) => {
      pk.enabled = v;
      ctx.saveSection("packs", true);
    });
    const desc = document.createElement("div");
    desc.style.fontSize = "12px";
    desc.style.color = "var(--muted)";
    desc.textContent = pk.description;
    const foot = document.createElement("div");
    foot.style.fontSize = "11px";
    foot.style.color = "var(--muted)";
    foot.innerHTML = `Presets: <code>${escapeHtml((pk.presets || []).join(", ") || "—")}</code>` +
      (pk.requiredSecrets?.length ? `<br/>Keys: <code>${escapeHtml(pk.requiredSecrets.join(", "))}</code>` : "");
    c.append(sw, desc, foot);
    pGrid.appendChild(c);
  });
  card.appendChild(pGrid);

  // Universal Custom Addon Installer
  const customBox = document.createElement("div");
  customBox.className = "rows-box";
  customBox.style.borderColor = "var(--border-strong)";
  customBox.innerHTML = `
    <div style="font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:6px">${icon("plus", 14)} <span>Universal Custom Stremio Addon Installer</span></div>
    <div style="font-size:12px;color:var(--muted);margin-top:2px">Paste any Stremio addon URL or <code>stremio://…/manifest.json</code> link, inspect its live manifest, and assign its execution group.</div>
  `;

  const urlRow = document.createElement("div");
  urlRow.style.display = "flex";
  urlRow.style.gap = "8px";
  urlRow.style.marginTop = "10px";
  urlRow.style.flexWrap = "wrap";

  const urlIn = document.createElement("input");
  urlIn.type = "text";
  urlIn.style.flex = "1";
  urlIn.style.minWidth = "260px";
  urlIn.placeholder = "https://addon.example.com/manifest.json  or  stremio://…";
  urlIn.value = customManifestUrlInput;
  urlIn.oninput = () => { customManifestUrlInput = urlIn.value; };

  const inspectBtn = document.createElement("button");
  inspectBtn.className = "btn accent-outline";
  inspectBtn.innerHTML = `${icon("search", 13)} <span>Inspect Manifest</span>`;
  inspectBtn.onclick = async () => {
    if (!urlIn.value.trim()) return;
    inspectBtn.disabled = true;
    try {
      const res = await ctx.api("/api/inspect-manifest", { url: urlIn.value.trim() });
      inspectedStreamAddon = res.manifest || res;
      if (Array.isArray(inspectedStreamAddon.resources)) {
        if (inspectedStreamAddon.resources.includes("subtitles") && !inspectedStreamAddon.resources.includes("stream")) {
          customGroupChoice = "subtitles";
        } else {
          customGroupChoice = "primary";
        }
      }
      ctx.render();
    } catch (err) {
      ctx.showLog(err.message, [], true);
      inspectBtn.disabled = false;
    }
  };
  urlRow.append(urlIn, inspectBtn);
  customBox.appendChild(urlRow);

  if (inspectedStreamAddon) {
    const m = inspectedStreamAddon;
    const prev = document.createElement("div");
    prev.className = "pack-card on";
    prev.style.marginTop = "12px";
    prev.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(m.name)} <span style="font-weight:400;color:var(--muted)">v${escapeHtml(m.version || "1.0")}</span></strong>
        <span class="pill ok"><code>${escapeHtml(m.id)}</code></span>
      </div>
      <div style="font-size:12px;color:var(--muted)">${escapeHtml(m.description || m.manifestUrl)}</div>
      <div class="chip-row">
        <span class="chip">Resources: <code>${escapeHtml((m.resources || []).join(", ") || "stream")}</code></span>
        <span class="chip">Types: <code>${escapeHtml((m.types || []).join(", ") || "movie, series")}</code></span>
        <span class="chip">Catalogs: ${Number(m.catalogsCount || 0)}</span>
      </div>
    `;
    const assignRow = document.createElement("div");
    assignRow.style.display = "grid";
    assignRow.style.gridTemplateColumns = "repeat(auto-fit, minmax(180px, 1fr))";
    assignRow.style.gap = "10px";
    assignRow.style.alignItems = "end";
    assignRow.style.marginTop = "6px";

    const grpL = document.createElement("label");
    grpL.className = "field"; grpL.textContent = "AIOStreams Execution Group";
    const grpSel = document.createElement("select");
    [
      ["primary", "Group 1 — Primary (Instant / Tier 1)"],
      ["fallback", "Group 2 — Fallback (Executed on Miss)"],
      ["subtitles", "Subtitles / Untiered"],
    ].forEach(([val, txt]) => {
      const o = document.createElement("option");
      o.value = val; o.textContent = txt;
      if (customGroupChoice === val) o.selected = true;
      grpSel.appendChild(o);
    });
    grpSel.onchange = () => { customGroupChoice = grpSel.value; };
    grpL.appendChild(grpSel);

    const toL = document.createElement("label");
    toL.className = "field"; toL.textContent = "Timeout (ms)";
    const toIn = document.createElement("input");
    toIn.type = "number"; toIn.min = "1000"; toIn.max = "120000"; toIn.value = String(customTimeoutChoice);
    toIn.onchange = () => { customTimeoutChoice = Math.min(120000, Math.max(1000, Number(toIn.value) || 10000)); };
    toL.appendChild(toIn);

    const installBtn = document.createElement("button");
    installBtn.className = "btn primary";
    installBtn.innerHTML = `${icon("plus", 14)} <span>Install into AIOStreams</span>`;
    installBtn.onclick = () => {
      if (!Array.isArray(st.customStreamAddons)) st.customStreamAddons = [];
      const slug = (m.id || m.name || "addon").replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 6) || "addon";
      const instanceId = `u${slug}${Date.now().toString(36).slice(-2)}`;
      st.customStreamAddons.push({
        instanceId,
        name: m.name,
        manifestUrl: m.manifestUrl,
        enabled: true,
        group: customGroupChoice,
        resources: Array.isArray(m.resources) && m.resources.length ? m.resources : ["stream"],
        timeout: customTimeoutChoice,
      });
      inspectedStreamAddon = null;
      customManifestUrlInput = "";
      ctx.saveSection("customStreamAddons", true);
    };

    assignRow.append(grpL, toL, installBtn);
    if (/contraband/i.test(`${m.id || ""} ${m.name || ""} ${m.manifestUrl || ""}`)) {
      const tip = document.createElement("div");
      tip.className = "pill warn";
      tip.style.cssText = "white-space:normal;line-height:1.4;margin-top:8px";
      tip.textContent =
        "ServiceWrap is enabled automatically so Debrid resolves Contraband torrents. If you use Real-Debrid/AllDebrid/Premiumize (non-TorBox), turn OFF Instant-Play Cached Streams Only and keep Minimum P2P Seeders at 0 so uncached courses appear.";
      prev.appendChild(tip);
    }
    prev.appendChild(assignRow);
    customBox.appendChild(prev);
  }

  // Installed Custom Addons list
  const customList = Array.isArray(st.customStreamAddons) ? st.customStreamAddons : [];
  if (customList.length) {
    const installedWrap = document.createElement("div");
    installedWrap.className = "col-list";
    installedWrap.style.marginTop = "12px";
    customList.forEach((addon, idx) => {
      const item = document.createElement("div");
      item.className = "col-item" + (addon.enabled ? " selected" : "");
      item.style.cursor = "default";
      item.style.flexWrap = "wrap";

      const left = document.createElement("div");
      const sw = ctx.ui.makeSwitch(addon.name || addon.instanceId, Boolean(addon.enabled), (v) => {
        addon.enabled = v;
        ctx.saveSection("customStreamAddons", true);
      });
      const sub = document.createElement("div");
      sub.className = "col-item-meta";
      sub.innerHTML = `<code>${escapeHtml(addon.instanceId)}</code> · ${escapeHtml(addon.manifestUrl)}`;
      left.append(sw, sub);
      if (addon.enabled && /contraband/i.test(`${addon.instanceId || ""} ${addon.name || ""} ${addon.manifestUrl || ""}`)) {
        const tip = document.createElement("div");
        tip.className = "pill warn";
        tip.style.cssText = "white-space:normal;line-height:1.35;margin-top:6px";
        tip.textContent =
          "ServiceWrap is enabled automatically so Debrid resolves Contraband torrents. If you use Real-Debrid/AllDebrid/Premiumize (non-TorBox), turn OFF Instant-Play Cached Streams Only and keep Minimum P2P Seeders at 0 so uncached courses appear.";
        left.appendChild(tip);
      }

      const right = document.createElement("div");
      right.className = "row-wrap";
      const gSel = document.createElement("select");
      gSel.style.width = "auto";
      [
        ["primary", "Primary (Group 1)"],
        ["fallback", "Fallback (Group 2)"],
        ["subtitles", "Subtitles"],
      ].forEach(([v, txt]) => {
        const o = document.createElement("option");
        o.value = v; o.textContent = txt;
        if ((addon.group || "primary") === v) o.selected = true;
        gSel.appendChild(o);
      });
      gSel.onchange = () => {
        addon.group = gSel.value;
        ctx.saveSection("customStreamAddons", true);
      };

      const rmBtn = document.createElement("button");
      rmBtn.className = "btn ghost icon-btn danger";
      rmBtn.innerHTML = icon("x", 13);
      rmBtn.onclick = () => {
        st.customStreamAddons.splice(idx, 1);
        ctx.saveSection("customStreamAddons", true);
      };
      right.append(gSel, rmBtn);
      item.append(left, right);
      installedWrap.appendChild(item);
    });
    customBox.appendChild(installedWrap);
  }

  card.appendChild(customBox);
  return card;
}

// ---------------------------------------------------------------------------
// Strelingo 19-Language Dual-Subtitle Pair Builder
// ---------------------------------------------------------------------------
function renderDualSubtitlesSection(ctx) {
  const { escapeHtml, icon } = ctx.ui;
  const st = ctx.state;
  const ds = st.dualSubtitles;
  const card = document.createElement("div");
  card.className = "card";
  if (!ds || !Array.isArray(ds.languages)) {
    card.innerHTML = `<div class="card-eyebrow">${icon("subtitles", 12)} Dual-Subtitles</div><h2>Strelingo Bilingual Dual-Subtitles</h2><p class="sub">Dual-subtitle configuration unavailable.</p>`;
    return card;
  }

  const dualPack = (st.packs || []).find(pk => pk.id === "dual_subtitles");
  card.innerHTML = `
    <div class="card-eyebrow">${icon("subtitles", 12)} Dual-Subtitles</div>
    <h2>Strelingo 19-Language Dual-Subtitle Pair Builder</h2>
    <p class="sub">Render two simultaneous subtitle tracks (spoken language on top, translation underneath) powered by Strelingo + SubSource.</p>
  `;

  if (dualPack && !dualPack.enabled) {
    const notice = document.createElement("div");
    notice.className = "rows-box";
    notice.style.marginTop = "0";
    notice.style.marginBottom = "12px";
    notice.innerHTML = `<div style="font-size:12px;color:var(--muted);margin-bottom:8px">The <strong>SubSource &amp; Strelingo Dual-Subtitles</strong> pack is currently off.</div>`;
    const btn = document.createElement("button");
    btn.className = "btn accent-outline";
    btn.textContent = "Enable Dual-Subtitles Pack";
    btn.onclick = () => {
      dualPack.enabled = true;
      ctx.saveSection("packs", true);
    };
    notice.appendChild(btn);
    card.appendChild(notice);
  }

  const langByCode = {};
  ds.languages.forEach(l => { langByCode[l.code] = l; });

  const activeChips = document.createElement("div");
  activeChips.className = "chip-row";
  activeChips.style.marginBottom = "12px";
  (ds.pairs || []).forEach((pair, idx) => {
    const m = langByCode[pair[0]] || { label: pair[0], short: pair[0] };
    const t = langByCode[pair[1]] || { label: pair[1], short: pair[1] };
    const pill = document.createElement("div");
    pill.className = "chip";
    pill.innerHTML = `<strong>${escapeHtml(m.label)} (${escapeHtml(m.short)}) → ${escapeHtml(t.label)} (${escapeHtml(t.short)})</strong>`;
    const rmBtn = document.createElement("button");
    rmBtn.className = "btn ghost icon-btn danger";
    rmBtn.innerHTML = icon("x", 12);
    rmBtn.onclick = () => {
      ds.pairs.splice(idx, 1);
      ctx.saveSection("dualSubtitlePairs", true);
    };
    pill.appendChild(rmBtn);
    activeChips.appendChild(pill);
  });
  card.appendChild(activeChips);

  const builderRow = document.createElement("div");
  builderRow.style.display = "grid";
  builderRow.style.gridTemplateColumns = "repeat(auto-fit, minmax(190px, 1fr))";
  builderRow.style.gap = "10px";
  builderRow.style.alignItems = "end";

  const makeLangSelect = (title, defCode) => {
    const l = document.createElement("label");
    l.className = "field"; l.textContent = title;
    const sel = document.createElement("select");
    ds.languages.forEach(lang => {
      const o = document.createElement("option");
      o.value = lang.code;
      o.textContent = `${lang.label} (${lang.short})`;
      if (lang.code === defCode) o.selected = true;
      sel.appendChild(o);
    });
    l.appendChild(sel);
    return { l, sel };
  };

  const mainCtrl = makeLangSelect("Primary Subtitle Language", "kor");
  const transCtrl = makeLangSelect("Secondary Translation Language", "eng");
  const addBtn = document.createElement("button");
  addBtn.className = "btn accent-outline";
  addBtn.innerHTML = `${icon("plus", 13)} <span>Add Dual-Sub Pair</span>`;
  addBtn.onclick = () => {
    if (mainCtrl.sel.value === transCtrl.sel.value) {
      ctx.showLog("Primary and translation subtitle languages must differ.", [], true);
      return;
    }
    ds.pairs.push([mainCtrl.sel.value, transCtrl.sel.value]);
    ctx.saveSection("dualSubtitlePairs", true);
  };
  builderRow.append(mainCtrl.l, transCtrl.l, addBtn);
  card.appendChild(builderRow);
  return card;
}

// ---------------------------------------------------------------------------
// AIOMetadata Power Controls
// ---------------------------------------------------------------------------
function renderMetadataPowerSection(ctx) {
  const { escapeHtml, icon } = ctx.ui;
  const st = ctx.state;
  const mp = st.metadataPower || {
    movieProvider: "tmdb",
    seriesProvider: "tvdb",
    animeProvider: "mal",
    searchEngines: { tmdb: true, tvdb: true, mal: true },
    aiSearchEnabled: false,
    aiSearchProvider: "gemini",
    posterProvider: "rpdb",
    catalogs: [],
  };
  st.metadataPower = mp;
  if (!mp.catalogOverrides) mp.catalogOverrides = {};

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="card-eyebrow">${icon("database", 12)} AIOMetadata</div>
    <h2>AIOMetadata Power Controls</h2>
    <p class="sub">Configure metadata routers per media type, natural-language AI Search (Gemini / OpenRouter), poster rating overlays, and per-catalog overrides.</p>
  `;

  // Metadata Routers
  const routerGrid = document.createElement("div");
  routerGrid.className = "cards-grid";
  const makeRouterSelect = (label, key, opts) => {
    const l = document.createElement("label");
    l.className = "field"; l.textContent = label;
    const sel = document.createElement("select");
    const cur = mp[key] || opts[0][0];
    const seen = new Set(opts.map(o => o[0]));
    if (cur && !seen.has(cur)) opts = [[cur, cur], ...opts];
    opts.forEach(([val, txt]) => {
      const o = document.createElement("option");
      o.value = val; o.textContent = txt;
      if (cur === val) o.selected = true;
      sel.appendChild(o);
    });
    sel.onchange = () => {
      mp[key] = sel.value;
      ctx.saveSection("metadataPower", true);
    };
    l.appendChild(sel);
    return l;
  };
  routerGrid.append(
    makeRouterSelect("Movie Metadata Router", "movieProvider", [["tmdb", "TMDB (Recommended)"], ["tvdb", "TheTVDB"], ["imdb", "IMDb / Cinemeta"]]),
    makeRouterSelect("Series Metadata Router", "seriesProvider", [["tvdb", "TheTVDB v4 (Recommended)"], ["tmdb", "TMDB"], ["tvmaze", "TVMaze"]]),
    makeRouterSelect("Anime Metadata Router", "animeProvider", [["mal", "MyAnimeList (MAL)"], ["anilist", "AniList"], ["kitsu", "Kitsu"], ["tvdb", "TheTVDB"]])
  );
  card.appendChild(routerGrid);

  // Poster Customization Studio & Live 3-Poster Preview
  const posterBox = document.createElement("div");
  posterBox.className = "rows-box";
  posterBox.innerHTML = `
    <div class="row-between" style="margin-bottom:10px;flex-wrap:wrap">
      <div>
        <div style="font-size:13px;font-weight:700">Poster Customization Studio (Ratings, Upcoming Status &amp; Awards)</div>
        <div style="font-size:11px;color:var(--muted)">Configure Posters+, RPDB, or TopPosters overlays for Movies, TV Series, and Anime across AIOMetadata &amp; Nuvio.</div>
      </div>
    </div>
  `;

  const posterGrid = document.createElement("div");
  posterGrid.className = "cards-grid";
  posterGrid.style.marginBottom = "14px";
  [
    ["postersplus", "Posters+", "Live ratings, status notches & awards — no key needed"],
    ["rpdb", "RatingPosterDB (RPDB)", "Requires SECRET_RPDB_API_KEY"],
    ["topposters", "TopPosters", "Requires SECRET_TOP_POSTER_API_KEY"],
    ["none", "Clean Posters", "Raw artwork without overlays"],
  ].forEach(([pid, plabel, subTxt]) => {
    const isAct = (mp.posterProvider || "none") === pid;
    const pc = document.createElement("div");
    pc.className = "pack-card" + (isAct ? " on" : "");
    pc.style.cursor = "pointer";
    pc.onclick = () => {
      mp._rawPosterUrlEdited = false;
      mp.posterProvider = pid;
      ctx.saveSection("metadataPower", true);
    };
    pc.innerHTML = `
      <div class="row-between">
        <strong style="font-size:12px">${escapeHtml(plabel)}</strong>
        <span class="pill ${isAct ? "ok" : ""}">${isAct ? "Active" : pid}</span>
      </div>
      <div style="font-size:10.5px;color:var(--muted)">${escapeHtml(subTxt)}</div>
    `;
    posterGrid.appendChild(pc);
  });
  posterBox.appendChild(posterGrid);

  const studioSplit = document.createElement("div");
  studioSplit.className = "nv-poster-studio-grid";

  // Left: Posters+ & Artwork Customization Controls
  const controlsCol = document.createElement("div");
  controlsCol.className = "section-stack";

  if (!mp.posterCustomizations) {
    mp.posterCustomizations = {
      ratings: ["myanimelist:a", "anilist:a", "imdb", "tomatoes:mt", "letterboxd:m", "trakt:t"],
      maxBadges: 3,
      statusMode: "notch",
      tvStatusOverlay: true,
      showWatchingStatus: true,
      awardsMask: 7,
      badgeStyle: "frosted",
      clientPreset: "stremio_tv_nuvio",
    };
  }
  if (!mp.posterOptions) {
    mp.posterOptions = {
      enableRatingPostersForLibrary: true,
      displayAgeRating: true,
      blurThumbs: false,
      hideUnreleasedDigital: false,
      englishArtOnly: true,
    };
  }

  const pcCfg = mp.posterCustomizations;
  const pOpts = mp.posterOptions;

  if ((mp.posterProvider || "none") === "postersplus") {
    // Rating Sources & Max Badges
    const rbWrap = document.createElement("div");
    rbWrap.innerHTML = `<div style="font-size:11.5px;font-weight:600;margin-bottom:6px;color:var(--text-soft)">Rating Sources on Posters (<code>rb</code>)</div>`;
    const rbRow = document.createElement("div");
    rbRow.className = "chip-row";
    const ratingChoices = [
      ["imdb", "IMDb"],
      ["tomatoes:mt", "Rotten Tomatoes"],
      ["letterboxd:m", "Letterboxd (Movies)"],
      ["trakt:t", "Trakt (Series)"],
      ["myanimelist:a", "MAL (Anime)"],
      ["anilist:a", "AniList (Anime)"],
      ["tmdb", "TMDB"],
      ["metacritic", "Metacritic"],
    ];
    const activeSet = new Set(Array.isArray(pcCfg.ratings) ? pcCfg.ratings : []);
    ratingChoices.forEach(([tok, lbl]) => {
      const idBase = tok.split(":")[0];
      const existingTok = [...activeSet].find(x => x === tok || x.split(":")[0] === idBase);
      const isOn = Boolean(existingTok);
      const chipLbl = document.createElement("label");
      chipLbl.className = "switch chip" + (isOn ? " active" : "");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = isOn;
      chk.onchange = () => {
        const liveSet = new Set(Array.isArray(pcCfg.ratings) ? pcCfg.ratings : []);
        const next = ratingChoices
          .map(([t]) => {
            const curMatch = [...liveSet].find(x => x.split(":")[0] === t.split(":")[0]);
            if (t === tok) return chk.checked ? (curMatch || t) : null;
            return curMatch || null;
          })
          .filter(Boolean);
        mp._rawPosterUrlEdited = false;
        pcCfg.ratings = next;
        ctx.saveSection("metadataPower", true);
      };
      chipLbl.append(chk, document.createTextNode(lbl));
      rbRow.appendChild(chipLbl);
    });
    rbWrap.appendChild(rbRow);
    controlsCol.appendChild(rbWrap);

    // Dropdowns row: Max Badges, Status Style, Badge Style
    const selGrid = document.createElement("div");
    selGrid.className = "cards-grid";

    const mkSel = (lbl, opts, curVal, onPick) => {
      const l = document.createElement("label");
      l.className = "field";
      l.textContent = lbl;
      const sel = document.createElement("select");
      opts.forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = String(v);
        o.textContent = t;
        if (String(curVal) === String(v)) o.selected = true;
        sel.appendChild(o);
      });
      sel.onchange = () => onPick(sel.value);
      l.appendChild(sel);
      return l;
    };

    selGrid.append(
      mkSel("Max Rating Badges", [["1", "1 badge"], ["2", "2 badges"], ["3", "3 badges"], ["4", "4 badges"]], pcCfg.maxBadges ?? 3, (v) => {
        mp._rawPosterUrlEdited = false;
        pcCfg.maxBadges = Number(v);
        ctx.saveSection("metadataPower", true);
      }),
      mkSel("Status Banner Style", [["notch", "Top Notch"], ["pill", "Floating Pill"], ["ribbon", "Accent Ribbon"], ["off", "Hidden"]], pcCfg.statusMode || "notch", (v) => {
        mp._rawPosterUrlEdited = false;
        pcCfg.statusMode = v;
        ctx.saveSection("metadataPower", true);
      }),
      mkSel("Badge Visual Surface", [["frosted", "Frosted Glass"], ["solid", "Solid Dark"], ["minimal", "Minimal Clean"]], pcCfg.badgeStyle || "frosted", (v) => {
        mp._rawPosterUrlEdited = false;
        pcCfg.badgeStyle = v;
        ctx.saveSection("metadataPower", true);
      })
    );
    controlsCol.appendChild(selGrid);

    // Status Banners & Awards Checkboxes
    const awWrap = document.createElement("div");
    awWrap.innerHTML = `<div style="font-size:11.5px;font-weight:600;margin-bottom:6px;color:var(--text-soft)">Status Overlays &amp; Awards Accolades (Oscars · Emmys · Top 250)</div>`;
    const awRow = document.createElement("div");
    awRow.className = "chip-row";

    const getMask = () => Number(pcCfg.awardsMask ?? 7);
    [
      { label: "TV Upcoming / New Ep Status", checked: () => Boolean(pcCfg.tvStatusOverlay), onChange: v => { pcCfg.tvStatusOverlay = v; } },
      { label: "Watching / Next Up Banner", checked: () => Boolean(pcCfg.showWatchingStatus), onChange: v => { pcCfg.showWatchingStatus = v; } },
      { label: "🏆 Oscars", checked: () => Boolean(getMask() & 1), onChange: v => { const m = getMask(); pcCfg.awardsMask = v ? (m | 1) : (m & ~1); } },
      { label: "🏆 Emmys", checked: () => Boolean(getMask() & 2), onChange: v => { const m = getMask(); pcCfg.awardsMask = v ? (m | 2) : (m & ~2); } },
      { label: "★ IMDb Top 250", checked: () => Boolean(getMask() & 4), onChange: v => { const m = getMask(); pcCfg.awardsMask = v ? (m | 4) : (m & ~4); } },
    ].forEach(item => {
      const isChecked = item.checked();
      const lbl = document.createElement("label");
      lbl.className = "switch chip" + (isChecked ? " active" : "");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = isChecked;
      chk.onchange = () => {
        mp._rawPosterUrlEdited = false;
        item.onChange(chk.checked);
        ctx.saveSection("metadataPower", true);
      };
      lbl.append(chk, document.createTextNode(item.label));
      awRow.appendChild(lbl);
    });
    awWrap.appendChild(awRow);
    controlsCol.appendChild(awWrap);
  }

  // Library & Artwork Toggles (`posterOptions`)
  const libWrap = document.createElement("div");
  libWrap.className = "chip-row";
  [
    ["enableRatingPostersForLibrary", "Apply Rating Posters to Library"],
    ["displayAgeRating", "Show Age Ratings"],
    ["englishArtOnly", "English Artwork Only"],
    ["hideUnreleasedDigital", "Hide Unreleased Digital"],
    ["blurThumbs", "Blur Episode Thumbs"],
  ].forEach(([k, lblTxt]) => {
    const isOn = Boolean(pOpts[k]);
    const lbl = document.createElement("label");
    lbl.className = "switch chip" + (isOn ? " active" : "");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = isOn;
    chk.onchange = () => {
      pOpts[k] = chk.checked;
      ctx.saveSection("metadataPower", true);
    };
    lbl.append(chk, document.createTextNode(lblTxt));
    libWrap.appendChild(lbl);
  });
  controlsCol.appendChild(libWrap);

  if ((mp.posterProvider || "none") === "postersplus") {
    const det = document.createElement("details");
    det.open = posterPatternDrawerOpen;
    det.ontoggle = () => { posterPatternDrawerOpen = det.open; };
    det.style.cssText = "font-size:11.5px;color:var(--muted)";
    det.innerHTML = `<summary style="cursor:pointer;font-weight:600;color:var(--text-soft)">Advanced: Posters+ URL Pattern</summary>`;
    const urlIn = document.createElement("input");
    urlIn.type = "text";
    urlIn.style.cssText = "margin-top:8px;font-family:var(--mono);font-size:11px";
    urlIn.value = mp.customPosterUrlPattern || "";
    urlIn.onchange = () => {
      mp._rawPosterUrlEdited = true;
      mp.customPosterUrlPattern = urlIn.value.trim();
      ctx.saveSection("metadataPower", true);
    };
    det.appendChild(urlIn);
    controlsCol.appendChild(det);
  }

  // Right: Live 3-Poster Preview Strip (Movie + Series + Anime)
  const previewCol = document.createElement("div");
  previewCol.className = "nv-device-frame";
  previewCol.dataset.nuvioTheme = "ocean";
  previewCol.dataset.nuvioAmoled = "true";
  previewCol.style.cssText = "padding:12px;border-radius:12px;display:flex;flex-direction:column;gap:10px";

  const pHead = document.createElement("div");
  pHead.className = "row-between";
  pHead.innerHTML = `<span class="eyebrow" style="padding:0;color:var(--nv-muted)">Live Customized Posters</span>`;
  const shapeSeg = document.createElement("div");
  shapeSeg.className = "segmented";
  [["poster", "Poster 2:3"], ["landscape", "Landscape 16:9"]].forEach(([sh, lbl]) => {
    const b = document.createElement("button");
    b.className = "seg-btn" + (posterPreviewShape === sh ? " active" : "");
    b.textContent = lbl;
    b.onclick = () => {
      posterPreviewShape = sh;
      ctx.render();
    };
    shapeSeg.appendChild(b);
  });
  pHead.appendChild(shapeSeg);
  previewCol.appendChild(pHead);

  const sampleStrip = document.createElement("div");
  sampleStrip.className = "nv-poster-sample-strip" + (posterPreviewShape === "landscape" ? " landscape" : "");

  const sampleItems = [
    {
      id: "tt15239678",
      tmdbId: "693134",
      title: "Dune: Part Two",
      year: "2024",
      type: "movie",
      genres: ["Sci-Fi"],
      language: "EN",
      rating: "8.5",
      statusLabel: "RELEASED",
      awardLabel: "🏆 Oscar",
      posterUrl: "https://image.tmdb.org/t/p/w500/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
      backdropUrl: "https://image.tmdb.org/t/p/w1280/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg",
    },
    {
      id: "tt2788316",
      tmdbId: "126308",
      title: "Shogun",
      year: "2024",
      type: "series",
      genres: ["Drama"],
      language: "EN",
      rating: "8.6",
      statusLabel: "UPCOMING",
      awardLabel: "🏆 Emmy",
      posterUrl: "https://image.tmdb.org/t/p/w500/7O4iVfOMQmdCSxhOg1WnzG1AgYT.jpg",
      backdropUrl: "https://image.tmdb.org/t/p/w1280/5zmiBoMzeeVdQ62no55JOJMY498.jpg",
    },
    {
      id: "tt0245429",
      tmdbId: "129",
      title: "Spirited Away",
      year: "2001",
      type: "movie",
      genres: ["Animation"],
      language: "JA",
      rating: "8.6",
      statusLabel: "NEXT UP",
      awardLabel: "★ Top 250",
      posterUrl: "https://image.tmdb.org/t/p/w500/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg",
      backdropUrl: "https://image.tmdb.org/t/p/w1280/bSXfU4dwZyBA1vMmXvejdRXBvuF.jpg",
    },
  ];

  const itemsToShow = sampleItems;
  itemsToShow.forEach(sm => {
    const cardEl = document.createElement("div");
    cardEl.className = "nv-poster-card";
    const wrap = document.createElement("div");
    wrap.className = "nv-poster-wrap";
    const rawImg = posterPreviewShape === "landscape" ? (sm.backdropUrl || sm.posterUrl) : sm.posterUrl;
    const customUrl = resolveCustomizedPosterUrl(sm, mp, posterPreviewShape);
    const img = document.createElement("img");
    img.src = customUrl || rawImg;
    img.alt = sm.title;
    img.loading = "lazy";
    let triedRaw = !customUrl || customUrl === rawImg;
    img.onerror = () => {
      if (!triedRaw && rawImg) {
        triedRaw = true;
        img.src = rawImg;
        const ov = createPosterOverlayElement(sm, mp);
        if (ov && !wrap.querySelector(".nv-poster-overlay")) wrap.appendChild(ov);
        return;
      }
      wrap.innerHTML = `<div class="nv-poster-fallback">${escapeHtml(sm.title)}</div>`;
    };
    wrap.appendChild(img);
    if (mp.posterProvider === "rpdb" || mp.posterProvider === "topposters") {
      const ov = createPosterOverlayElement(sm, mp);
      if (ov) wrap.appendChild(ov);
    }
    cardEl.appendChild(wrap);
    cardEl.insertAdjacentHTML(
      "beforeend",
      `<div class="nv-poster-title">${escapeHtml(sm.title)}</div><div class="nv-poster-year">${escapeHtml(sm.year)} · ${escapeHtml(sm.type)}</div>`
    );
    sampleStrip.appendChild(cardEl);
  });
  previewCol.appendChild(sampleStrip);

  studioSplit.append(controlsCol, previewCol);
  posterBox.appendChild(studioSplit);

  const aiDrawer = document.createElement("details");
  aiDrawer.className = "adv-drawer";
  aiDrawer.open = Boolean(mp.aiSearchEnabled);
  aiDrawer.innerHTML = `
    <summary>
      <span class="adv-drawer-title">Search Engines &amp; AI Natural-Language Search</span>
      <span class="pill ${mp.aiSearchEnabled ? "ok" : ""}">${mp.aiSearchEnabled ? "AI Search On" : "Standard Search"}</span>
    </summary>
  `;
  const aiBox = document.createElement("div");
  aiBox.className = "adv-drawer-body";
  const seRow = document.createElement("div");
  seRow.className = "chip-row";
  seRow.style.marginBottom = "10px";
  const engines = mp.searchEngines || {};
  Object.keys(engines)
    .filter(engKey => engKey !== "gemini.search" && engKey !== "openrouter.search")
    .forEach(engKey => {
      const lbl = document.createElement("label");
      lbl.className = "switch chip" + (engines[engKey] ? " active" : "");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = Boolean(engines[engKey]);
      chk.onchange = () => {
        mp.searchEngines[engKey] = chk.checked;
        ctx.saveSection("metadataPower", true);
      };
      lbl.append(chk, document.createTextNode(engKey));
      seRow.appendChild(lbl);
    });
  aiBox.appendChild(seRow);

  aiBox.appendChild(
    ctx.ui.makeSwitch("Enable AI Natural-Language Search", Boolean(mp.aiSearchEnabled), (v) => {
      mp.aiSearchEnabled = v;
      ctx.saveSection("metadataPower", true);
    })
  );
  if (mp.aiSearchEnabled) {
    const aiCfg = document.createElement("div");
    aiCfg.style.display = "grid";
    aiCfg.style.gridTemplateColumns = "1fr 1fr";
    aiCfg.style.gap = "8px";
    aiCfg.style.marginTop = "10px";
    const provSel = document.createElement("select");
    [["gemini", "Google Gemini"], ["openrouter", "OpenRouter"]].forEach(([v, txt]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = txt;
      if ((mp.aiSearchProvider || "gemini") === v) o.selected = true;
      provSel.appendChild(o);
    });
    provSel.onchange = () => {
      mp.aiSearchProvider = provSel.value;
      ctx.saveSection("metadataPower", true);
    };
    const keyName = (mp.aiSearchProvider || "gemini") === "openrouter" ? "SECRET_OPENROUTER_API_KEY" : "SECRET_GEMINI_API_KEY";
    const keyIn = document.createElement("input");
    keyIn.type = "password";
    keyIn.placeholder = ctx.isEnvKeyReady(keyName) ? `${keyName} saved` : `Paste ${keyName}…`;
    keyIn.value = ctx.pendingEnvEdits[keyName] || "";
    keyIn.onchange = () => {
      ctx.setPendingEnv(keyName, keyIn.value);
      ctx.saveChanges(true);
    };
    aiCfg.append(provSel, keyIn);
    aiBox.appendChild(aiCfg);
  }
  aiDrawer.appendChild(aiBox);

  card.append(posterBox, aiDrawer);

  // Catalog Overrides Table (collapsed by default)
  const cats = Array.isArray(mp.catalogs) ? mp.catalogs : [];
  if (cats.length) {
    const catDrawer = document.createElement("details");
    catDrawer.className = "adv-drawer";
    catDrawer.innerHTML = `
      <summary>
        <span class="adv-drawer-title">Advanced: Catalog Overrides</span>
        <span class="pill">${cats.length} catalogs</span>
      </summary>
    `;
    const catBox = document.createElement("div");
    catBox.className = "adv-drawer-body";
    const catHead = document.createElement("div");
    catHead.className = "row-between";
    catHead.style.marginBottom = "10px";
    catHead.style.flexWrap = "wrap";
    catHead.innerHTML = `<span style="font-size:12px;color:var(--muted)">Toggle built-in catalogs or customize titles not locked to a Home collection recipe.</span>`;

    const searchIn = document.createElement("input");
    searchIn.type = "text";
    searchIn.style.maxWidth = "280px";
    searchIn.placeholder = "Filter catalogs by name, id, or source…";
    searchIn.value = catalogOverrideFilter;
    catHead.appendChild(searchIn);
    catBox.appendChild(catHead);

    const tableWrap = document.createElement("div");
    tableWrap.className = "data-table-wrap";
    const renderRows = () => {
      const q = catalogOverrideFilter.trim().toLowerCase();
      const filtered = q
        ? cats.filter(c =>
            String(c.name || "").toLowerCase().includes(q) ||
            String(c.id || "").toLowerCase().includes(q) ||
            String(c.source || "").toLowerCase().includes(q)
          )
        : cats;
      const tbl = document.createElement("table");
      tbl.className = "data-table";
      tbl.innerHTML = `
        <thead>
          <tr>
            <th>Catalog Name</th>
            <th>ID &amp; Type</th>
            <th>Source</th>
            <th>Enabled</th>
            <th>Show in Home</th>
          </tr>
        </thead>
      `;
      const tbody = document.createElement("tbody");
      filtered.slice(0, 100).forEach(cat => {
        const tr = document.createElement("tr");
        const ovKey = `${cat.id}::${cat.type}`;

        const tdName = document.createElement("td");
        const nameIn = document.createElement("input");
        nameIn.type = "text";
        nameIn.value = cat.name || cat.id;
        nameIn.style.padding = "4px 8px";
        nameIn.style.fontSize = "12px";
        if (cat.hasRecipeDefinition) {
          nameIn.disabled = true;
          nameIn.title = "Title is defined by a library recipe in your Home collections";
        } else {
          nameIn.onchange = () => {
            cat.name = nameIn.value.trim() || cat.id;
            mp.catalogOverrides[ovKey] = {
              id: cat.id,
              type: cat.type,
              name: cat.name,
              enabled: Boolean(cat.enabled),
              showInHome: Boolean(cat.showInHome),
            };
            ctx.saveSection("metadataPower", true);
          };
        }
        tdName.appendChild(nameIn);

        const tdId = document.createElement("td");
        tdId.innerHTML = `<code>${escapeHtml(cat.id)}</code> <span class="pill">${escapeHtml(cat.type)}</span>`;

        const tdSrc = document.createElement("td");
        tdSrc.innerHTML = `${escapeHtml(cat.source || "aiometadata")}` +
          (cat.managedByCollection ? ` <span class="pill" title="Controlled by Home shelves on the Home tab">Collection</span>` : "");

        const tdEn = document.createElement("td");
        const enChk = document.createElement("input");
        enChk.type = "checkbox";
        enChk.checked = Boolean(cat.enabled);
        if (cat.managedByCollection) {
          enChk.disabled = true;
          enChk.title = "Managed by a Home collection — edit shelves in the Home tab";
        } else {
          enChk.onchange = () => {
            cat.enabled = enChk.checked;
            mp.catalogOverrides[ovKey] = {
              id: cat.id,
              type: cat.type,
              name: cat.name,
              enabled: Boolean(cat.enabled),
              showInHome: Boolean(cat.showInHome),
            };
            ctx.saveSection("metadataPower", true);
          };
        }
        tdEn.appendChild(enChk);

        const tdHome = document.createElement("td");
        const hmChk = document.createElement("input");
        hmChk.type = "checkbox";
        hmChk.checked = Boolean(cat.showInHome);
        if (cat.managedByCollection) {
          hmChk.disabled = true;
          hmChk.title = "Managed by a Home collection — edit shelves in the Home tab";
        } else {
          hmChk.onchange = () => {
            cat.showInHome = hmChk.checked;
            mp.catalogOverrides[ovKey] = {
              id: cat.id,
              type: cat.type,
              name: cat.name,
              enabled: Boolean(cat.enabled),
              showInHome: Boolean(cat.showInHome),
            };
            ctx.saveSection("metadataPower", true);
          };
        }
        tdHome.appendChild(hmChk);

        tr.append(tdName, tdId, tdSrc, tdEn, tdHome);
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      tableWrap.innerHTML = "";
      tableWrap.appendChild(tbl);
    };

    searchIn.oninput = () => {
      catalogOverrideFilter = searchIn.value;
      renderRows();
    };
    renderRows();
    catBox.appendChild(tableWrap);
    catDrawer.appendChild(catBox);
    card.appendChild(catDrawer);
  }

  return card;
}

// ---------------------------------------------------------------------------
// Upstream Instance Deep-Links
// ---------------------------------------------------------------------------
function renderUpstreamDeepLinksSection(ctx) {
  const { escapeHtml, icon } = ctx.ui;
  const t = ctx.state.tenant || {};
  const sUuid = t.aiostreamsUuid || "";
  const sUrl = t.aiostreamsConfigureUrl || "https://aiostreams.elfhosted.com/stremio/configure";
  const mUuid = t.aiometadataUuid || "";
  const mUrl = t.aiometadataConfigureUrl || "https://aiometadata.elfhosted.com/configure";

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `
    <div class="card-eyebrow">${icon("externalLink", 12)} Upstream Portals</div>
    <h2>Upstream Instance Editors &amp; OAuth Portals</h2>
    <p class="sub">Open your live AIOStreams or AIOMetadata Configure UI for one-time Trakt/Simkl OAuth or Torznab indexers, then click <strong>Pull</strong> in the top bar.</p>
  `;

  const grid = document.createElement("div");
  grid.className = "grid-equal";
  [
    ["AIOStreams Editor", sUuid, sUrl, "Custom SEL expressions, MediaFlow Proxy, or Torznab/Prowlarr indexers."],
    ["AIOMetadata Editor", mUuid, mUrl, "Authenticate Trakt / Simkl / AniList OAuth to generate your token ID."],
  ].forEach(([title, uuid, url, desc]) => {
    const box = document.createElement("div");
    box.className = "pack-card" + (uuid ? " on" : "");
    box.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(title)}</strong>
        <span class="pill ${uuid ? "ok" : "warn"}">${uuid ? `UUID ${escapeHtml(uuid.slice(0, 8))}…` : "Unprovisioned"}</span>
      </div>
      <div style="font-size:12px;color:var(--muted)">${escapeHtml(desc)}</div>
    `;
    const btns = document.createElement("div");
    btns.className = "row-wrap";
    if (uuid) {
      const cp = document.createElement("button");
      cp.className = "btn icon-btn";
      cp.innerHTML = `${icon("copy", 12)} <span>Copy UUID</span>`;
      cp.onclick = () => ctx.copyText(uuid, `${title} UUID`);
      btns.appendChild(cp);
    }
    const a = document.createElement("a");
    a.className = "btn accent-outline";
    a.href = url;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.innerHTML = `<span>Open ${escapeHtml(title)}</span> ${icon("externalLink", 12)}`;
    btns.appendChild(a);
    box.appendChild(btns);
    grid.appendChild(box);
  });

  card.appendChild(grid);
  return card;
}
