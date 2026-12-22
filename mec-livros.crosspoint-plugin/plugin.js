(function () {
  "use strict";

  var ORIGIN = "https://meclivros.mec.gov.br";
  var DEFAULT_PAGE_SIZE = 6;
  var TEXT_CONCURRENCY = 1;

  function node(tag, attrs, value) {
    var n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        n.setAttribute(k, attrs[k]);
      });
    }
    if (value !== undefined && value !== null) n.textContent = value;
    return n;
  }

  function b64EncodeStr(str) {
    return btoa(unescape(encodeURIComponent(str)));
  }

  function b64EncodeBytes(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function escapeXml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function sanitizeFilenamePart(str) {
    return String(str || "")
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function utf8Truncate(str, maxBytes) {
    var encoder = new TextEncoder();
    if (encoder.encode(str).length <= maxBytes) return str;
    var out = "";
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (encoder.encode(out + ch).length > maxBytes) break;
      out += ch;
    }
    return out.trim();
  }

  function buildBookFilename(title, author, isSample) {
    var t = sanitizeFilenamePart(title) || "Sem Titulo";
    var a = sanitizeFilenamePart(author) || "Autor Desconhecido";
    var suffix = isSample ? " (Amostra).epub" : ".epub";
    var base = t + " - " + a;
    var maxBaseBytes = 100 - new TextEncoder().encode(suffix).length;
    base = utf8Truncate(base, Math.max(20, maxBaseBytes));
    return base + suffix;
  }

  function normalizeAuthor(item) {
    if (!item) return "Autor Desconhecido";
    var nested = item.book || item.livro || item.work || null;
    var a = item.author || item.authors || item.bookAuthor || item.book_author || item.autor || item.autores || item.creator;
    if (!a && nested) a = nested.author || nested.authors || nested.autor || nested.autores || nested.creator;
    if (!a && item.metadata) a = item.metadata.author || item.metadata.authors;
    if (Array.isArray(a)) {
      var names = a.map(function (x) {
        if (typeof x === "string") return x;
        if (x && typeof x === "object") return x.name || x.fullName || x.title || "";
        return "";
      }).filter(Boolean);
      return names.length ? names.join(", ") : "Autor Desconhecido";
    }
    if (a && typeof a === "object") {
      return a.name || a.fullName || a.pt || "Autor Desconhecido";
    }
    return String(a || "Autor Desconhecido");
  }

  function normalizeTitle(item) {
    if (!item) return "Sem Titulo";
    var nested = item.book || item.livro || item.work || null;
    var t = item.title || item.bookTitle || item.book_title || item.titulo || item.name;
    if (!t && nested) t = nested.title || nested.titulo || nested.name;
    if (!t && item.metadata) t = item.metadata.title;
    if (t && typeof t === "object") {
      return t.pt || t["pt-BR"] || t.en || Object.values(t)[0] || "Sem Titulo";
    }
    return String(t || "Sem Titulo");
  }

  function getBookCover(item) {
    if (!item) return "";
    var nested = item.book || item.livro || item.work || null;
    var c = item.cover || item.coverUrl || item.cover_url || item.coverImage || item.cover_image ||
      item.coverPath || item.cover_path || item.thumbnailUrl || item.thumbnail_url || item.smallThumbnail ||
      item.imageUrl || item.image_url || item.thumbnail || item.thumb || item.image || item.img ||
      item.poster || item.capa || item.capaUrl || item.capa_url || "";
    if (!c && nested) c = getBookCover(nested);
    if (!c && item.metadata) {
      c = item.metadata.cover || item.metadata.coverUrl || item.metadata.cover_url || item.metadata.image || "";
    }
    if (!c && Array.isArray(item.images) && item.images.length) {
      c = item.images[0];
    } else if (!c && item.images && typeof item.images === "object") {
      c = item.images.cover || item.images.medium || item.images.small || item.images.large || "";
    }
    if (!c && Array.isArray(item.links)) {
      var covLink = item.links.find(function (l) {
        return l && (l.rel === "cover" || l.rel === "http://opds-spec.org/image" || l.rel === "http://opds-spec.org/image/thumbnail");
      });
      if (covLink) c = covLink.href || "";
    }
    if (c && typeof c === "object") c = c.url || c.href || c.src || c.path || "";
    c = String(c || "").trim();
    if (!c) {
      var scanObjs = [item, nested, item.metadata].filter(Boolean);
      for (var si = 0; si < scanObjs.length && !c; si++) {
        var obj = scanObjs[si];
        var keys = Object.keys(obj);
        for (var ki = 0; ki < keys.length; ki++) {
          var k = keys[ki];
          var val = obj[k];
          if (typeof val === "string" && val.length > 3 && val.length < 600) {
            if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(val) || (/cover|capa|thumb|imagem/i.test(k) && /^(\/|https?:)/i.test(val))) {
              c = val.trim();
              break;
            }
          }
        }
      }
    }
    if (!c) return "";
    if (/^https?:\/\//i.test(c) || c.indexOf("data:") === 0) return c;
    if (c.indexOf("/") === 0) return ORIGIN + c;
    return ORIGIN + "/" + c;
  }

  function getBookDescription(item) {
    if (!item) return "";
    return String(item.description || item.synopsis || item.summary || (item.metadata && item.metadata.description) || "").trim();
  }

  function isPublicDomainBook(book, manifest) {
    var sources = [book, manifest, manifest && manifest.metadata].filter(Boolean);
    for (var i = 0; i < sources.length; i++) {
      var s = sources[i];
      if (
        s.isPublicDomain === true ||
        s.publicDomain === true ||
        s.is_public_domain === true ||
        s.public_domain === true ||
        s.dominioPublico === true ||
        s.dominio_publico === true
      ) {
        return true;
      }
      var access = String(s.license || s.accessType || s.access_type || s.type || "").toLowerCase();
      if (access === "public_domain" || access === "public-domain" || access === "dominio_publico") {
        return true;
      }
    }
    return false;
  }

  function isDemoManifest(resp, manifest) {
    var sources = [resp, manifest, manifest && manifest.metadata].filter(Boolean);
    for (var i = 0; i < sources.length; i++) {
      var s = sources[i];
      if (s.is_demo === true || s.isDemo === true) return true;
      if (s.demo_max_progress !== undefined && s.demo_max_progress !== null) return true;
      if (s.demoMaxProgress !== undefined && s.demoMaxProgress !== null) return true;
    }
    return false;
  }

  function getRentalBookId(r) {
    if (!r) return "";
    return String(r.bookId || r.book_id || (r.book && r.book.id) || "");
  }

  function getRentalId(r) {
    if (!r) return "";
    return String(r.id || r.rentalId || r.rental_id || "");
  }

  function parseEpochSeconds(val) {
    if (!val) return null;
    if (typeof val === "number") {
      return val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
    }
    var ms = Date.parse(String(val));
    if (!isNaN(ms)) return Math.floor(ms / 1000);
    return null;
  }

  function getRentalExpiresSec(r) {
    if (!r) return null;
    var raw = r.expiresAt || r.expires_at || r.dueDate || r.due_date || r.endDate || r.end_date || r.returnDate || r.return_date;
    return parseEpochSeconds(raw);
  }

  function formatDatePtBr(epochSec) {
    if (!epochSec) return "prazo não informado";
    var d = new Date(epochSec * 1000);
    return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }

  function joinUrlPath(base, rel) {
    var clean = String(rel || "").replace(/^\/+/, "");
    var parts = clean.split("/").map(function (seg) {
      try {
        return encodeURIComponent(decodeURIComponent(seg));
      } catch (e) {
        return encodeURIComponent(seg);
      }
    });
    return base.replace(/\/+$/, "") + "/" + parts.join("/");
  }

  function normalizeZipPath(href) {
    var clean = String(href || "").split("#")[0].split("?")[0];
    try { clean = decodeURIComponent(clean); } catch (e) {}
    clean = clean.replace(/^\/+/, "");
    var parts = [];
    clean.split("/").forEach(function (seg) {
      if (!seg || seg === ".") return;
      if (seg === "..") {
        if (parts.length) parts.pop();
      } else {
        parts.push(seg);
      }
    });
    var joined = parts.join("/");
    if (!joined) return "OEBPS/item.bin";
    if (joined.indexOf("OEBPS/") === 0 || joined.indexOf("OPS/") === 0) return joined;
    return "OEBPS/" + joined;
  }

  function guessMimeType(href, fallback) {
    if (fallback) return fallback;
    var lower = String(href || "").toLowerCase().split("?")[0];
    if (lower.endsWith(".xhtml") || lower.endsWith(".html") || lower.endsWith(".htm")) return "application/xhtml+xml";
    if (lower.endsWith(".css")) return "text/css";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".gif")) return "image/gif";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".woff2")) return "font/woff2";
    if (lower.endsWith(".woff")) return "font/woff";
    if (lower.endsWith(".ttf")) return "font/ttf";
    if (lower.endsWith(".otf")) return "font/otf";
    if (lower.endsWith(".ncx")) return "application/x-dtbncx+xml";
    return "application/octet-stream";
  }

  function isFontEntry(zipPath, mime) {
    var p = String(zipPath || "").toLowerCase();
    var m = String(mime || "").toLowerCase();
    return /\.(ttf|otf|woff|woff2|eot)(\?|$)/.test(p) || m.indexOf("font") !== -1;
  }

  function isRasterImageMime(mime, zipPath) {
    var m = String(mime || "").toLowerCase();
    var p = String(zipPath || "").toLowerCase();
    return m === "image/jpeg" || m === "image/png" || m === "image/webp" || /\.(jpe?g|png|webp)$/.test(p);
  }

  function isXhtmlEntry(mime, zipPath) {
    var m = String(mime || "").toLowerCase();
    var p = String(zipPath || "").toLowerCase();
    return m === "application/xhtml+xml" || m === "text/html" || /\.(xhtml|html|htm)$/.test(p);
  }

  function stripCssFontFaces(cssBytes) {
    var css = new TextDecoder().decode(cssBytes);
    var cleaned = css.replace(/@font-face\s*\{[^}]*\}/gi, "");
    return new TextEncoder().encode(cleaned);
  }

  async function optimizeImageBytes(bytes, mime) {
    try {
      var blob = new Blob([bytes], { type: mime || "image/jpeg" });
      var imgUrl = URL.createObjectURL(blob);
      try {
        var img = await new Promise(function (resolve, reject) {
          var el = new Image();
          el.onload = function () { resolve(el); };
          el.onerror = reject;
          el.src = imgUrl;
        });
        var maxW = 480;
        var maxH = 800;
        if (img.width <= maxW && img.height <= maxH && bytes.length <= 120 * 1024) {
          return { bytes: bytes, mime: mime };
        }
        var scale = Math.min(maxW / img.width, maxH / img.height, 1);
        var w = Math.max(1, Math.round(img.width * scale));
        var h = Math.max(1, Math.round(img.height * scale));
        var canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        var targetMime = (mime === "image/png") ? "image/png" : "image/jpeg";
        var outBlob = await new Promise(function (resolve) {
          canvas.toBlob(resolve, targetMime, 0.78);
        });
        if (!outBlob) return { bytes: bytes, mime: mime };
        var outBuf = new Uint8Array(await outBlob.arrayBuffer());
        if (outBuf.length < bytes.length || img.width > maxW || img.height > maxH) {
          return { bytes: outBuf, mime: targetMime };
        }
        return { bytes: bytes, mime: mime };
      } finally {
        URL.revokeObjectURL(imgUrl);
      }
    } catch (e) {
      return { bytes: bytes, mime: mime };
    }
  }

  function splitLargeXhtml(ent, bytes) {
    var MAX_CHARS = 15000;
    try {
      var text = new TextDecoder().decode(bytes);
      var parser = new DOMParser();
      var doc = parser.parseFromString(text, "application/xhtml+xml");
      if (!doc || !doc.body || doc.querySelector("parsererror")) {
        doc = parser.parseFromString(text, "text/html");
      }
      if (!doc || !doc.body) return [{ entry: ent, bytes: bytes }];
      var totalLen = (doc.body.textContent || "").trim().length;
      if (totalLen <= MAX_CHARS) return [{ entry: ent, bytes: bytes }];

      var blocks = [];
      var children = Array.prototype.slice.call(doc.body.children);
      if (children.length === 1 && /^(div|section|article|main)$/i.test(children[0].tagName) && children[0].children.length > 2) {
        children = Array.prototype.slice.call(children[0].children);
      }
      if (children.length < 2) return [{ entry: ent, bytes: bytes }];

      var currentHtml = [];
      var currentLen = 0;
      var chunks = [];
      var ser = new XMLSerializer();

      for (var i = 0; i < children.length; i++) {
        var el = children[i];
        var elLen = (el.textContent || "").length;
        var isHeading = /^h[1-3]$/i.test(el.tagName);
        if (currentHtml.length > 0 && ((isHeading && currentLen >= 4000) || (currentLen + elLen > MAX_CHARS))) {
          chunks.push(currentHtml.join("\n"));
          currentHtml = [];
          currentLen = 0;
        }
        currentHtml.push(ser.serializeToString(el));
        currentLen += elLen;
      }
      if (currentHtml.length > 0) chunks.push(currentHtml.join("\n"));
      if (chunks.length <= 1) return [{ entry: ent, bytes: bytes }];

      var headHtml = doc.head ? ser.serializeToString(doc.head) : '<head xmlns="http://www.w3.org/1999/xhtml"><meta charset="UTF-8"/></head>';
      var dotIdx = ent.zipPath.lastIndexOf(".");
      var baseZip = dotIdx > 0 ? ent.zipPath.slice(0, dotIdx) : ent.zipPath;
      var ext = dotIdx > 0 ? ent.zipPath.slice(dotIdx) : ".xhtml";

      return chunks.map(function (bodyChunk, idx) {
        var zipPath = idx === 0 ? ent.zipPath : (baseZip + "_p" + (idx + 1) + ext);
        var relHref = zipPath.replace(/^OEBPS\//, "");
        var xhtml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<!DOCTYPE html>\n' +
          '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="pt-BR">\n' +
          headHtml + '\n<body>\n' + bodyChunk + '\n</body>\n</html>\n';
        return {
          entry: {
            id: idx === 0 ? ent.id : (ent.id + "_p" + (idx + 1)),
            zipPath: zipPath,
            relHref: relHref,
            url: ent.url,
            mediaType: "application/xhtml+xml",
            properties: idx === 0 ? ent.properties : "",
            isSpine: ent.isSpine
          },
          bytes: new TextEncoder().encode(xhtml)
        };
      });
    } catch (e) {
      return [{ entry: ent, bytes: bytes }];
    }
  }

  function isTextUrl(url) {
    return /\.(xhtml|html|htm|css|svg|xml|ncx|opf|txt)(\?|$)/i.test(String(url || ""));
  }

  function isAlreadyCompressedExt(zipPath) {
    return /\.(jpg|jpeg|png|gif|webp|woff2|woff)$/i.test(String(zipPath || ""));
  }

  async function ensureJSZip() {
    if (typeof JSZip !== "undefined") return JSZip;
    await new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "/js/jszip.min.js";
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Não foi possível carregar /js/jszip.min.js")); };
      document.head.appendChild(s);
    });
    if (typeof JSZip === "undefined") throw new Error("JSZip indisponível.");
    return JSZip;
  }

  async function ensureDir(dirPath) {
    var clean = "/" + String(dirPath || "").replace(/^\/+|\/+$/g, "");
    if (clean === "/") return "/";
    var parts = clean.split("/").filter(Boolean);
    var curr = "/";
    for (var i = 0; i < parts.length; i++) {
      var body = new URLSearchParams({ name: parts[i], path: curr });
      await fetch("/mkdir", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString()
      }).catch(function () {});
      curr = (curr === "/" ? "" : curr) + "/" + parts[i];
    }
    return clean;
  }

  async function detectBooksDir() {
    try {
      var res = await fetch("/api/files?path=/");
      if (!res.ok) return "/Books";
      var items = await res.json();
      if (!Array.isArray(items)) return "/Books";
      var hasBooks = items.some(function (it) { return it.isDirectory && it.name === "Books"; });
      if (hasBooks) return "/Books";
      var hasLivros = items.some(function (it) { return it.isDirectory && it.name === "Livros"; });
      if (hasLivros) return "/Livros";
    } catch (e) {}
    return "/Books";
  }

  async function deleteSdPath(path) {
    try {
      var body = new URLSearchParams({ path: path });
      await fetch("/delete", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString()
      });
    } catch (e) {}
  }

  async function uploadEpubToSd(destDir, filename, blob) {
    var dir = await ensureDir(destDir);
    var form = new FormData();
    form.append("file", blob, filename);
    var url = "/upload?path=" + encodeURIComponent(dir) + "&overwrite=1";
    var res = await fetch(url, { method: "POST", body: form });
    var txt = await res.text();
    if (!res.ok) {
      throw new Error("Falha ao enviar EPUB para o X4 (" + res.status + "): " + txt);
    }
    return (dir === "/" ? "" : dir) + "/" + filename;
  }

  async function aes128CbcEncryptWithIv(rawKey, plainBytes) {
    var iv = crypto.getRandomValues(new Uint8Array(16));
    var cryptoKey = await crypto.subtle.importKey("raw", rawKey, { name: "AES-CBC" }, false, ["encrypt"]);
    var cipherBuf = await crypto.subtle.encrypt({ name: "AES-CBC", iv: iv }, cryptoKey, plainBytes);
    var cipherBytes = new Uint8Array(cipherBuf);
    var combined = new Uint8Array(16 + cipherBytes.length);
    combined.set(iv, 0);
    combined.set(cipherBytes, 16);
    return combined;
  }

  CrossPoint.registerPlugin(async function (container, api) {
    container.innerHTML = "";

    var state = {
      token: "",
      refreshToken: "",
      destDir: "/Books",
      protectLoan: true,
      autoCleanupLoans: true,
      localLoans: [],
      optimizeX4: true,
      stripFonts: true,
      user: null,
      rentals: [],
      rentalsOffline: false,
      searchResults: [],
      searchPage: 1,
      searchQuery: "",
      searchLoading: false,
      searchMode: "all", // "all" | "title" | "author"
      sortBy: "relevance", // "relevance" | "title" | "author"
      activeTab: "all", // "all" | "pd" | "saved_pd" | "rentals"
      recentQueries: [],
      savedPublicBooks: [],
      sdFiles: {},
      configLoaded: false,
      busy: false,
      cancelRequested: false
    };

    var style = node("style", null, [
      ".mec-wrap{padding:14px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:960px;margin:0 auto;color:#0f172a}",
      ".mec-card{border:1px solid #e2e8f0;border-radius:14px;padding:16px;margin-bottom:14px;background:#ffffff;box-shadow:0 2px 6px rgba(15,23,42,.05)}",
      ".mec-hero{background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);color:#f8fafc;border:none}",
      ".mec-hero .mec-muted{color:#cbd5e1}",
      ".mec-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
      ".mec-input,.mec-select{box-sizing:border-box;padding:9px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;outline:none;background:#fff;color:#0f172a}",
      ".mec-input:focus,.mec-select:focus{border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.12)}",
      ".mec-btn{padding:8px 14px;border:1px solid #0f172a;border-radius:10px;background:#0f172a;color:#fff;cursor:pointer;font-size:13px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:6px;transition:background .15s,transform .05s}",
      ".mec-btn:hover{background:#1e293b}",
      ".mec-btn.sec{background:#f8fafc;color:#0f172a;border-color:#cbd5e1}",
      ".mec-btn.sec:hover{background:#f1f5f9}",
      ".mec-btn.warn{background:#b91c1c;border-color:#991b1b}",
      ".mec-btn.sm{padding:6px 11px;font-size:12px;border-radius:8px}",
      ".mec-btn:disabled{opacity:.5;cursor:not-allowed}",
      ".mec-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;border-bottom:1px solid #e2e8f0;padding-bottom:10px}",
      ".mec-tab{padding:7px 14px;border-radius:999px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-size:13px;font-weight:600;cursor:pointer;transition:all .15s}",
      ".mec-tab.active{background:#0f172a;color:#fff;border-color:#0f172a}",
      ".mec-chip{padding:5px 11px;border-radius:999px;background:#f1f5f9;border:1px solid #e2e8f0;font-size:12px;color:#334155;cursor:pointer;transition:background .15s}",
      ".mec-chip:hover{background:#e2e8f0}",
      ".mec-chip.cat{background:#eff6ff;border-color:#bfdbfe;color:#1d4ed8}",
      ".mec-chip.cat:hover{background:#dbeafe}",
      ".mec-badge{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:600;margin-right:6px;margin-bottom:2px}",
      ".mec-badge.pd{background:#dcfce7;color:#166534}",
      ".mec-badge.loan{background:#dbeafe;color:#1e40af}",
      ".mec-badge.demo{background:#fef3c7;color:#92400e}",
      ".mec-badge.exp{background:#fee2e2;color:#991b1b}",
      ".mec-badge.x4{background:#f3e8ff;color:#6b21a8}",
      ".mec-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:12px}",
      ".mec-book{display:flex;gap:14px;border:1px solid #e2e8f0;border-radius:12px;padding:12px;align-items:flex-start;background:#fafafa;transition:box-shadow .15s,border-color .15s}",
      ".mec-book:hover{border-color:#cbd5e1;box-shadow:0 4px 12px rgba(15,23,42,.06);background:#fff}",
      ".mec-cover{width:64px;height:94px;border-radius:8px;object-fit:cover;background:linear-gradient(135deg,#e2e8f0,#f1f5f9);border:1px solid #cbd5e1;flex-shrink:0;box-shadow:0 2px 5px rgba(0,0,0,.08)}",
      ".mec-book-body{flex:1;min-width:0}",
      ".mec-muted{color:#475569;font-size:13px}",
      ".mec-progress{width:100%;height:10px;background:#e2e8f0;border-radius:6px;overflow:hidden;margin-top:8px;display:none}",
      ".mec-progress-bar{height:100%;width:0%;background:#2563eb;transition:width .15s}",
      ".mec-search-wrap{position:relative;flex:1;min-width:220px;display:flex;align-items:center}",
      ".mec-clear{position:absolute;right:8px;background:none;border:none;font-size:16px;color:#64748b;cursor:pointer;padding:2px 6px;display:none}",
      "@media(max-width:540px){.mec-grid{grid-template-columns:1fr}.mec-cover{width:54px;height:80px}}"
    ].join(""));
    container.appendChild(style);

    var wrap = node("section", { class: "mec-wrap" });
    container.appendChild(wrap);

    // Header
    var header = node("div", { class: "mec-card mec-hero" });
    var hRow = node("div", { class: "mec-row", style: "justify-content:space-between;margin-bottom:6px" });
    hRow.appendChild(node("h2", { style: "margin:0;font-size:18px" }, "MEC Livros"));
    var hBtns = node("div", { class: "mec-row" });
    var siteLink = node("a", {
      href: ORIGIN,
      target: "_blank",
      rel: "noopener noreferrer",
      class: "mec-btn sec sm"
    }, "Site MEC Livros");
    var cfgToggleBtn = node("button", { type: "button", class: "mec-btn sec sm" }, "Configurações");
    hBtns.appendChild(siteLink);
    hBtns.appendChild(cfgToggleBtn);
    hRow.appendChild(hBtns);
    header.appendChild(hRow);
    var userInfoEl = node("div", { class: "mec-muted" }, "Conectando...");
    header.appendChild(userInfoEl);
    wrap.appendChild(header);

    // Status & progress bar
    var statusCard = node("div", { class: "mec-card" });
    var statusRow = node("div", { class: "mec-row", style: "justify-content:space-between" });
    var statusText = node("div", { class: "mec-muted", style: "flex:1" }, "Pronto.");
    var cancelBtn = node("button", { type: "button", class: "mec-btn warn sm", style: "display:none" }, "Cancelar");
    statusRow.appendChild(statusText);
    statusRow.appendChild(cancelBtn);
    var progressWrap = node("div", { class: "mec-progress" });
    var progressBar = node("div", { class: "mec-progress-bar" });
    progressWrap.appendChild(progressBar);
    statusCard.appendChild(statusRow);
    statusCard.appendChild(progressWrap);
    wrap.appendChild(statusCard);

    function setStatus(msg, pct) {
      statusText.textContent = msg;
      if (typeof pct === "number") {
        progressWrap.style.display = "block";
        progressBar.style.width = Math.max(0, Math.min(100, pct)) + "%";
        cancelBtn.style.display = state.busy ? "inline-flex" : "none";
      } else {
        progressWrap.style.display = "none";
        cancelBtn.style.display = "none";
      }
    }

    // Config drawer (hidden by default unless no token)
    var cfgCard = node("div", { class: "mec-card", style: "display:none" });
    cfgCard.appendChild(node("h3", { style: "margin:0 0 8px 0;font-size:15px" }, "Sessão e Pasta do X4"));
    var tokenInput = node("input", {
      type: "password",
      autocomplete: "off",
      placeholder: "Cookie auth_token (JWT do meclivros.mec.gov.br)",
      class: "mec-input",
      style: "width:100%;margin-bottom:6px"
    });
    var refreshInput = node("input", {
      type: "password",
      autocomplete: "off",
      placeholder: "Cookie refresh_token (opcional, renovação automática)",
      class: "mec-input",
      style: "width:100%;margin-bottom:8px"
    });
    var destInput = node("input", {
      type: "text",
      placeholder: "/Books",
      class: "mec-input",
      style: "flex:1;min-width:160px"
    });
    var protectLabel = node("label", { class: "mec-row", style: "font-size:13px;cursor:pointer;margin:8px 0" });
    var protectCheck = node("input", { type: "checkbox" });
    protectCheck.checked = true;
    protectLabel.appendChild(protectCheck);
    protectLabel.appendChild(node("span", null, "Respeitar prazo no dispositivo (cifrar empréstimo com /api/book-key)"));

    var optLabel = node("label", { class: "mec-row", style: "font-size:13px;cursor:pointer;margin:6px 0" });
    var optCheck = node("input", { type: "checkbox" });
    optCheck.checked = true;
    optLabel.appendChild(optCheck);
    optLabel.appendChild(node("span", null, "Otimizar EPUB para o X4 (dividir capítulos longos e reduzir imagens)"));

    var fontLabel = node("label", { class: "mec-row", style: "font-size:13px;cursor:pointer;margin:6px 0" });
    var fontCheck = node("input", { type: "checkbox" });
    fontCheck.checked = true;
    fontLabel.appendChild(fontCheck);
    fontLabel.appendChild(node("span", null, "Remover fontes embutidas (download mais rápido, usa fonte do X4)"));


    var saveBtn = node("button", { type: "button", class: "mec-btn" }, "Salvar");
    var verifyBtn = node("button", { type: "button", class: "mec-btn sec" }, "Verificar conta");
    var clearTokenBtn = node("button", { type: "button", class: "mec-btn warn" }, "Limpar token");
    cfgCard.appendChild(node("p", { class: "mec-muted", style: "margin:0 0 8px 0" }, "Cole os cookies auth_token e refresh_token obtidos após login via gov.br em meclivros.mec.gov.br."));
    cfgCard.appendChild(tokenInput);
    cfgCard.appendChild(refreshInput);
    var destRow = node("div", { class: "mec-row" });
    destRow.appendChild(node("span", { class: "mec-muted" }, "Pasta no X4:"));
    destRow.appendChild(destInput);
    cfgCard.appendChild(destRow);
    cfgCard.appendChild(protectLabel);
    cfgCard.appendChild(optLabel);
    cfgCard.appendChild(fontLabel);
    var cfgActions = node("div", { class: "mec-row" });
    cfgActions.appendChild(saveBtn);
    cfgActions.appendChild(verifyBtn);
    cfgActions.appendChild(clearTokenBtn);
    cfgCard.appendChild(cfgActions);
    var debugInfoEl = node("div", { class: "mec-muted", style: "margin-top:8px;font-size:11px;word-break:break-all" }, "");
    cfgCard.appendChild(debugInfoEl);
    wrap.appendChild(cfgCard);

    cfgToggleBtn.addEventListener("click", function () {
      cfgCard.style.display = cfgCard.style.display === "none" ? "block" : "none";
    });

    // Main Catalog & Search Card
    var mainCard = node("div", { class: "mec-card" });

    var tabsEl = node("div", { class: "mec-tabs" });
    var tabAll = node("button", { type: "button", class: "mec-tab active" }, "Todos os Livros");
    var tabPd = node("button", { type: "button", class: "mec-tab" }, "Domínio Público");
    var tabSavedPd = node("button", { type: "button", class: "mec-tab" }, "Públicos Salvos (0)");
    var tabRentals = node("button", { type: "button", class: "mec-tab" }, "Meus Empréstimos (0)");
    tabsEl.appendChild(tabAll);
    tabsEl.appendChild(tabPd);
    tabsEl.appendChild(tabSavedPd);
    tabsEl.appendChild(tabRentals);
    mainCard.appendChild(tabsEl);

    var searchBoxEl = node("div");
    var searchForm = node("div", { class: "mec-row", style: "margin-bottom:8px" });
    var searchModeSel = node("select", { class: "mec-select", title: "Modo de pesquisa" });
    searchModeSel.appendChild(node("option", { value: "all" }, "Tudo"));
    searchModeSel.appendChild(node("option", { value: "title" }, "Por Título"));
    searchModeSel.appendChild(node("option", { value: "author" }, "Por Autor"));

    var searchInputWrap = node("div", { class: "mec-search-wrap" });
    var searchInput = node("input", {
      type: "text",
      placeholder: "Pesquisar por título, autor ou assunto...",
      class: "mec-input",
      style: "width:100%;padding-right:30px"
    });
    var clearSearchBtn = node("button", { type: "button", class: "mec-clear", title: "Limpar" }, "×");
    searchInputWrap.appendChild(searchInput);
    searchInputWrap.appendChild(clearSearchBtn);

    var sortSel = node("select", { class: "mec-select", title: "Ordenar resultados" });
    sortSel.appendChild(node("option", { value: "relevance" }, "Relevância"));
    sortSel.appendChild(node("option", { value: "title" }, "Título (A-Z)"));
    sortSel.appendChild(node("option", { value: "author" }, "Autor (A-Z)"));

    var searchBtn = node("button", { type: "button", class: "mec-btn" }, "Pesquisar");
    searchForm.appendChild(searchModeSel);
    searchForm.appendChild(searchInputWrap);
    searchForm.appendChild(sortSel);
    searchForm.appendChild(searchBtn);
    searchBoxEl.appendChild(searchForm);

    var catRow = node("div", { class: "mec-row", style: "margin-bottom:6px" });
    catRow.appendChild(node("span", { class: "mec-muted", style: "font-size:12px" }, "Temas:"));
    ["Literatura Brasileira", "Clássicos", "Ficção", "Filosofia", "História", "Poesia", "Infantil", "Ciências"].forEach(function (cat) {
      var cBtn = node("button", { type: "button", class: "mec-chip cat" }, cat);
      cBtn.addEventListener("click", function () {
        state.searchMode = "all";
        searchModeSel.value = "all";
        searchInput.value = cat;
        clearSearchBtn.style.display = "block";
        runSearch(1);
      });
      catRow.appendChild(cBtn);
    });
    searchBoxEl.appendChild(catRow);

    var recentRow = node("div", { class: "mec-row", style: "margin-bottom:10px" });
    searchBoxEl.appendChild(recentRow);
    mainCard.appendChild(searchBoxEl);

    var listEl = node("div", { class: "mec-grid" });
    mainCard.appendChild(listEl);
    var pagerEl = node("div", { class: "mec-row", style: "justify-content:space-between;margin-top:10px" });
    mainCard.appendChild(pagerEl);
    wrap.appendChild(mainCard);

    var LS_CFG_KEY = "mec_livros_cfg_v1";

    function saveLocalBackup(payload) {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(LS_CFG_KEY, JSON.stringify(payload));
        }
      } catch (e) {}
    }

    function loadLocalBackup() {
      try {
        if (typeof localStorage !== "undefined") {
          var raw = localStorage.getItem(LS_CFG_KEY);
          if (raw) return JSON.parse(raw);
        }
      } catch (e) {}
      return null;
    }

    async function saveConfig(forceClear) {
      var payload = {
        token: state.token,
        refreshToken: state.refreshToken,
        destDir: state.destDir || "/Books",
        protectLoan: !!state.protectLoan,
        optimizeX4: !!state.optimizeX4,
        stripFonts: !!state.stripFonts,
        recentQueries: state.recentQueries || []
      };
      saveLocalBackup(payload);
      if (state.token || forceClear || state.configLoaded) {
        await api.writeFile(api.dir + "/config.json", b64EncodeStr(JSON.stringify(payload)));
      }
      if (state.token) {
        await api.writeFile(api.dir + "/token.json", b64EncodeStr(JSON.stringify({ token: state.token })));
      } else if (forceClear) {
        await api.writeFile(api.dir + "/token.json", b64EncodeStr(JSON.stringify({ token: "" })));
      }
    }

    async function saveRentalsCache(list) {
      try {
        var payload = { updatedAt: Date.now(), rentals: Array.isArray(list) ? list : [] };
        await api.writeFile(api.dir + "/rentals_cache.json", b64EncodeStr(JSON.stringify(payload)));
      } catch (e) {}
    }

    async function loadRentalsCache() {
      try {
        var res = await fetch("/download?path=" + encodeURIComponent(api.dir + "/rentals_cache.json"));
        if (!res.ok) return [];
        var data = await res.json();
        var arr = (data && Array.isArray(data.rentals)) ? data.rentals : [];
        var nowSec = Math.floor(Date.now() / 1000);
        return arr.filter(function (r) {
          var exp = getRentalExpiresSec(r);
          return !exp || exp > nowSec;
        });
      } catch (e) {
        return [];
      }
    }

    var LS_LOANS_KEY = "mec_livros_local_loans_v1";

    async function saveLocalLoans() {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(LS_LOANS_KEY, JSON.stringify(state.localLoans));
        }
      } catch (e) {}
      try {
        await api.writeFile(api.dir + "/local_loans.json", b64EncodeStr(JSON.stringify(state.localLoans)));
      } catch (e2) {}
    }

    async function loadLocalLoans() {
      var list = null;
      try {
        var res = await fetch("/download?path=" + encodeURIComponent(api.dir + "/local_loans.json"));
        if (res.ok) list = await res.json();
      } catch (e) {}
      if (!Array.isArray(list)) {
        try {
          if (typeof localStorage !== "undefined") {
            var raw = localStorage.getItem(LS_LOANS_KEY);
            if (raw) list = JSON.parse(raw);
          }
        } catch (e2) {}
      }
      state.localLoans = Array.isArray(list) ? list : [];
    }

    async function recordLocalLoan(bookId, rental, title, author, savedPath, expiresSec) {
      if (!savedPath) return;
      var entry = {
        bookId: String(bookId || ""),
        rentalId: rental ? getRentalId(rental) : "",
        title: title || "",
        author: author || "",
        path: savedPath,
        expiresSec: expiresSec || null,
        savedAt: Date.now()
      };
      state.localLoans = [entry].concat(
        state.localLoans.filter(function (it) {
          return it.path !== savedPath && (!entry.bookId || String(it.bookId) !== entry.bookId);
        })
      );
      await saveLocalLoans();
    }

    async function deleteLocalLoanCopy(entry) {
      if (!entry || !entry.path) return;
      await deleteSdPath(entry.path);
      await deleteSdPath(entry.path + ".key");
      await deleteSdPath(entry.path + ".key.json");
    }

    async function removeLocalLoanByBookOrRental(bookId, rentalId) {
      var bId = String(bookId || "");
      var rId = String(rentalId || "");
      var toRemove = state.localLoans.filter(function (it) {
        return (bId && String(it.bookId) === bId) || (rId && String(it.rentalId) === rId);
      });
      if (!toRemove.length) return 0;
      for (var i = 0; i < toRemove.length; i++) {
        await deleteLocalLoanCopy(toRemove[i]);
      }
      state.localLoans = state.localLoans.filter(function (it) {
        return toRemove.indexOf(it) === -1;
      });
      await saveLocalLoans();
      await refreshSdFilesList();
      return toRemove.length;
    }

    async function cleanupExpiredOrReturnedLoans(onlineSyncOk) {
      if (!state.localLoans.length) return 0;
      var nowSec = Math.floor(Date.now() / 1000);
      var kept = [];
      var removed = [];

      for (var i = 0; i < state.localLoans.length; i++) {
        var it = state.localLoans[i];
        var expired = it.expiresSec && it.expiresSec <= nowSec;
        var activeMatch = state.rentals.find(function (r) {
          return (it.bookId && getRentalBookId(r) === String(it.bookId)) ||
                 (it.rentalId && getRentalId(r) === String(it.rentalId));
        });
        if (activeMatch) {
          var freshExp = getRentalExpiresSec(activeMatch);
          if (freshExp) {
            it.expiresSec = freshExp;
            expired = freshExp <= nowSec;
          }
        }
        var shouldRemove = expired || (onlineSyncOk && !activeMatch);
        if (shouldRemove) {
          removed.push(it);
        } else {
          kept.push(it);
        }
      }

      if (!removed.length) {
        await saveLocalLoans();
        return 0;
      }
      for (var j = 0; j < removed.length; j++) {
        await deleteLocalLoanCopy(removed[j]);
      }
      state.localLoans = kept;
      await saveLocalLoans();
      await refreshSdFilesList();
      setStatus(removed.length + " cópia(s) de empréstimo expirado/devolvido removida(s) do X4.");
      return removed.length;
    }

    var LS_PUB_KEY = "mec_livros_pub_v1";

    async function savePublicBooksList() {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(LS_PUB_KEY, JSON.stringify(state.savedPublicBooks));
        }
      } catch (e) {}
      try {
        await api.writeFile(api.dir + "/public_books.json", b64EncodeStr(JSON.stringify(state.savedPublicBooks)));
      } catch (e2) {}
    }

    async function loadPublicBooksList() {
      var list = null;
      try {
        var res = await fetch("/download?path=" + encodeURIComponent(api.dir + "/public_books.json"));
        if (res.ok) list = await res.json();
      } catch (e) {}
      if (!Array.isArray(list)) {
        try {
          if (typeof localStorage !== "undefined") {
            var raw = localStorage.getItem(LS_PUB_KEY);
            if (raw) list = JSON.parse(raw);
          }
        } catch (e2) {}
      }
      state.savedPublicBooks = Array.isArray(list) ? list : [];
    }

    async function recordPublicBookAccess(book, savedPath) {
      if (!book || !book.id) return;
      var idStr = String(book.id);
      var entry = {
        id: idStr,
        title: normalizeTitle(book),
        author: normalizeAuthor(book),
        cover: getBookCover(book),
        description: getBookDescription(book),
        isPublicDomain: true,
        savedPath: savedPath || "",
        openedAt: Date.now()
      };
      var existing = state.savedPublicBooks.find(function (x) { return String(x.id) === idStr; });
      if (existing && !entry.savedPath && existing.savedPath) entry.savedPath = existing.savedPath;
      if (existing && !entry.cover && existing.cover) entry.cover = existing.cover;
      if (existing && !entry.description && existing.description) entry.description = existing.description;
      state.savedPublicBooks = [entry].concat(
        state.savedPublicBooks.filter(function (x) { return String(x.id) !== idStr; })
      ).slice(0, 60);
      await savePublicBooksList();
    }

    async function refreshSdFilesList() {
      try {
        var res = await fetch("/api/files?path=" + encodeURIComponent(state.destDir || "/Books"));
        if (!res.ok) return;
        var items = await res.json();
        if (!Array.isArray(items)) return;
        var map = {};
        items.forEach(function (it) {
          if (it && !it.isDirectory && it.name) {
            map[String(it.name).toLowerCase()] = true;
          }
        });
        state.sdFiles = map;
      } catch (e) {}
    }

    function applyCfgObj(cfg) {
      if (!cfg || typeof cfg !== "object") return;
      if (cfg.token) state.token = String(cfg.token);
      if (cfg.refreshToken) state.refreshToken = String(cfg.refreshToken);
      if (cfg.destDir) state.destDir = String(cfg.destDir);
      if (typeof cfg.protectLoan === "boolean") state.protectLoan = cfg.protectLoan;
      if (typeof cfg.optimizeX4 === "boolean") state.optimizeX4 = cfg.optimizeX4;
      if (typeof cfg.stripFonts === "boolean") state.stripFonts = cfg.stripFonts;
      if (Array.isArray(cfg.recentQueries)) state.recentQueries = cfg.recentQueries.slice(0, 6);
    }

    async function loadConfig() {
      var sdReadOk = false;
      var lsCfg = loadLocalBackup();
      if (lsCfg) {
        applyCfgObj(lsCfg);
      }
      if (!state.token) {
        try {
          var res = await fetch("/download?path=" + encodeURIComponent(api.dir + "/config.json"));
          if (res.ok) {
            var cfg = await res.json();
            applyCfgObj(cfg);
            sdReadOk = true;
          }
        } catch (e) {}
      }
      if (!lsCfg || !lsCfg.destDir) {
        state.destDir = await detectBooksDir();
      }
      if (!state.token) {
        try {
          var tRes = await fetch("/download?path=" + encodeURIComponent(api.dir + "/token.json"));
          if (tRes.ok) {
            var tCfg = await tRes.json();
            if (tCfg.token) {
              state.token = String(tCfg.token);
              sdReadOk = true;
            }
          }
        } catch (e2) {}
      }
      if (!state.token) {
        var lsCfg = loadLocalBackup();
        if (lsCfg) {
          applyCfgObj(lsCfg);
          if (state.token) {
            try { await api.writeFile(api.dir + "/token.json", b64EncodeStr(JSON.stringify({ token: state.token }))); } catch (e3) {}
          }
        }
      } else {
        saveLocalBackup({
          token: state.token,
          refreshToken: state.refreshToken,
          destDir: state.destDir,
          protectLoan: state.protectLoan,
          optimizeX4: state.optimizeX4,
          stripFonts: state.stripFonts,
          recentQueries: state.recentQueries
        });
      }
      state.configLoaded = sdReadOk;
      tokenInput.value = state.token ? "********" : "";
      refreshInput.value = state.refreshToken ? "********" : "";
      destInput.value = state.destDir;
      protectCheck.checked = state.protectLoan;
      optCheck.checked = state.optimizeX4;
      fontCheck.checked = state.stripFonts;
      state.rentals = await loadRentalsCache();
      if (!state.token) cfgCard.style.display = "block";
    }

    async function tryRefreshSession() {
      if (!state.refreshToken) return false;
      var resp = await api.relay("POST", ORIGIN + "/api/auth/refresh", {
        "Cookie": "refresh_token=" + state.refreshToken,
        "Accept": "application/json"
      }, "");
      if (resp.status < 200 || resp.status >= 300) return false;
      var updated = false;
      if (Array.isArray(resp.headers)) {
        resp.headers.forEach(function (pair) {
          if (String(pair[0]).toLowerCase() === "set-cookie") {
            var val = String(pair[1]);
            var mAuth = val.match(/auth_token=([^;]+)/);
            if (mAuth) { state.token = mAuth[1]; updated = true; }
            var mRef = val.match(/refresh_token=([^;]+)/);
            if (mRef) { state.refreshToken = mRef[1]; }
          }
        });
      }
      try {
        var json = JSON.parse(resp.body || "{}");
        if (json.token || json.auth_token || json.accessToken) {
          state.token = json.token || json.auth_token || json.accessToken;
          updated = true;
        }
        if (json.refresh_token || json.refreshToken) {
          state.refreshToken = json.refresh_token || json.refreshToken;
        }
      } catch (e) {}
      if (updated) await saveConfig();
      return updated;
    }

    async function relayOrFetchGet(url, headers) {
      try {
        return await api.relay("GET", url, headers, "");
      } catch (e) {
        var msg = String((e && e.message) || e || "");
        var isLargeOr502 = (e && e.status === 502) || /502|large bodies|api\/fetch/i.test(msg);
        if (!isLargeOr502) throw e;
        var tmpJson = api.dir + "/_api_" + Date.now() + "_" + Math.floor(Math.random() * 10000) + ".json";
        try {
          var fetchRes = await api.fetchToSd(url, tmpJson, headers);
          var dl = await fetch("/download?path=" + encodeURIComponent(tmpJson));
          if (!dl.ok) throw new Error("Falha ao ler resposta grande (" + dl.status + ")");
          var text = await dl.text();
          return { status: (fetchRes && fetchRes.status) || 200, headers: [], body: text };
        } catch (fe) {
          var fStatus = (fe && fe.result && fe.result.status) || 0;
          if (fStatus === 401) return { status: 401, headers: [], body: (fe.result && fe.result.body) || "" };
          throw fe;
        } finally {
          await deleteSdPath(tmpJson);
        }
      }
    }

    async function mecApi(method, path, bodyObj, allowRefresh) {
      var headers = { "Accept": "application/json" };
      if (state.token) headers["Authorization"] = "Bearer " + state.token;
      var bodyStr = "";
      if (bodyObj !== undefined && bodyObj !== null) {
        headers["Content-Type"] = "application/json";
        bodyStr = JSON.stringify(bodyObj);
      }
      var resp = (method === "GET")
        ? await relayOrFetchGet(ORIGIN + path, headers)
        : await api.relay(method, ORIGIN + path, headers, bodyStr);
      if (resp.status === 401 && allowRefresh !== false && state.refreshToken) {
        var refreshed = await tryRefreshSession();
        if (refreshed) {
          headers["Authorization"] = "Bearer " + state.token;
          resp = (method === "GET")
            ? await relayOrFetchGet(ORIGIN + path, headers)
            : await api.relay(method, ORIGIN + path, headers, bodyStr);
        }
      }
      var data = null;
      try { data = JSON.parse(resp.body || "null"); } catch (e) {}
      if (resp.status < 200 || resp.status >= 300) {
        var errMsg = (data && (data.message || data.error)) || ("HTTP " + resp.status);
        var err = new Error(errMsg);
        err.status = resp.status;
        err.data = data;
        throw err;
      }
      return data;
    }

    async function fetchAssetBytes(url) {
      var headers = {};
      if (state.token && String(url || "").indexOf(ORIGIN) === 0) {
        headers["Authorization"] = "Bearer " + state.token;
      }
      if (isTextUrl(url)) {
        try {
          var r = await api.relay("GET", url, headers, "");
          if (r.status >= 200 && r.status < 300) {
            return new TextEncoder().encode(r.body || "");
          }
          if (r.status !== 502) {
            throw new Error("HTTP " + r.status + " ao baixar " + url);
          }
        } catch (e) {
          // Fallback to fetchToSd when >64KB
        }
      }
      var tmpPath = api.dir + "/_tmp_" + Date.now() + "_" + Math.floor(Math.random() * 10000) + ".bin";
      try {
        await api.fetchToSd(url, tmpPath, headers);
        var dl = await fetch("/download?path=" + encodeURIComponent(tmpPath));
        if (!dl.ok) throw new Error("Falha ao ler arquivo temporário (" + dl.status + ")");
        var buf = await dl.arrayBuffer();
        return new Uint8Array(buf);
      } finally {
        await deleteSdPath(tmpPath);
      }
    }

    async function fetchAssetWithRetry(url) {
      var lastErr = null;
      for (var attempt = 0; attempt < 3; attempt++) {
        if (state.cancelRequested) throw new Error("Download cancelado pelo usuário.");
        try {
          return await fetchAssetBytes(url);
        } catch (err) {
          lastErr = err;
          if (attempt < 2) {
            await new Promise(function (r) { setTimeout(r, 400 * (attempt + 1)); });
          }
        }
      }
      throw lastErr || new Error("Falha ao baixar recurso.");
    }

    async function fetchAllEntriesConcurrent(allEntries, onItemDone) {
      var results = new Array(allEntries.length);
      for (var i = 0; i < allEntries.length; i++) {
        if (state.cancelRequested) throw new Error("Download cancelado pelo usuário.");
        results[i] = await fetchAssetWithRetry(allEntries[i].url);
        if (onItemDone) onItemDone(i + 1, allEntries.length, allEntries[i]);
      }
      return results;
    }

    function buildContainerXml() {
      return '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
        '  <rootfiles>\n' +
        '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n' +
        '  </rootfiles>\n' +
        '</container>\n';
    }

    function buildNavXhtml(title, toc, readingOrder) {
      var items = (Array.isArray(toc) && toc.length) ? toc : readingOrder;
      function renderList(arr) {
        if (!Array.isArray(arr) || !arr.length) return "";
        var html = "<ol>\n";
        arr.forEach(function (it, idx) {
          var href = normalizeZipPath(it.href || "");
          var relHref = href.replace(/^OEBPS\//, "");
          var label = escapeXml(it.title || ("Capítulo " + (idx + 1)));
          html += '<li><a href="' + escapeXml(relHref) + '">' + label + "</a>";
          if (Array.isArray(it.children) && it.children.length) {
            html += renderList(it.children);
          }
          html += "</li>\n";
        });
        html += "</ol>\n";
        return html;
      }
      return '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE html>\n' +
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pt-BR">\n' +
        '<head><meta charset="UTF-8"/><title>' + escapeXml(title) + '</title></head>\n' +
        '<body>\n<nav epub:type="toc" id="toc">\n<h1>Sumário</h1>\n' +
        renderList(items) +
        '</nav>\n</body>\n</html>\n';
    }

    function buildContentOpf(meta, manifestItems, spineIds) {
      var idVal = meta.identifier || ("urn:meclivros:" + meta.bookId);
      var mod = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      var coverItem = manifestItems.find(function (it) { return it.properties === "cover-image"; });
      var lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="' + escapeXml(meta.language || "pt-BR") + '">',
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
        '    <dc:identifier id="pub-id">' + escapeXml(idVal) + '</dc:identifier>',
        '    <dc:title>' + escapeXml(meta.title) + '</dc:title>',
        '    <dc:creator>' + escapeXml(meta.author) + '</dc:creator>',
        '    <dc:language>' + escapeXml(meta.language || "pt-BR") + '</dc:language>',
        '    <meta property="dcterms:modified">' + mod + '</meta>' + (coverItem ? ('\n    <meta name="cover" content="' + escapeXml(coverItem.id) + '"/>') : ''),
        '  </metadata>',
        '  <manifest>',
        '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
      ];
      manifestItems.forEach(function (it) {
        var props = it.properties ? ' properties="' + escapeXml(it.properties) + '"' : "";
        lines.push('    <item id="' + escapeXml(it.id) + '" href="' + escapeXml(it.relHref) + '" media-type="' + escapeXml(it.mediaType) + '"' + props + '/>');
      });
      lines.push('  </manifest>');
      lines.push('  <spine>');
      spineIds.forEach(function (sid) {
        lines.push('    <itemref idref="' + escapeXml(sid) + '"/>');
      });
      lines.push('  </spine>');
      lines.push('</package>');
      return lines.join("\n") + "\n";
    }

    function buildEncryptionXml(encryptedPaths) {
      var entries = encryptedPaths.map(function (p) {
        return [
          '  <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">',
          '    <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>',
          '    <CipherData>',
          '      <CipherReference URI="' + escapeXml(p) + '"/>',
          '    </CipherData>',
          '  </EncryptedData>'
        ].join("\n");
      });
      return '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
        entries.join("\n") + "\n</encryption>\n";
    }

    async function packEpubBlob(JSZipLib, navHtml, opfXml, allEntries, rawBytesList, rawKey) {
      var zip = new JSZipLib();
      zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
      zip.file("META-INF/container.xml", buildContainerXml());
      zip.file("OEBPS/content.opf", opfXml, { compression: "DEFLATE", compressionOptions: { level: 3 } });

      var encryptedPaths = [];
      if (!rawKey) {
        zip.file("OEBPS/nav.xhtml", navHtml, { compression: "DEFLATE", compressionOptions: { level: 3 } });
      } else {
        var encNav = await aes128CbcEncryptWithIv(rawKey, new TextEncoder().encode(navHtml));
        zip.file("OEBPS/nav.xhtml", encNav, { compression: "STORE" });
        encryptedPaths.push("OEBPS/nav.xhtml");
      }

      for (var i = 0; i < allEntries.length; i++) {
        var ent = allEntries[i];
        var bytes = rawBytesList[i];
        if (rawKey) {
          bytes = await aes128CbcEncryptWithIv(rawKey, bytes);
          encryptedPaths.push(ent.zipPath);
          zip.file(ent.zipPath, bytes, { compression: "STORE" });
        } else {
          var comp = isAlreadyCompressedExt(ent.zipPath) ? "STORE" : "DEFLATE";
          zip.file(ent.zipPath, bytes, { compression: comp, compressionOptions: { level: 3 } });
        }
      }

      if (rawKey) {
        zip.file("META-INF/encryption.xml", buildEncryptionXml(encryptedPaths), { compression: "DEFLATE", compressionOptions: { level: 3 } });
      }

      return await zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
    }

    async function downloadAndSaveBook(book, mode, activeRental) {
      if (state.busy) return;
      state.busy = true;
      state.cancelRequested = false;
      renderAll();
      var tStart = Date.now();
      try {
        var bookId = String(book.id);
        var title = normalizeTitle(book);
        var author = normalizeAuthor(book);

        var expiresSec = null;
        if (mode === "loan") {
          if (!state.token) throw new Error("Token de sessão obrigatório para baixar livro emprestado.");
          if (!activeRental) throw new Error("Nenhum empréstimo ativo encontrado para este livro.");
          expiresSec = getRentalExpiresSec(activeRental);
          if (expiresSec && expiresSec <= Math.floor(Date.now() / 1000)) {
            throw new Error("Este empréstimo expirou em " + formatDatePtBr(expiresSec) + ". Renove ou faça novo empréstimo.");
          }
        }

        setStatus("Obtendo manifesto de \"" + title + "\"...", 5);
        var mResp = await mecApi("GET", "/api/backend/books/" + encodeURIComponent(bookId) + "/manifest", null, true);
        var manifest = (mResp && mResp.manifest) ? mResp.manifest : mResp;
        if (!manifest || !Array.isArray(manifest.readingOrder) || !manifest.readingOrder.length) {
          throw new Error("Manifesto inválido ou sem capítulos.");
        }

        var respIsDemo = isDemoManifest(mResp, manifest);
        var confirmedPd = isPublicDomainBook(book, manifest);

        if (mode === "loan" && respIsDemo) {
          throw new Error("A plataforma entregou apenas a amostra (is_demo). Confirme se o empréstimo está ativo na sua conta.");
        }
        if (mode === "public_domain" && !confirmedPd && respIsDemo) {
          throw new Error("Esta obra não está marcada como domínio público e retornou apenas amostra.");
        }

        var selfHref = (mResp && mResp.selfHref) || manifest.selfHref || "";
        var wpMatch = String(selfHref).match(/\/webpub\/([^/]+)\//);
        var baseProxyUrl = wpMatch
          ? (ORIGIN + "/epub-proxy/webpub/" + wpMatch[1] + "/")
          : (ORIGIN + "/epub-proxy/webpub/" + b64EncodeStr(bookId) + "/");

        var readingOrder = manifest.readingOrder || [];
        var resources = manifest.resources || [];
        var allEntries = [];
        var seenZipPaths = {};

        function queueEntry(item, isSpine) {
          if (!item || !item.href) return;
          var zipPath = normalizeZipPath(item.href);
          if (seenZipPaths[zipPath]) return;
          seenZipPaths[zipPath] = true;
          var url = /^https?:\/\//i.test(item.href) ? item.href : (item.href.indexOf("/") === 0 ? (ORIGIN + item.href) : joinUrlPath(baseProxyUrl, item.href));
          var mime = guessMimeType(item.href, item.type);
          var isCover = (Array.isArray(item.rel) ? item.rel.indexOf("cover") !== -1 : (item.rel === "cover" || (item.properties && item.properties.cover))) || (/^image\//i.test(mime) && /(^|\/|_-)(cover|capa)\./i.test(zipPath));
          allEntries.push({
            id: "item_" + allEntries.length,
            zipPath: zipPath,
            relHref: zipPath.replace(/^OEBPS\//, ""),
            url: url,
            mediaType: mime,
            properties: isCover ? "cover-image" : "",
            isSpine: isSpine
          });
        }

        readingOrder.forEach(function (it) { queueEntry(it, true); });
        resources.forEach(function (it) {
          var m = guessMimeType(it && it.href, it && it.type);
          if (state.stripFonts && !it.isSpine && isFontEntry(it && it.href, m)) return;
          queueEntry(it, false);
        });

        var hasCoverEntry = allEntries.some(function (e) { return e.properties === "cover-image"; });

        var JSZipLib = await ensureJSZip();
        setStatus("Baixando " + allEntries.length + " recursos...", 10);
        var rawBytesList = await fetchAllEntriesConcurrent(allEntries, function (done, total, ent) {
          var pct = 10 + Math.round((done / total) * 68);
          setStatus("Baixando (" + done + "/" + total + "): " + ent.relHref, pct);
        });

        if (!allEntries.some(function (e) { return e.properties === "cover-image"; })) {
          // Try finding cover image referenced in first spine XHTML
          for (var si = 0; si < Math.min(2, allEntries.length); si++) {
            if (!allEntries[si].isSpine) continue;
            var xhtmlStr = new TextDecoder().decode(rawBytesList[si]);
            var imgMatch = xhtmlStr.match(/<(?:img|image)[^>]+(?:src|href)=["']([^"']+)["']/i);
            if (imgMatch && imgMatch[1]) {
              var refName = imgMatch[1].split("/").pop().split("?")[0].toLowerCase();
              var matched = allEntries.find(function (e) {
                return !e.isSpine && /^image\//i.test(e.mediaType) && e.zipPath.split("/").pop().toLowerCase() === refName;
              });
              if (matched) {
                matched.properties = "cover-image";
                break;
              }
            }
          }
        }

        if (!allEntries.some(function (e) { return e.properties === "cover-image"; })) {
          var fallbackCoverUrl = getBookCover(book) || getBookCover(manifest) || getBookCover(mResp);
          if (fallbackCoverUrl) {
            try {
              var covBytes = await fetchAssetWithRetry(fallbackCoverUrl);
              if (covBytes && covBytes.length > 64) {
                var isPng = covBytes[0] === 0x89 && covBytes[1] === 0x50;
                var isJpg = covBytes[0] === 0xFF && covBytes[1] === 0xD8;
                if (isPng || isJpg) {
                  var covExt = isPng ? ".png" : ".jpg";
                  var covMime = isPng ? "image/png" : "image/jpeg";
                  allEntries.push({
                    id: "cover_image",
                    zipPath: "OEBPS/cover" + covExt,
                    relHref: "cover" + covExt,
                    url: fallbackCoverUrl,
                    mediaType: covMime,
                    properties: "cover-image",
                    isSpine: false
                  });
                  rawBytesList.push(covBytes);
                }
              }
            } catch (covErr) {}
          }
        }

        if (state.optimizeX4) {
          setStatus("Otimizando capítulos e imagens para o X4...", 82);
          var optEntries = [];
          var optBytes = [];
          for (var oi = 0; oi < allEntries.length; oi++) {
            var oEnt = allEntries[oi];
            var oBuf = rawBytesList[oi];
            if (state.stripFonts && (oEnt.mediaType === "text/css" || /\.css$/i.test(oEnt.zipPath))) {
              oBuf = stripCssFontFaces(oBuf);
              optEntries.push(oEnt);
              optBytes.push(oBuf);
            } else if (isRasterImageMime(oEnt.mediaType, oEnt.zipPath)) {
              var imgOpt = await optimizeImageBytes(oBuf, oEnt.mediaType);
              oEnt.mediaType = imgOpt.mime;
              optEntries.push(oEnt);
              optBytes.push(imgOpt.bytes);
            } else if (oEnt.isSpine && isXhtmlEntry(oEnt.mediaType, oEnt.zipPath)) {
              var parts = splitLargeXhtml(oEnt, oBuf);
              parts.forEach(function (pt) {
                optEntries.push(pt.entry);
                optBytes.push(pt.bytes);
              });
            } else {
              optEntries.push(oEnt);
              optBytes.push(oBuf);
            }
          }
          allEntries = optEntries;
          rawBytesList = optBytes;
        }

        var navHtml = buildNavXhtml(title, manifest.toc, readingOrder);
        var opfXml = buildContentOpf({
          bookId: bookId,
          title: (mode === "sample" ? title + " (Amostra)" : title),
          author: author,
          language: (manifest.metadata && manifest.metadata.language) || "pt-BR",
          identifier: (manifest.metadata && manifest.metadata.identifier) || ("urn:meclivros:" + bookId)
        }, allEntries, allEntries.filter(function (e) { return e.isSpine; }).map(function (e) { return e.id; }));

        var shouldProtect = (mode === "loan" && state.protectLoan && expiresSec && typeof crypto !== "undefined" && crypto.subtle);
        var rawKey = shouldProtect ? crypto.getRandomValues(new Uint8Array(16)) : null;

        setStatus("Empacotando EPUB...", 88);
        var epubBlob = await packEpubBlob(JSZipLib, navHtml, opfXml, allEntries, rawBytesList, rawKey);

        var filename = buildBookFilename(title, author, mode === "sample");
        setStatus("Enviando \"" + filename + "\" para " + state.destDir + "...", 94);
        var savedPath = await uploadEpubToSd(state.destDir, filename, epubBlob);

        if (shouldProtect) {
          var keyRes = await fetch("/api/book-key", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              path: savedPath,
              key: b64EncodeBytes(rawKey),
              expires: expiresSec
            })
          });
          if (!keyRes.ok) {
            setStatus("Firmware sem /api/book-key; salvando sem cifragem (sem baixar de novo)...", 97);
            var plainBlob = await packEpubBlob(JSZipLib, navHtml, opfXml, allEntries, rawBytesList, null);
            savedPath = await uploadEpubToSd(state.destDir, filename, plainBlob);
          }
        }

        if (mode === "loan") {
          await recordLocalLoan(bookId, activeRental, title, author, savedPath, expiresSec);
        }
        if (confirmedPd || mode === "public_domain") {
          await recordPublicBookAccess(book, savedPath);
        }
        await refreshSdFilesList();
        var secs = ((Date.now() - tStart) / 1000).toFixed(1);
        setStatus("Concluído em " + secs + "s! Salvo em " + savedPath, 100);
      } catch (err) {
        setStatus("Erro: " + (err && err.message ? err.message : String(err)));
      } finally {
        state.busy = false;
        state.cancelRequested = false;
        renderAll();
      }
    }

    async function loadMeAndRentals() {
      if (!state.token) {
        state.user = null;
        state.rentals = [];
        state.rentalsOffline = false;
        userInfoEl.textContent = "Sem token configurado — você pode pesquisar e baixar amostras ou domínio público.";
        renderAll();
        return;
      }
      try {
        var me = await mecApi("GET", "/api/backend/auth/me", null, true);
        state.user = (me && me.user) ? me.user : me;
        var name = (state.user && (state.user.name || state.user.fullName || state.user.email)) || "Conta autenticada";
        userInfoEl.textContent = "Conectado: " + name + " | Pasta: " + state.destDir;
      } catch (e) {
        state.user = null;
        userInfoEl.textContent = "Falha na autenticação (" + e.message + "). Verifique seu token em Configurações.";
      }

      try {
        var rData = await mecApi("GET", "/api/backend/rentals?status=active", null, true);
        var fresh = Array.isArray(rData) ? rData : (rData && (rData.rentals || rData.items || rData.data)) || [];
        for (var i = 0; i < fresh.length; i++) {
          var r = fresh[i];
          var bId = getRentalBookId(r);
          var hasTitle = normalizeTitle(r) !== "Sem Titulo";
          var hasAuthor = normalizeAuthor(r) !== "Autor Desconhecido";
          if (bId && (!hasTitle || !hasAuthor)) {
            var cachedMatch = state.rentals.find(function (c) { return getRentalBookId(c) === bId && normalizeTitle(c) !== "Sem Titulo"; })
              || state.searchResults.find(function (s) { return String(s.id) === bId; });
            if (cachedMatch) {
              r.book = cachedMatch.book || cachedMatch;
            } else {
              try {
                var bResp = await mecApi("GET", "/api/backend/books/" + encodeURIComponent(bId), null, true);
                var bObj = (bResp && (bResp.book || bResp.data)) || bResp;
                if (bObj && typeof bObj === "object") r.book = bObj;
              } catch (eb) {}
            }
          }
        }
        state.rentals = fresh;
        state.rentalsOffline = false;
        await saveRentalsCache(fresh);
        await cleanupExpiredOrReturnedLoans(true);
      } catch (e2) {
        state.rentalsOffline = true;
        if (!state.rentals.length) {
          state.rentals = await loadRentalsCache();
        }
        await cleanupExpiredOrReturnedLoans(false);
      }
      renderAll();
    }

    async function runSearch(page) {
      if (state.busy) return;
      state.searchPage = page || 1;
      state.searchQuery = searchInput.value.trim();
      if (state.searchQuery) {
        var filtered = state.recentQueries.filter(function (q) { return q !== state.searchQuery; });
        filtered.unshift(state.searchQuery);
        state.recentQueries = filtered.slice(0, 6);
        saveConfig().catch(function () {});
      }
      state.searchLoading = true;
      renderAll();
      setStatus("Pesquisando no catálogo...", 20);
      try {
        var q = encodeURIComponent(state.searchQuery);
        var data = await mecApi("GET", "/api/backend/books/search?query=" + q + "&page=" + state.searchPage + "&limit=" + DEFAULT_PAGE_SIZE, null, true);
        var books = Array.isArray(data) ? data : (data && (data.books || data.items || data.results || data.data)) || [];
        state.searchResults = books;
        if (books.length) {
          var sampleBook = books[0];
          var detectedCov = getBookCover(sampleBook);
          debugInfoEl.textContent = "Diagnóstico (1º livro): campos=[" + Object.keys(sampleBook || {}).join(", ") + "] | capa=" + (detectedCov || "nenhuma");
        }
        setStatus(books.length ? ("Exibindo " + books.length + " livros (página " + state.searchPage + ").") : "Nenhum livro encontrado para essa pesquisa.");
      } catch (e) {
        state.searchResults = [];
        setStatus("Erro na pesquisa: " + e.message);
      } finally {
        state.searchLoading = false;
        renderAll();
      }
    }

    async function borrowAndDownload(book) {
      if (state.busy) return;
      if (!state.token) {
        setStatus("Configure seu token em Configurações antes de emprestar livros.");
        cfgCard.style.display = "block";
        return;
      }
      var otherActive = state.rentals.find(function (r) {
        return getRentalBookId(r) !== String(book.id);
      });
      if (otherActive) {
        var otherTitle = normalizeTitle(otherActive.book || otherActive);
        var ok = window.confirm(
          "A plataforma permite apenas 1 empréstimo ativo por vez.\n" +
          "Você já está com \"" + otherTitle + "\" emprestado.\n" +
          "Deseja devolver o empréstimo atual e emprestar \"" + normalizeTitle(book) + "\"?"
        );
        if (!ok) return;
        setStatus("Devolvendo empréstimo anterior...", 10);
        await mecApi("POST", "/api/backend/rentals/" + encodeURIComponent(getRentalId(otherActive)) + "/return", {}, true);
        await removeLocalLoanByBookOrRental(getRentalBookId(otherActive), getRentalId(otherActive));
      }

      setStatus("Realizando empréstimo...", 15);
      var chk = await mecApi("POST", "/api/backend/rentals/checkout", { bookId: book.id }, true);
      var createdRental = (chk && (chk.rental || chk.data)) || chk;
      if (createdRental && typeof createdRental === "object") {
        if (!getRentalBookId(createdRental)) createdRental.bookId = book.id;
        if (!createdRental.book) createdRental.book = { id: book.id, title: normalizeTitle(book), author: normalizeAuthor(book) };
        state.rentals = [createdRental];
        await saveRentalsCache(state.rentals);
      }
      await loadMeAndRentals();
      var rental = state.rentals.find(function (r) { return getRentalBookId(r) === String(book.id); });
      if (!rental) throw new Error("Empréstimo realizado, mas não apareceu na lista de ativos.");
      await downloadAndSaveBook(book, "loan", rental);
    }

    var coverQueue = [];
    var coverWorkerRunning = false;
    var coverBlobCache = {};

    function queueCoverProxy(url, imgEl, boxEl, initials) {
      if (coverBlobCache[url]) {
        imgEl.src = coverBlobCache[url];
        return;
      }
      coverQueue.push({ url: url, img: imgEl, box: boxEl, initials: initials });
      if (!coverWorkerRunning) runCoverQueue();
    }

    async function runCoverQueue() {
      coverWorkerRunning = true;
      while (coverQueue.length) {
        if (state.busy) {
          await new Promise(function (r) { setTimeout(r, 500); });
          continue;
        }
        var job = coverQueue.shift();
        try {
          if (coverBlobCache[job.url]) {
            job.img.src = coverBlobCache[job.url];
            continue;
          }
          var bytes = await fetchAssetBytes(job.url);
          if (bytes && bytes.length > 64) {
            var mime = "image/jpeg";
            if (bytes[0] === 0x89 && bytes[1] === 0x50) mime = "image/png";
            else if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) mime = "image/gif";
            else if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) mime = "image/webp";
            var bUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
            coverBlobCache[job.url] = bUrl;
            job.img.src = bUrl;
          } else {
            job.box.innerHTML = "";
            job.box.textContent = job.initials;
          }
        } catch (e) {
          job.box.innerHTML = "";
          job.box.textContent = job.initials;
        }
      }
      coverWorkerRunning = false;
    }

    function renderRecentChips() {
      recentRow.innerHTML = "";
      var suggestions = state.recentQueries.length ? state.recentQueries : ["Machado de Assis", "Dom Casmurro", "Clarice Lispector", "Matemática"];
      var label = node("span", { class: "mec-muted", style: "font-size:12px" }, state.recentQueries.length ? "Recentes:" : "Sugestões:");
      recentRow.appendChild(label);
      suggestions.forEach(function (term) {
        var chip = node("button", { type: "button", class: "mec-chip" }, term);
        chip.addEventListener("click", function () {
          searchInput.value = term;
          clearSearchBtn.style.display = "block";
          runSearch(1);
        });
        recentRow.appendChild(chip);
      });
    }

    function renderBookCard(b, rental, isRentalTab) {
      var title = normalizeTitle(b);
      var author = normalizeAuthor(b);
      var coverUrl = getBookCover(b);
      var desc = getBookDescription(b);
      var pd = isPublicDomainBook(b, null);
      var expSec = rental ? getRentalExpiresSec(rental) : null;
      var expired = expSec && expSec <= Math.floor(Date.now() / 1000);

      var row = node("div", { class: "mec-book" });
      var coverBox = node("div", {
        class: "mec-cover",
        style: "display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#71717a;text-align:center;overflow:hidden;padding:2px"
      });
      var initials = title.split(/\s+/).slice(0, 2).map(function (w) { return w[0] || ""; }).join("").toUpperCase() || "ML";
      if (coverUrl) {
        var initialSrc = coverBlobCache[coverUrl] || coverUrl;
        var img = node("img", {
          src: initialSrc,
          alt: title,
          referrerpolicy: "no-referrer",
          style: "width:100%;height:100%;object-fit:cover;display:block"
        });
        var triedProxy = !!coverBlobCache[coverUrl];
        img.onerror = function () {
          if (!triedProxy && !state.busy) {
            triedProxy = true;
            queueCoverProxy(coverUrl, img, coverBox, initials);
          } else {
            coverBox.innerHTML = "";
            coverBox.textContent = initials;
          }
        };
        coverBox.style.padding = "0";
        coverBox.appendChild(img);
      } else {
        coverBox.textContent = initials;
      }
      row.appendChild(coverBox);

      var body = node("div", { class: "mec-book-body" });
      body.appendChild(node("div", { style: "font-weight:600;font-size:15px" }, title));
      body.appendChild(node("div", { class: "mec-muted", style: "margin-bottom:4px" }, author));

      var expectedFull = buildBookFilename(title, author, false).toLowerCase();
      var onX4 = !!state.sdFiles[expectedFull];
      var isSavedPd = state.savedPublicBooks.some(function (x) { return String(x.id) === String(b.id); });

      var badges = node("div", { style: "margin-bottom:6px" });
      if (pd && !isRentalTab) {
        badges.appendChild(node("span", { class: "mec-badge pd" }, "Domínio Público • Livre"));
      } else if (rental) {
        badges.appendChild(node("span", { class: "mec-badge " + (expired ? "exp" : "loan") },
          (expired ? "Expirado: " : "Emprestado até ") + formatDatePtBr(expSec)
        ));
      } else {
        badges.appendChild(node("span", { class: "mec-badge demo" }, "Sem empréstimo • Amostra"));
      }
      if (onX4) {
        badges.appendChild(node("span", { class: "mec-badge x4" }, "Já no X4"));
      }
      body.appendChild(badges);

      if (desc) {
        var det = node("details", { style: "margin-bottom:6px" });
        det.appendChild(node("summary", { class: "mec-muted", style: "cursor:pointer;font-size:12px" }, "Ver sinopse"));
        det.appendChild(node("p", { class: "mec-muted", style: "margin:4px 0;font-size:12px" }, desc));
        det.addEventListener("toggle", function () {
          if (det.open && pd) {
            recordPublicBookAccess(b, "").then(function () {
              tabSavedPd.textContent = "Públicos Salvos (" + state.savedPublicBooks.length + ")";
            });
          }
        });
        body.appendChild(det);
      }

      var actions = node("div", { class: "mec-row" });
      if (pd && !isRentalTab) {
        var pdBtn = node("button", { type: "button", class: "mec-btn sm" }, onX4 ? "Baixar novamente" : "Baixar EPUB completo");
        pdBtn.disabled = state.busy;
        pdBtn.addEventListener("click", function () { downloadAndSaveBook(b, "public_domain", null); });
        actions.appendChild(pdBtn);

        if (state.activeTab === "saved_pd") {
          var remBtn = node("button", { type: "button", class: "mec-btn sec sm" }, "Remover");
          remBtn.disabled = state.busy;
          remBtn.addEventListener("click", async function () {
            state.savedPublicBooks = state.savedPublicBooks.filter(function (x) { return String(x.id) !== String(b.id); });
            await savePublicBooksList();
            renderAll();
          });
          actions.appendChild(remBtn);
        } else if (!isSavedPd) {
          var pinBtn = node("button", { type: "button", class: "mec-btn sec sm" }, "Salvar acesso");
          pinBtn.disabled = state.busy;
          pinBtn.addEventListener("click", async function () {
            await recordPublicBookAccess(b, "");
            setStatus("\"" + title + "\" salvo em Públicos Salvos.");
            renderAll();
          });
          actions.appendChild(pinBtn);
        }
      } else if (rental) {
        var fullBtn = node("button", { type: "button", class: "mec-btn sm" }, "Baixar EPUB completo");
        fullBtn.disabled = state.busy || !!expired;
        fullBtn.addEventListener("click", function () { downloadAndSaveBook(b, "loan", rental); });
        actions.appendChild(fullBtn);

        if (isRentalTab) {
          var rentalId = getRentalId(rental);
          var extBtn = node("button", { type: "button", class: "mec-btn sec sm" }, "Renovar");
          extBtn.disabled = state.busy;
          extBtn.addEventListener("click", async function () {
            try {
              setStatus("Renovando empréstimo...", 20);
              await mecApi("POST", "/api/backend/rentals/" + encodeURIComponent(rentalId) + "/extend", {}, true);
              await loadMeAndRentals();
              setStatus("Empréstimo renovado.");
            } catch (e) { setStatus("Falha ao renovar: " + e.message); }
          });
          var retBtn = node("button", { type: "button", class: "mec-btn warn sm" }, "Devolver");
          retBtn.disabled = state.busy;
          retBtn.addEventListener("click", async function () {
            if (!window.confirm("Devolver \"" + title + "\" agora?")) return;
            try {
              setStatus("Devolvendo livro...", 20);
              await mecApi("POST", "/api/backend/rentals/" + encodeURIComponent(rentalId) + "/return", {}, true);
              var delCount = await removeLocalLoanByBookOrRental(getRentalBookId(rental), rentalId);
              await loadMeAndRentals();
              setStatus(delCount ? "Livro devolvido e cópia removida do X4." : "Livro devolvido.");
            } catch (e) { setStatus("Falha ao devolver: " + e.message); }
          });
          actions.appendChild(extBtn);
          actions.appendChild(retBtn);
        }
      } else {
        var borrowBtn = node("button", { type: "button", class: "mec-btn sm" }, "Emprestar e baixar");
        borrowBtn.disabled = state.busy;
        borrowBtn.addEventListener("click", function () {
          borrowAndDownload(b).catch(function (err) { setStatus("Erro ao emprestar: " + err.message); });
        });
        var sampleBtn = node("button", { type: "button", class: "mec-btn sec sm" }, "Baixar amostra");
        sampleBtn.disabled = state.busy;
        sampleBtn.addEventListener("click", function () { downloadAndSaveBook(b, "sample", null); });
        actions.appendChild(borrowBtn);
        actions.appendChild(sampleBtn);
      }

      body.appendChild(actions);
      row.appendChild(body);
      return row;
    }

    async function scanMorePublicDomain() {
      if (state.busy) return;
      state.searchLoading = true;
      renderAll();
      var found = state.searchResults.filter(function (b) { return isPublicDomainBook(b, null); });
      var seen = {};
      found.forEach(function (b) { seen[String(b.id)] = true; });
      var page = state.searchPage;
      try {
        for (var step = 0; step < 3 && found.length < 8; step++) {
          page++;
          setStatus("Procurando obras de domínio público (página " + page + ")...", 20 + step * 25);
          var q = encodeURIComponent(state.searchQuery || "");
          var data = await mecApi("GET", "/api/backend/books/search?query=" + q + "&page=" + page + "&limit=" + DEFAULT_PAGE_SIZE, null, true);
          var books = Array.isArray(data) ? data : (data && (data.books || data.items || data.results || data.data)) || [];
          if (!books.length) break;
          books.forEach(function (b) {
            if (!seen[String(b.id)]) {
              seen[String(b.id)] = true;
              state.searchResults.push(b);
              if (isPublicDomainBook(b, null)) found.push(b);
            }
          });
          state.searchPage = page;
        }
        setStatus("Encontradas " + found.length + " obras de domínio público.");
      } catch (e) {
        setStatus("Erro ao buscar domínio público: " + e.message);
      } finally {
        state.searchLoading = false;
        renderAll();
      }
    }

    function renderAll() {
      tabAll.className = "mec-tab" + (state.activeTab === "all" ? " active" : "");
      tabPd.className = "mec-tab" + (state.activeTab === "pd" ? " active" : "");
      tabSavedPd.className = "mec-tab" + (state.activeTab === "saved_pd" ? " active" : "");
      tabRentals.className = "mec-tab" + (state.activeTab === "rentals" ? " active" : "");
      tabSavedPd.textContent = "Públicos Salvos (" + state.savedPublicBooks.length + ")";
      tabRentals.textContent = "Meus Empréstimos (" + state.rentals.length + ")";

      searchBoxEl.style.display = (state.activeTab === "rentals" || state.activeTab === "saved_pd") ? "none" : "block";
      renderRecentChips();

      listEl.innerHTML = "";
      pagerEl.innerHTML = "";

      if (state.activeTab === "saved_pd") {
        if (!state.savedPublicBooks.length) {
          listEl.appendChild(node("p", { class: "mec-muted" }, "Nenhum livro de domínio público acessado ainda. Ao abrir a sinopse, salvar ou baixar uma obra de domínio público, ela aparece aqui automaticamente."));
          return;
        }
        state.savedPublicBooks.forEach(function (b) {
          listEl.appendChild(renderBookCard(b, null, false));
        });
        return;
      }

      if (state.activeTab === "rentals") {
        if (state.rentalsOffline) {
          listEl.appendChild(node("div", { class: "mec-badge exp", style: "margin-bottom:8px" }, "Sem conexão — exibindo empréstimo salvo em cache local"));
        }
        if (!state.token) {
          listEl.appendChild(node("p", { class: "mec-muted" }, "Configure seu token para visualizar e baixar seus empréstimos."));
          return;
        }
        if (!state.rentals.length) {
          listEl.appendChild(node("p", { class: "mec-muted" }, "Nenhum empréstimo ativo no momento."));
          return;
        }
        state.rentals.forEach(function (r) {
          var b = r.book || r;
          listEl.appendChild(renderBookCard({
            id: getRentalBookId(r),
            title: normalizeTitle(b),
            author: normalizeAuthor(b),
            cover: getBookCover(b),
            description: getBookDescription(b)
          }, r, true));
        });
        return;
      }

      if (state.searchLoading) {
        listEl.appendChild(node("p", { class: "mec-muted" }, "Carregando livros..."));
        return;
      }

      var list = state.searchResults.slice();
      if (state.activeTab === "pd") {
        list = list.filter(function (b) { return isPublicDomainBook(b, null); });
      }
      var qLower = (state.searchQuery || "").toLowerCase();
      if (qLower && state.searchMode === "title") {
        var titleMatches = list.filter(function (b) { return normalizeTitle(b).toLowerCase().indexOf(qLower) !== -1; });
        if (titleMatches.length) list = titleMatches;
      } else if (qLower && state.searchMode === "author") {
        var authorMatches = list.filter(function (b) { return normalizeAuthor(b).toLowerCase().indexOf(qLower) !== -1; });
        if (authorMatches.length) list = authorMatches;
      }
      if (state.sortBy === "title") {
        list.sort(function (a, b) { return normalizeTitle(a).localeCompare(normalizeTitle(b), "pt-BR"); });
      } else if (state.sortBy === "author") {
        list.sort(function (a, b) { return normalizeAuthor(a).localeCompare(normalizeAuthor(b), "pt-BR"); });
      }

      if (!list.length) {
        var emptyWrap = node("div");
        emptyWrap.appendChild(node("p", { class: "mec-muted" },
          state.activeTab === "pd" && state.searchResults.length
            ? "Nenhuma obra de domínio público carregada ainda."
            : "Nenhum livro encontrado."
        ));
        if (state.activeTab === "pd") {
          var scanBtn = node("button", { type: "button", class: "mec-btn sm" }, "Buscar mais obras de Domínio Público");
          scanBtn.disabled = state.busy;
          scanBtn.addEventListener("click", scanMorePublicDomain);
          emptyWrap.appendChild(scanBtn);
        }
        listEl.appendChild(emptyWrap);
      } else {
        list.forEach(function (b) {
          var rental = state.rentals.find(function (r) { return getRentalBookId(r) === String(b.id); });
          listEl.appendChild(renderBookCard(b, rental, false));
        });
        if (state.activeTab === "pd") {
          var morePdBtn = node("button", { type: "button", class: "mec-btn sec sm" }, "Carregar mais Domínio Público");
          morePdBtn.disabled = state.busy;
          morePdBtn.addEventListener("click", scanMorePublicDomain);
          pagerEl.appendChild(morePdBtn);
        }
      }

      if (state.searchPage > 1) {
        var prev = node("button", { type: "button", class: "mec-btn sec sm" }, "Página anterior");
        prev.disabled = state.busy;
        prev.addEventListener("click", function () { runSearch(state.searchPage - 1); });
        pagerEl.appendChild(prev);
      } else {
        pagerEl.appendChild(node("span"));
      }
      if (state.searchResults.length >= DEFAULT_PAGE_SIZE) {
        var next = node("button", { type: "button", class: "mec-btn sec sm" }, "Próxima página");
        next.disabled = state.busy;
        next.addEventListener("click", function () { runSearch(state.searchPage + 1); });
        pagerEl.appendChild(next);
      }
    }

    tabAll.addEventListener("click", function () { state.activeTab = "all"; renderAll(); });
    tabPd.addEventListener("click", function () { state.activeTab = "pd"; renderAll(); });
    tabSavedPd.addEventListener("click", function () { state.activeTab = "saved_pd"; renderAll(); });
    tabRentals.addEventListener("click", function () { state.activeTab = "rentals"; renderAll(); });
    searchModeSel.addEventListener("change", function () {
      state.searchMode = searchModeSel.value;
      renderAll();
    });
    sortSel.addEventListener("change", function () {
      state.sortBy = sortSel.value;
      renderAll();
    });

    cancelBtn.addEventListener("click", function () {
      state.cancelRequested = true;
      setStatus("Cancelando download...", 0);
    });

    searchInput.addEventListener("input", function () {
      clearSearchBtn.style.display = searchInput.value ? "block" : "none";
    });
    clearSearchBtn.addEventListener("click", function () {
      searchInput.value = "";
      clearSearchBtn.style.display = "none";
      runSearch(1);
    });
    searchBtn.addEventListener("click", function () { runSearch(1); });
    searchInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") runSearch(1);
    });

    saveBtn.addEventListener("click", async function () {
      var tVal = tokenInput.value.trim();
      var rVal = refreshInput.value.trim();
      if (tVal && tVal !== "********") state.token = tVal;
      if (rVal && rVal !== "********") state.refreshToken = rVal;
      state.destDir = "/" + (destInput.value.trim() || "Books").replace(/^\/+|\/+$/g, "");
      state.protectLoan = !!protectCheck.checked;
      state.optimizeX4 = !!optCheck.checked;
      state.stripFonts = !!fontCheck.checked;
      try {
        await saveConfig();
        setStatus("Configurações salvas.");
        cfgCard.style.display = "none";
        await loadMeAndRentals();
      } catch (e) {
        setStatus("Falha ao salvar: " + e.message);
      }
    });

    verifyBtn.addEventListener("click", function () { loadMeAndRentals(); });
    clearTokenBtn.addEventListener("click", async function () {
      state.token = "";
      state.refreshToken = "";
      tokenInput.value = "";
      refreshInput.value = "";
      try {
        await saveConfig(true);
        setStatus("Token removido.");
        await loadMeAndRentals();
      } catch (e) {
        setStatus("Falha ao remover token: " + e.message);
      }
    });

    await loadConfig();
    await loadPublicBooksList();
    await loadLocalLoans();
    renderAll();
    loadMeAndRentals().then(function () {
      return runSearch(1);
    }).then(function () {
      refreshSdFilesList().then(renderAll);
    });
  });
})();
