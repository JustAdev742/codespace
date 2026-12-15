"use strict";

const $ = (id) => document.getElementById(id);
const views = ["view-setup", "view-login", "view-nosetup", "view-dashboard"];
let lastId = 0;
let state = null;
let pollTimer = null;
let pendingImage = null;
let waBusy = false;

function show(view) {
  $("loading").hidden = true;
  for (const v of views) $(v).hidden = v !== view;
  $("pills").hidden = view !== "view-dashboard";
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json", "x-jovian": "1" } : { "x-jovian": "1" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const error = new Error(data.error || `Request failed (${res.status})`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function busy(button, task) {
  const label = button.textContent;
  button.disabled = true;
  try { return await task(); } finally { button.disabled = false; button.textContent = label; }
}

function fillTimeZones() {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let zones = [];
  try { zones = Intl.supportedValuesOf("timeZone"); } catch { zones = [here, "UTC"]; }
  if (!zones.includes(here)) zones.unshift(here);
  for (const select of document.querySelectorAll(".tz-select")) {
    select.replaceChildren(...zones.map((z) => new Option(z.replaceAll("_", " "), z)));
    select.value = here;
  }
}

/* ---------- WhatsApp-style formatting, on escaped text ---------- */
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function formatWhatsApp(text) {
  let h = escapeHtml(text);
  h = h.replace(/```([\s\S]+?)```/g, "<code>$1</code>");
  const edge = "(?=$|[\\s).,!?:;'])";
  h = h.replace(new RegExp(`(^|[\\s(])\\*([^*\\n]+)\\*${edge}`, "gm"), "$1<strong>$2</strong>");
  h = h.replace(new RegExp(`(^|[\\s(])_([^_\\n]+)_${edge}`, "gm"), "$1<em>$2</em>");
  h = h.replace(new RegExp(`(^|[\\s(])~([^~\\n]+)~${edge}`, "gm"), "$1<s>$2</s>");
  h = h.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,!?)]/g, (url) => `<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
  return h;
}

/* ---------- chat ---------- */
const WHO = { you: "You", claude: "Claude", agent: "Jovian Games Informational Agent" };

function addMessage(m) {
  $("empty").hidden = true;
  const wrap = document.createElement("div");
  wrap.className = `msg ${m.from}`;
  const who = document.createElement("div");
  who.className = "who";
  const time = new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  who.textContent = `${WHO[m.from] || m.from} · ${time}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (m.image) {
    const img = document.createElement("img");
    img.src = m.image;
    img.alt = "Picture";
    bubble.append(img);
  } else if (m.hadImage) {
    const note = document.createElement("div");
    note.className = "hint";
    note.textContent = "[picture]";
    bubble.append(note);
  }
  const text = document.createElement("div");
  text.innerHTML = m.from === "agent" ? formatWhatsApp(m.text) : escapeHtml(m.text);
  bubble.append(text);
  wrap.append(who, bubble);
  $("messages").append(wrap);
}

function scrollChat() {
  const box = $("messages");
  box.scrollTop = box.scrollHeight;
}

function setTyping(on) {
  let el = $("typing");
  if (on && !el) {
    el = document.createElement("p");
    el.id = "typing";
    el.className = "typing";
    el.textContent = "The agent is writing";
    $("messages").append(el);
    scrollChat();
  } else if (!on && el) {
    el.remove();
  }
}

async function say(text, image) {
  const send = $("chat-send");
  send.disabled = true;
  setTyping(true);
  try {
    await api("POST", "/api/chat", { text, image });
  } catch (error) {
    addMessage({ from: "agent", text: `⚠️ ${error.message}`, at: new Date().toISOString() });
  } finally {
    send.disabled = false;
    await refresh();
    setTyping(false);
    scrollChat();
  }
}

/* ---------- state ---------- */
function setCard(id, done, label) {
  const card = $(id);
  card.classList.toggle("done", done);
  card.classList.toggle("todo", !done);
  card.querySelector(".state").textContent = label;
}

