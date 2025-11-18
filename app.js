/*** STATE ***/
let timer = null;
let liveIdsByChannel = {};   // { channelId: [videoId, ...] }
let lastDiscoveryTime = 0;   // timestamp (ms)

/*** Utilities ***/
const nf = new Intl.NumberFormat("en-IN");
const fmt = n => nf.format(Number(n || 0));
const nowStr = () => new Date().toLocaleTimeString();

function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    el.style.display = "none";
  }, 4000);
}

async function apiGet(path, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  const merged = { ...params, key: YT_API_KEY };
  Object.entries(merged).forEach(([k, v]) => {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  });

  const res = await fetch(url.toString());
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status} ${res.statusText} – ${text}`);
  }
  const data = await res.json();
  if (data.error) {
    throw new Error(data.error.message || "API error");
  }
  return data;
}

/*** API helpers ***/

// EXPENSIVE: search.list – use only occasionally
async function fetchLiveVideoIds(channelId) {
  const data = await apiGet("search", {
    part: "id",
    channelId,
    eventType: "live",
    type: "video",
    maxResults: 10
  });
  const items = data.items || [];
  return items
    .map(it => it.id && it.id.videoId)
    .filter(Boolean);
}

// CHEAP: videos.list – can be called frequently
async function fetchVideoDetails(videoIds) {
  if (!videoIds.length) return [];
  const allItems = [];
  // YouTube videos.list limit = 50 ids per call
  for (let i = 0; i < videoIds.length; i += 50) {
    const chunk = videoIds.slice(i, i + 50);
    const data = await apiGet("videos", {
      part: "liveStreamingDetails,snippet",
      id: chunk.join(",")
    });
    allItems.push(...(data.items || []));
  }
  return allItems;
}

/*** Discovery vs Metrics ***/

// Discover which video IDs are currently live for each channel
async function discoverAllLives() {
  const errors = [];
  const mapping = {};

  for (const ch of CHANNELS) {
    try {
      const ids = await fetchLiveVideoIds(ch.id);
      mapping[ch.id] = ids;
    } catch (e) {
      errors.push(`${ch.label}: ${e.message || e}`);
      mapping[ch.id] = [];
    }
  }

  liveIdsByChannel = mapping;
  lastDiscoveryTime = Date.now();
  return { errors };
}

// Given known live IDs, fetch concurrent viewers and other details
async function fetchMetricsForKnownLives() {
  const perChannel = {};
  CHANNELS.forEach(ch => {
    perChannel[ch.id] = {
      channel: ch,
      rows: [],
      totalLives: 0,
      totalConcurrent: 0
    };
  });

  // flatten all known ids
  const allIds = Object.values(liveIdsByChannel)
    .flat()
    .filter(Boolean);

  if (!allIds.length) {
    // nothing live – return empty shell
    return { perChannel, errors: [] };
  }

  const details = await fetchVideoDetails(allIds);

  for (const it of details) {
    const l = it.liveStreamingDetails || {};
    const snippet = it.snippet || {};
    // ensure it's actually live (not ended)
    const isLive = l.actualStartTime && !l.actualEndTime;
    if (!isLive) continue;

    const channelId = snippet.channelId;
    if (!perChannel[channelId]) continue; // not one of our tracked channels

    const thumbs = snippet.thumbnails || {};
    const thumb = (thumbs.medium?.url || thumbs.high?.url || thumbs.default?.url || "")
      .replace(/^http:/, "https:");

    const row = {
      videoId: it.id,
      title: snippet.title || "(untitled)",
      concurrent: Number(l.concurrentViewers || 0),
      start: l.actualStartTime,
      thumb,
      url: `https://www.youtube.com/watch?v=${it.id}`
    };

    perChannel[channelId].rows.push(row);
  }

  CHANNELS.forEach(ch => {
    const data = perChannel[ch.id];
    data.rows.sort((a, b) => b.concurrent - a.concurrent);
    data.totalLives = data.rows.length;
    data.totalConcurrent = data.rows.reduce((sum, r) => sum + (r.concurrent || 0), 0);
  });

  return { perChannel, errors: [] };
}

