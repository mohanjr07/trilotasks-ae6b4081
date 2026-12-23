// Trilo Task Flow service worker: makes the site installable as a phone app.
// Always loads fresh from the network so every update you push shows up right away.
// Only if the phone is offline does it fall back to the last saved copy of the app shell.
const CACHE = "taskflow-shell-v3";
const ASSETS = "taskflow-assets-v3";   // hashed JS/CSS files never change, so keep them on the phone (v3: clears any bad copies)

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/sb/")) return; // never touch data/API calls
  if (url.pathname.startsWith("/download/") || /\.(apk|json)$/.test(url.pathname)) return; // app downloads go straight to the network
  // app code (/assets/index-abc123.js …): served from the phone after the first load
  if (url.pathname.includes("/assets/") && /-[A-Za-z0-9_-]{6,}\.(js|css|woff2?|png|svg|jpg)$/.test(url.pathname)) {
    // If the browser's own cache holds the site's HTML page in place of this file (it happens when a file
    // was asked for while a new version was still being published), fetch it again straight from the
    // server. Never hand the HTML page to the app as code — that is what crashed pages with
    // "Cannot read properties of undefined (reading 'default')".
    const isHtml = (res) => (res.headers.get("content-type") || "").includes("text/html");
    e.respondWith(
      caches.open(ASSETS).then((c) => c.match(req).then(async (hit) => {
        if (hit && !isHtml(hit)) return hit;
        let res = await fetch(req);
        if (!res.ok || isHtml(res)) res = await fetch(req, { cache: "reload" });   // skip the browser cache
        if (res.ok && !isHtml(res)) { c.put(req, res.clone()); return res; }
        return new Response("Missing app file: " + url.pathname, { status: 404, headers: { "content-type": "text/plain" } });
      }))
    );
    return;
  }
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then((res) => {
        // keep the app shell for offline use — but not standalone pages like /privacy.html
        if (!/\.html$/.test(url.pathname) && res.ok && (res.headers.get("content-type") || "").includes("text/html")) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/", copy));
        }
        return res;
      }).catch(() => caches.match("/"))
    );
  }
});
