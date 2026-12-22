import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getDatabase, ref, onValue, set } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyAWy2xob6HveeK-jt4zIO8t5B9_k48Vvhg",
  authDomain: "smartpjuiot.firebaseapp.com",
  databaseURL: "https://smartpjuiot-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "smartpjuiot",
  storageBucket: "smartpjuiot.firebasestorage.app",
  messagingSenderId: "713928225011",
  appId: "1:713928225011:web:ef0a92bc9de2882fbb0786"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

const OFFLINE_MS = 15000;
const MAX_LOGS = 6;
const $ = (id) => document.getElementById(id);

const NET_META = {
  LAN:  { label: "LAN W5500",   pill: "pill-lan",  badge: "bg-success", card: "is-active",      mini: "mb-active" },
  WIFI: { label: "WiFi",        pill: "pill-wifi", badge: "bg-info",    card: "is-active-wifi", mini: "mb-wifi" },
  GSM:  { label: "GSM SIM800L", pill: "pill-gsm",  badge: "bg-warning", card: "is-active-gsm",  mini: "mb-gsm" }
};

let unsub = null, beatTimer = null, loaded = false, lastSeq = null, lastBeat = 0;
let prevOnline = null, prevNet = null, prevNote = null, logs = [];
let state = { control: {}, telemetry: {}, status: {} };

// ================= HELPER =================
const setBadge = (id, text, cls) => { const e = $(id); e.textContent = text; e.className = `status-badge ${cls}`; };
const setMini  = (id, text, cls) => { const e = $(id); e.textContent = text; e.className = `mini-badge ${cls}`; };
const isOnline = () => loaded && lastBeat > 0 && (Date.now() - lastBeat) <= OFFLINE_MS;

function formatDuration(sec) {
  if (typeof sec !== "number" || sec < 0 || Number.isNaN(sec)) return "-";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h > 0 ? `${h}j ${m}m ${s}d` : m > 0 ? `${m}m ${s}d` : `${s}d`;
}