function render(s) {
  state = s;
  // Claude key
  const keyOk = s.claude.source !== "none";
  setCard("card-claude", keyOk, keyOk ? `Connected ${s.claude.hint}` : "Needs a key");
  $("claude-detail").textContent =
    s.claude.source === "website" ? `Using the key saved here (${s.claude.hint}) with ${s.claude.model}. Paste a new one to replace it.`
    : s.claude.source === "environment" ? `Using ANTHROPIC_API_KEY from the server (${s.claude.hint}). A key pasted here takes priority.`
    : "The agent needs a Claude API key to write announcements.";
  $("key-remove").hidden = s.claude.source !== "website";
  $("pill-claude").className = `pill ${keyOk ? "ok" : "bad"}`;
  $("pill-claude").textContent = keyOk ? "Claude ready" : "Claude: no key";

  // WhatsApp
  const wa = s.whatsapp;
  const waOk = wa.state === "connected";
  const waLabel = {
    connected: `Linked ${wa.account || ""}`, not_linked: "Not linked", waiting_for_scan: "Waiting for scan",
    waiting_for_code: "Waiting for code", starting: "Connecting…", reconnecting: "Reconnecting…", stopped: "Stopped",
  }[wa.state] || wa.state;
  setCard("card-wa", waOk, waLabel);
  $("pill-wa").className = `pill ${waOk ? "ok" : wa.state === "stopped" || wa.state === "not_linked" ? "bad" : "warn"}`;
  $("pill-wa").textContent = waOk ? "WhatsApp linked" : `WhatsApp: ${waLabel.toLowerCase()}`;
  const pane = ["starting", "reconnecting"].includes(wa.state) ? "busy" : wa.state;
  for (const el of $("wa-body").querySelectorAll("[data-wa]")) el.hidden = el.dataset.wa !== pane;
  $("wa-note").textContent = wa.note || "";
  $("wa-stopped-note").textContent = wa.note || "";
  $("wa-busy").textContent = wa.state === "reconnecting" ? `Reconnecting to WhatsApp… ${wa.note || ""}` : "Connecting to WhatsApp…";
  if (wa.qrImage && $("wa-qr-img").src !== wa.qrImage) $("wa-qr-img").src = wa.qrImage;
  if (wa.pairingCode) $("wa-code").textContent = wa.pairingCode.replace(/^(.{4})(.{4})$/, "$1-$2");
  $("wa-account").textContent = wa.account || "";
  if (wa.state === "waiting_for_scan" || wa.state === "waiting_for_code") $("card-wa").open = true;

  // Group
  setCard("card-group", Boolean(s.group), s.group ? s.group.name : "Not chosen");
  $("group-detail").textContent = s.group
    ? `Announcements go to “${s.group.name}”.`
    : waOk ? "Pick the group the agent posts in. Add the agent's number to the group first (as an admin if only admins can post)." : "Link WhatsApp first, then choose the group.";
  $("group-load").hidden = !waOk;
  if (!waOk) $("group-form").hidden = true;

  // Connector
  $("connector-url").value = s.connectorUrl;
  $("connector-cmd").textContent = `claude mcp add --transport http jovian ${s.connectorUrl}`;

  // Settings (don't overwrite while the user is editing)
  const form = $("settings-form");
  if (!form.contains(document.activeElement)) {
    if ([...form.timezone.options].every((o) => o.value !== s.settings.timezone)) form.timezone.add(new Option(s.settings.timezone, s.settings.timezone));
    form.timezone.value = s.settings.timezone;
    form.adminNumbers.value = s.settings.adminNumbers.map((n) => `+${n}`).join("\n");
    form.autoPublish.checked = s.settings.autoPublish;
  }

  // Chat
  let added = false;
  for (const m of s.messages) {
    if (m.id > lastId) { addMessage(m); lastId = m.id; added = true; }
  }
  if (added) scrollChat();
}

async function refresh() {
  try {
    render(await api("GET", `/api/state?after=${lastId}`));
  } catch (error) {
    if (error.status === 401) { stopPolling(); show(error.data.setupDone ? "view-login" : "view-nosetup"); }
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, 2500);
}
function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

async function openDashboard() {
  show("view-dashboard");
  await refresh();
  if (!state) return;
  // Open the first step that still needs doing.
  const first = ["card-claude", "card-wa", "card-group"].find((id) => !$(id).classList.contains("done"));
  if (first) $(first).open = true;
  scrollChat();
  startPolling();
}

