/*** CONFIG ***/
// IMPORTANT: rotate & restrict your key to your host(s) + YouTube Data API v3 only.
const YT_API_KEY = "AIzaSyDbEj4CTczfwiTYilxfnExVcw5SN_qf6R4";  // <-- put your key here

// Your three channels
const CHANNELS = [
  { id: "UCCgLMMp4lv7fSD2sBz1Ai6Q", label: "OTV" },
  { id: "UCUK49UvmYWYLiB7_bZFuFZQ", label: "News18 Odia" },
  { id: "UC90RW5ZmBBqp4r2QIQxfACA", label: "Kanak News" },
];

// Auto-refresh behaviour
const AUTO_REFRESH_DEFAULT = false;

// How often to update metrics (videos.list) – 1–2 mins is safe
const REFRESH_INTERVAL_MS = 120_000;

// How often to re-discover which live videos exist (search.list – EXPENSIVE)
const DISCOVERY_INTERVAL_MS = 15 * 60_000; // 15 minutes