/*** STATE ***/
let timer = null;
let liveIdsByChannel = {};
let lastDiscoveryTime = 0;

/*** Utilities ***/
const nf = new Intl.NumberFormat("en-IN");
const fmt = n => nf.format(Number(n || 0));
const nowStr = () => new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

function toast(msg, type = 'info') {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${type}`;
  el.style.display = "block";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.style.display = "none", 4000);
}

async function apiGet(path, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  Object.entries({ ...params, key: YT_API_KEY }).forEach(([k, v]) => {
    if (v != null) url.searchParams.set(k, String(v));
  });

  const res = await fetch(url.toString());
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    console.error('API Error:', errorData);
    throw new Error(`HTTP ${res.status}: ${errorData.error?.message || 'Unknown error'}`);
  }
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || "API error");
  return data;
}

async function fetchLiveVideoIds(channelId) {
  const data = await apiGet("search", {
    part: "id",
    channelId,
    eventType: "live",
    type: "video",
    maxResults: 10
  });
  return (data.items || []).map(it => it.id?.videoId).filter(Boolean);
}

async function fetchVideoDetails(videoIds) {
  if (!videoIds.length) return [];
  const allItems = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const data = await apiGet("videos", {
      part: "liveStreamingDetails,snippet",
      id: videoIds.slice(i, i + 50).join(",")
    });
    allItems.push(...(data.items || []));
  }
  return allItems;
}

async function discoverAllLives() {
  const errors = [];
  const mapping = {};

  for (const ch of CHANNELS) {
    try {
      mapping[ch.id] = await fetchLiveVideoIds(ch.id);
    } catch (e) {
      errors.push(`${ch.label}: ${e.message || e}`);
      mapping[ch.id] = [];
    }
  }

  liveIdsByChannel = mapping;
  lastDiscoveryTime = Date.now();
  return { errors };
}

async function fetchMetricsForKnownLives() {
  const perChannel = {};
  CHANNELS.forEach(ch => {
    perChannel[ch.id] = { channel: ch, rows: [], totalLives: 0, totalConcurrent: 0 };
  });

  const allIds = Object.values(liveIdsByChannel).flat().filter(Boolean);
  if (!allIds.length) return { perChannel, errors: [] };

  const details = await fetchVideoDetails(allIds);

  for (const it of details) {
    const l = it.liveStreamingDetails || {};
    const snippet = it.snippet || {};
    const isLive = l.actualStartTime && !l.actualEndTime;
    if (!isLive || !perChannel[snippet.channelId]) continue;

    const thumbs = snippet.thumbnails || {};
    const thumb = (thumbs.medium?.url || thumbs.high?.url || thumbs.default?.url || "")
      .replace(/^http:/, "https:");

    perChannel[snippet.channelId].rows.push({
      videoId: it.id,
      title: snippet.title || "(untitled)",
      concurrent: Number(l.concurrentViewers || 0),
      start: l.actualStartTime,
      thumb,
      url: `https://www.youtube.com/watch?v=${it.id}`
    });
  }

  CHANNELS.forEach(ch => {
    const data = perChannel[ch.id];
    data.rows.sort((a, b) => b.concurrent - a.concurrent);
    data.totalLives = data.rows.length;
    data.totalConcurrent = data.rows.reduce((sum, r) => sum + r.concurrent, 0);
  });

  return { perChannel, errors: [] };
}