/*** Rendering ***/

function render(perChannel) {
  const grid = document.getElementById("grid");
  if (!grid) return;

  grid.innerHTML = "";

  CHANNELS.forEach(ch => {
    const data = perChannel[ch.id] || {
      channel: ch,
      rows: [],
      totalLives: 0,
      totalConcurrent: 0
    };

    let rowsHtml = "";

    if (!data.rows.length) {
      rowsHtml = `<div class="empty">No live streams right now.</div>`;
    } else {
      rowsHtml = data.rows
        .map((row, idx) => {
          const started = row.start ? new Date(row.start) : null;
          const sinceStr = started ? `Since ${started.toLocaleTimeString()}` : "";
          return `
            <div class="row">
              <div class="sno">${idx + 1}</div>
              <div class="thumbWrap">
                <a href="${row.url}" target="_blank" rel="noopener noreferrer">
                  <img src="${row.thumb}" loading="lazy" alt="">
                </a>
              </div>
              <div class="titleCell">
                <div>${row.title}</div>
                <div class="muted">${sinceStr}</div>
              </div>
              <div class="views">${fmt(row.concurrent)}</div>
            </div>
          `;
        })
        .join("");
    }

    grid.innerHTML += `
      <div class="col">
        <div class="col-header">
          <div class="ch-name">${ch.label}</div>
          <div class="k">Lives • ${data.totalLives}</div>
          <div class="v">${fmt(data.totalConcurrent)} watching</div>
        </div>
        <div class="rows">
          ${rowsHtml}
        </div>
      </div>
    `;
  });
}

/*** Refresh loop ***/

function setAutoRefresh(on) {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (on) {
    timer = setInterval(() => refresh(), REFRESH_INTERVAL_MS);
  }
  localStorage.setItem("yt-auto", on ? "1" : "0");
}

async function refresh() {
  const quotaEl = document.getElementById("quotaStatus");
  if (quotaEl) quotaEl.textContent = "Fetching…";

  try {
    const now = Date.now();
    const needDiscovery =
      !lastDiscoveryTime ||
      (now - lastDiscoveryTime) > DISCOVERY_INTERVAL_MS ||
      Object.values(liveIdsByChannel).every(arr => !arr || !arr.length);

    const errors = [];

    if (needDiscovery) {
      const { errors: dErr } = await discoverAllLives();
      errors.push(...dErr);
    }

    const { perChannel, errors: mErr } = await fetchMetricsForKnownLives();
    errors.push(...mErr);

    render(perChannel);

    const lastUpdatedEl = document.getElementById("lastUpdated");
    if (lastUpdatedEl) {
      lastUpdatedEl.textContent = "Last updated " + nowStr();
    }

    if (errors.length) {
      const msg = errors.join(" | ");
      if (quotaEl) quotaEl.textContent = "Issues: " + msg;
      toast(msg);
    } else {
      if (quotaEl) quotaEl.textContent = "OK";
    }
  } catch (e) {
    const msg = "Fetch failed: " + (e.message || e);
    toast(msg);
    const quotaEl2 = document.getElementById("quotaStatus");
    if (quotaEl2) quotaEl2.textContent = "Fetch error";
  }
}

/*** Bootstrapping ***/
const autoEl = document.getElementById("autoToggle");
if (autoEl) {
  autoEl.addEventListener("change", e => setAutoRefresh(e.target.checked));
}

(function init() {
  const saved = localStorage.getItem("yt-auto");
  if (autoEl) {
    autoEl.checked = saved ? saved === "1" : AUTO_REFRESH_DEFAULT;
    setAutoRefresh(autoEl.checked);
  }
  refresh(); // initial fetch
})();