function formatAgo(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec <= 2) return "Baru saja";
  if (sec < 60) return `${sec} dtk lalu`;
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m} mnt ${sec % 60} dtk lalu` : `${Math.floor(m / 60)} jam ${m % 60} mnt lalu`;
}

function describeRssi(rssi) {
  if (typeof rssi !== "number" || rssi === 0) return "-";
  const lvl = rssi >= -55 ? "Sangat Kuat" : rssi >= -70 ? "Baik" : rssi >= -82 ? "Cukup" : "Lemah";
  return `${rssi} dBm (${lvl})`;
}

function renderLogs() {
  const list = $("conn-log-list");
  list.innerHTML = "";
  if (!logs.length) {
    const li = document.createElement("li");
    li.className = "log-empty";
    li.textContent = "Belum ada aktivitas koneksi tercatat.";
    return list.appendChild(li);
  }
  logs.forEach(({ time, message, type }) => {
    const li = document.createElement("li");
    if (type !== "info") li.className = `log-${type}`;
    const msg = document.createElement("span");
    msg.textContent = message;
    const t = document.createElement("span");
    t.className = "log-time";
    t.textContent = time;
    li.append(msg, t);
    list.appendChild(li);
  });
}

function pushLog(message, type = "info") {
  const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  logs.unshift({ time, message, type });
  if (logs.length > MAX_LOGS) logs.pop();
  renderLogs();
}

// ================= AUTH =================
$("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  signInWithEmailAndPassword(auth, $("login-email").value, $("login-password").value)
    .then(() => { $("login-error").textContent = ""; })
    .catch(() => { $("login-error").textContent = "Login gagal: Email atau Password salah!"; });
});

$("logout-btn").addEventListener("click", () => signOut(auth));

function cleanup() {
  if (unsub) { unsub(); unsub = null; }
  if (beatTimer) { clearInterval(beatTimer); beatTimer = null; }
  loaded = false; lastSeq = null; lastBeat = 0;
  prevOnline = prevNet = prevNote = null;
  logs = [];
  renderLogs();
}

onAuthStateChanged(auth, (user) => {
  $("login-screen").classList.toggle("hidden", !!user);
  $("dashboard-screen").classList.toggle("hidden", !user);
  user ? startListener() : cleanup();
});

// ================= REAL-TIME LISTENER =================
function startListener() {
  cleanup();
  unsub = onValue(ref(db, "PJU_001"), (snap) => {
    const data = snap.val();
    if (!data) return;

    const control = data.control || {};
    const telemetry = data.telemetry || {};
    const status = data.status || {};

    if (!loaded) {
      loaded = true;
      lastSeq = status.seq;
      lastBeat = typeof status.last_seen === "number" ? Math.min(Date.now(), status.last_seen) : Date.now();
    } else if (status.seq === undefined || status.seq !== lastSeq) {
      lastSeq = status.seq;
      lastBeat = Date.now();
    }

    state = { control, telemetry, status };

    if (status.note && status.note !== prevNote) {
      const lower = status.note.toLowerCase();
      pushLog(status.note, lower.includes("failover") || lower.includes("reset") ? "warn" : "info");
      prevNote = status.note;
    }

    render();
  });

  beatTimer = setInterval(() => {
    if (!loaded) return;
    if (lastBeat > 0) $("diag-last-seen").textContent = formatAgo(Date.now() - lastBeat);
    if (isOnline() !== prevOnline) render();
  }, 1000);
}

// ================= RENDER =================
function render() {
  const { control, telemetry, status } = state;
  const online = isOnline();
  const active = online ? (status.network || "UNKNOWN") : "OFFLINE";
  const meta = NET_META[active];

  // Log perubahan Online / Offline / Pergantian jaringan
  if (prevOnline === null) {
    pushLog(online ? `Terhubung melalui ${meta?.label || active}` : "ESP32 belum merespons (Offline)", online ? "info" : "danger");
  } else if (online !== prevOnline) {
    pushLog(online ? `Perangkat kembali ONLINE via ${meta?.label || active}` : "Koneksi ke ESP32 terputus (>15 dtk)", online ? "info" : "danger");
  } else if (online && active !== prevNet) {
    pushLog(`Jalur berpindah: ${prevNet} -> ${active}`, "warn");
  }
  prevOnline = online;
  prevNet = active;

  // Telemetri
  $("val-lux").textContent     = telemetry.lux     !== undefined ? Number(telemetry.lux).toFixed(1)     : "0.0";
  $("val-voltage").textContent = telemetry.voltage !== undefined ? Number(telemetry.voltage).toFixed(1) : "0.0";
  $("val-current").textContent = telemetry.current !== undefined ? Number(telemetry.current).toFixed(2) : "0.00";
  $("val-power").textContent   = telemetry.power   !== undefined ? Number(telemetry.power).toFixed(1)   : "0.0";

  // Header & Banner Offline
  $("offline-banner").classList.toggle("hidden", online);
  if (!online) {
    $("header-net-pill").className = "net-pill pill-offline";
    $("header-net-text").textContent = "OFFLINE • Tidak Ada Respons";
    setBadge("net-active-label", "OFFLINE", "bg-danger");
  } else {
    $("header-net-pill").className = `net-pill ${meta?.pill || "pill-waiting"}`;
    $("header-net-text").textContent = meta ? `ONLINE • ${meta.label}` : "ONLINE";
    setBadge("net-active-label", meta?.label || "AKTIF", meta?.badge || "bg-secondary");
  }

  // 3 Jalur Jaringan
  ["LAN", "WIFI", "GSM"].forEach((key) => {
    const id = key.toLowerCase();
    const card = $(`net-card-${id}`);
    card.className = "net-channel";

    if (online && active === key) {
      card.classList.add(NET_META[key].card);
      setMini(`net-status-${id}`, "AKTIF", NET_META[key].mini);
    } else if (key === "LAN" && online && status.lan_link) {
      card.classList.add("is-warning");
      setMini("net-status-lan", "Kabel Masuk (Tanpa IP)", "mb-warn");
    } else if (key === "LAN") {
      setMini("net-status-lan", online ? "Terputus" : "Offline", online ? "mb-danger" : "mb-muted");
    } else if (key === "WIFI") {
      setMini("net-status-wifi", online ? "Siaga (Cadangan)" : "Offline", "mb-muted");
    } else {
      setMini("net-status-gsm", "Belum Aktif", "mb-muted");
    }
  });

  // Diagnostik
  $("diag-ip").textContent = online && status.ip ? status.ip : "-";
  $("diag-rssi").textContent = !online ? "-" : active === "LAN" ? "Kabel Stabil (Full)" : active === "WIFI" ? describeRssi(status.rssi) : "-";
  $("diag-uptime").textContent = status.uptime !== undefined ? formatDuration(status.uptime) : "-";
  $("diag-last-seen").textContent = lastBeat > 0 ? formatAgo(Date.now() - lastBeat) : "-";
  $("diag-note").textContent = status.note || (online ? "Sinkronisasi aktif" : "Tidak ada data baru");

  // Relay & Kesehatan Lampu (guard transisi)
  const isTransition = online && control.mode === "manual" &&
    control.manual_state !== undefined && telemetry.relay_status !== undefined &&
    control.manual_state !== telemetry.relay_status;
  const isOn = telemetry.relay_status === "ON";

  if (!online) {
    setBadge("badge-relay", telemetry.relay_status ? `${telemetry.relay_status} (Data Lama)` : "OFF", "bg-secondary");
    setBadge("badge-health", "Menunggu Data", "bg-secondary");
    $("alert-banner").classList.add("hidden");
  } else if (isTransition) {
    setBadge("badge-relay", control.manual_state === "ON" ? "Menyalakan..." : "Mematikan...", "bg-warning");
    setBadge("badge-health", "Memeriksa...", "bg-warning");
    $("alert-banner").classList.add("hidden");
  } else {
    setBadge("badge-relay", isOn ? "ON" : "OFF", isOn ? "bg-success" : "bg-secondary");
    const broken = isOn && telemetry.health === "BROKEN_LAMP";
    const checking = isOn && telemetry.health === "CHECKING";
    setBadge("badge-health", broken ? "Lampu Rusak / Putus" : checking ? "Memeriksa..." : "NORMAL",
             broken ? "bg-danger" : checking ? "bg-warning" : "bg-success");
    $("alert-banner").classList.toggle("hidden", !broken);
  }

  // Tombol Kontrol
  const isAuto = control.mode === "auto";
  $("btn-mode-auto").className   = isAuto ? "btn btn-mode btn-active" : "btn btn-mode";
  $("btn-mode-manual").className = isAuto ? "btn btn-mode" : "btn btn-mode btn-active";
  $("manual-control-section").classList.toggle("manual-dimmed", isAuto);
  $("manual-hint").textContent = isAuto ? "Mode otomatis aktif" : "Kontrol aktif";
  $("btn-lamp-on").className  = control.manual_state === "ON"  ? "btn btn-switch btn-on btn-selected"  : "btn btn-switch btn-on";
  $("btn-lamp-off").className = control.manual_state === "OFF" ? "btn btn-switch btn-off btn-selected" : "btn btn-switch btn-off";
}

// ================= KONTROL FIREBASE =================
const bindControl = (id, key, val) => $(id).addEventListener("click", () => set(ref(db, `PJU_001/control/${key}`), val));
bindControl("btn-mode-auto", "mode", "auto");
bindControl("btn-mode-manual", "mode", "manual");
bindControl("btn-lamp-on", "manual_state", "ON");
bindControl("btn-lamp-off", "manual_state", "OFF");