/* ---------- events ---------- */
function wire() {
  $("setup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    $("setup-error").textContent = "";
    if (f.password.value !== f.confirm.value) { $("setup-error").textContent = "The passwords don't match."; return; }
    const code = location.pathname.split("/")[2] || "";
    await busy(f.querySelector("button"), async () => {
      try {
        await api("POST", "/api/setup", { code, password: f.password.value, apiKey: f.apiKey.value, timezone: f.timezone.value });
        history.replaceState(null, "", "/");
        await openDashboard();
      } catch (error) {
        $("setup-error").textContent = error.message;
      }
    });
  });

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    $("login-error").textContent = "";
    await busy(f.querySelector("button"), async () => {
      try {
        await api("POST", "/api/login", { password: f.password.value });
        f.reset();
        await openDashboard();
      } catch (error) {
        $("login-error").textContent = error.message;
      }
    });
  });

  $("logout").addEventListener("click", async () => {
    await api("POST", "/api/logout", {});
    stopPolling();
    location.href = "/";
  });

  $("key-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    $("key-error").textContent = "";
    await busy(f.querySelector("button"), async () => {
      f.querySelector("button").textContent = "Testing…";
      try {
        await api("POST", "/api/key", { apiKey: f.apiKey.value });
        f.reset();
        await refresh();
        $("card-claude").open = false;
      } catch (error) {
        $("key-error").textContent = error.message;
      }
    });
  });

  $("key-remove").addEventListener("click", async () => {
    if (!confirm("Remove the saved Claude API key?")) return;
    await api("DELETE", "/api/key");
    await refresh();
  });

  const waAction = async (button, url, body) => {
    if (waBusy) return;
    waBusy = true;
    $("wa-error").textContent = "";
    await busy(button, async () => {
      try {
        await api("POST", url, body);
      } catch (error) {
        $("wa-error").textContent = error.message;
      } finally {
        waBusy = false;
        await refresh();
      }
    });
  };
  $("wa-qr").addEventListener("click", (e) => waAction(e.currentTarget, "/api/whatsapp/link", {}));
  $("wa-phone-toggle").addEventListener("click", () => {
    $("wa-phone-form").hidden = !$("wa-phone-form").hidden;
    if (!$("wa-phone-form").hidden) $("wa-phone").focus();
  });
  $("wa-phone-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const button = e.target.querySelector("button");
    button.textContent = "Asking WhatsApp…";
    waAction(button, "/api/whatsapp/link", { phone: $("wa-phone").value });
  });
  $("wa-reconnect").addEventListener("click", (e) => waAction(e.currentTarget, "/api/whatsapp/reconnect", {}));
  for (const id of ["wa-unlink", "wa-unlink-2"]) {
    $(id).addEventListener("click", (e) => {
      if (confirm("Unlink this WhatsApp number? The agent stops posting until you link one again.")) waAction(e.currentTarget, "/api/whatsapp/unlink", {});
    });
  }

  $("group-load").addEventListener("click", async (e) => {
    $("group-error").textContent = "";
    await busy(e.currentTarget, async () => {
      try {
        const { groups, current } = await api("GET", "/api/groups");
        const select = $("group-select");
        if (groups.length === 0) {
          $("group-error").textContent = "This number isn't in any groups yet. Add it to your announcement group, then try again.";
          return;
        }
        select.replaceChildren(...groups.map((g) => new Option(`${g.name} (${g.kind})${g.canPost ? "" : " · not admin, can't post"}`, g.jid)));
        if (current) select.value = current;
        $("group-form").hidden = false;
        select.focus();
      } catch (error) {
        $("group-error").textContent = error.message;
      }
    });
  });

  $("group-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("group-error").textContent = "";
    await busy(e.target.querySelector("button"), async () => {
      try {
        const { group } = await api("POST", "/api/group", { jid: $("group-select").value });
        $("group-form").hidden = true;
        if (!group.canPost) $("group-error").textContent = `Make the agent's number an admin of “${group.name}”, or its posts will fail.`;
        await refresh();
      } catch (error) {
        $("group-error").textContent = error.message;
      }
    });
  });

  $("connector-copy").addEventListener("click", async (e) => {
    const button = e.currentTarget;
    try {
      await navigator.clipboard.writeText($("connector-url").value);
    } catch {
      $("connector-url").select();
      document.execCommand("copy");
    }
    button.textContent = "Copied";
    setTimeout(() => { button.textContent = "Copy"; }, 1500);
  });

  $("connector-rotate").addEventListener("click", async () => {
    if (!confirm("Make a new connector link? Claude stops working with the old one until you paste the new link.")) return;
    await api("POST", "/api/connector/rotate", {});
    await refresh();
  });

  $("settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    $("settings-error").textContent = "";
    $("settings-saved").textContent = "";
    await busy(f.querySelector("button"), async () => {
      try {
        await api("POST", "/api/settings", { timezone: f.timezone.value, adminNumbers: f.adminNumbers.value, autoPublish: f.autoPublish.checked });
        $("settings-saved").textContent = "Saved";
        f.querySelector("button").focus();
        await refresh();
      } catch (error) {
        $("settings-error").textContent = error.message;
      }
    });
  });

  $("chat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text && !pendingImage) return;
    const image = pendingImage;
    input.value = "";
    clearImage();
    await say(text, image);
    input.focus();
  });
  $("chat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("chat-form").requestSubmit();
    }
  });
  $("chat-image").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { alert("That picture is over 8 MB. Pick a smaller one."); e.target.value = ""; return; }
    const reader = new FileReader();
    reader.onload = () => {
      pendingImage = { data: String(reader.result).split(",")[1], mimetype: file.type };
      $("attached").textContent = `📎 ${file.name} (add a caption, then Send)`;
      $("attached").hidden = false;
      $("chat-input").focus();
    };
    reader.readAsDataURL(file);
  });
  for (const button of document.querySelectorAll("[data-say]")) {
    button.addEventListener("click", () => {
      if (button.dataset.confirm && !confirm(button.dataset.confirm)) return;
      say(button.dataset.say);
    });
  }
}

function clearImage() {
  pendingImage = null;
  $("chat-image").value = "";
  $("attached").hidden = true;
}

async function boot() {
  fillTimeZones();
  wire();
  if (location.pathname.startsWith("/setup/")) {
    try {
      await api("GET", "/api/state");
      history.replaceState(null, "", "/");
      return openDashboard();
    } catch (error) {
      if (error.data?.setupDone) { history.replaceState(null, "", "/"); return show("view-login"); }
      return show("view-setup");
    }
  }
  try {
    await api("GET", "/api/state");
    await openDashboard();
  } catch (error) {
    show(error.data?.setupDone ? "view-login" : "view-nosetup");
  }
}

boot();