function showSkeletons() {
  const grid = document.getElementById("grid");
  if (!grid) return;

  grid.innerHTML = CHANNELS.map(ch => `
    <div class="col">
      <div class="col-header">
        <div class="ch-name skeleton-text" style="width: 150px; height: 24px;"></div>
        <div class="ch-stats">
          <div class="skeleton-text" style="width: 80px; height: 20px;"></div>
          <div class="skeleton-text" style="width: 100px; height: 20px;"></div>
        </div>
      </div>
      <div class="rows">
        ${[1, 2, 3].map(() => `
          <div class="row">
            <div class="sno skeleton-text" style="width: 20px;"></div>
            <div class="thumbWrap">
              <div class="skeleton-thumb"></div>
            </div>
            <div class="titleCell">
              <div class="skeleton-text" style="width: 100%; height: 18px; margin-bottom: 8px;"></div>
              <div class="skeleton-text" style="width: 60%; height: 14px;"></div>
            </div>
            <div class="views">
              <div class="skeleton-text" style="width: 60px; height: 20px;"></div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `).join('');
}

function render(perChannel) {
  const grid = document.getElementById("grid");
  if (!grid) return;

  grid.innerHTML = CHANNELS.map(ch => {
    const data = perChannel[ch.id] || { channel: ch, rows: [], totalLives: 0, totalConcurrent: 0 };
    
    const rowsHtml = !data.rows.length ? 
      `<div class="empty">
        <div class="empty-icon">📭</div>
        <div>No live streams at the moment</div>
      </div>` :
      data.rows.map((row, idx) => {
        const started = row.start ? new Date(row.start).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : "";
        return `
          <div class="row">
            <div class="sno">${idx + 1}</div>
            <div class="thumbWrap">
              <a href="${row.url}" target="_blank" rel="noopener">
                <img src="${row.thumb}" loading="lazy" alt="${row.title}">
              </a>
            </div>
            <div class="titleCell">
              <div class="video-title">${row.title}</div>
              <div class="video-meta">Started ${started}</div>
            </div>
            <div class="views">
              ${fmt(row.concurrent)}
              <span class="views-label">Watching</span>
            </div>
          </div>
        `;
      }).join("");

    const liveIndicator = data.totalLives > 0 ? 
      `<span class="live-badge"><span class="live-dot"></span>LIVE</span>` : '';

    return `
      <div class="col">
        <div class="col-header">
          <div class="ch-name">${ch.label} ${liveIndicator}</div>
          <div class="ch-stats">
            <div class="ch-stat"><strong>${data.totalLives}</strong> Streams</div>
            <div class="ch-stat"><strong>${fmt(data.totalConcurrent)}</strong> Viewers</div>
          </div>
        </div>
        <div class="rows">${rowsHtml}</div>
      </div>
    `;
  }).join('');
}

function setAutoRefresh(on) {
  if (timer) clearInterval(timer);
  timer = on ? setInterval(() => refresh(), REFRESH_INTERVAL_MS) : null;
}

async function refresh() {
  const btn = document.getElementById('refreshBtn');
  const quotaEl = document.getElementById("quotaStatus");
  
  if (btn) btn.textContent = "⏳ Fetching...";
  if (quotaEl) quotaEl.textContent = "Fetching data...";
  
  if (!document.getElementById("grid").querySelector('.col')) showSkeletons();

  try {
    const now = Date.now();
    const needDiscovery = !lastDiscoveryTime || 
      (now - lastDiscoveryTime) > DISCOVERY_INTERVAL_MS ||
      Object.values(liveIdsByChannel).every(arr => !arr?.length);

    const errors = [];
    if (needDiscovery) {
      const { errors: dErr } = await discoverAllLives();
      errors.push(...dErr);
    }

    const { perChannel, errors: mErr } = await fetchMetricsForKnownLives();
    errors.push(...mErr);

    render(perChannel);

    const lastUpdatedEl = document.getElementById("lastUpdated");
    if (lastUpdatedEl) lastUpdatedEl.textContent = `Updated ${nowStr()}`;

    if (errors.length) {
      const msg = errors.join(" | ");
      if (quotaEl) quotaEl.textContent = "⚠️ " + msg;
      toast(msg, 'error');
    } else {
      if (quotaEl) quotaEl.textContent = "✓ All systems operational";
      toast("Data refreshed successfully", 'success');
    }
  } catch (e) {
    toast("Error: " + (e.message || e), 'error');
    if (quotaEl) quotaEl.textContent = "❌ Fetch error";
  } finally {
    if (btn) btn.textContent = "🔄 Refresh Now";
  }
}

const autoEl = document.getElementById("autoToggle");
if (autoEl) {
  autoEl.addEventListener("change", e => setAutoRefresh(e.target.checked));
}

(function init() {
  if (autoEl) {
    autoEl.checked = AUTO_REFRESH_DEFAULT;
    setAutoRefresh(autoEl.checked);
  }
  showSkeletons();
  refresh();
})();