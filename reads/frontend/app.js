/* ==============================================
   Reads as Deeds — Frontend App
   ============================================== */

const API = "https://i0u0tcrbfb.execute-api.us-west-2.amazonaws.com";

// --- State ---
let currentUser = null;    // { id, username, display_name }
let viewingUser = null;    // username we're viewing
let bookData = [];         // [{ year, goal, books: [...] }]
let displayName = "";
let searchFilter = "";

// --- Token Management ---

function getToken() {
  return localStorage.getItem("reads_token") || "";
}

function setToken(token) {
  if (token) {
    localStorage.setItem("reads_token", token);
  } else {
    localStorage.removeItem("reads_token");
  }
}

// --- Helpers ---

function qs(sel) { return document.querySelector(sel); }
function $$(sel) { return document.querySelectorAll(sel); }

function errorDetail(err) {
  if (!err) return "Request failed";
  if (typeof err === "string") return err;
  if (Array.isArray(err.detail)) {
    return err.detail.map(d => d.msg || d.message || JSON.stringify(d)).filter(Boolean).join(" ") || "Request failed";
  }
  if (typeof err.detail === "string") return err.detail;
  return err.message || "Request failed";
}

async function api(path, opts = {}) {
  const url = `${API}${path}`;
  const headers = { ...(opts.headers || {}) };
  // Avoid Content-Type on bodyless GETs — it forces a CORS preflight for every lookup.
  if (opts.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const token = getToken();
  if (token) {
    headers["Authorization"] = "Bearer " + token;
  }
  const res = await fetch(url, { ...opts, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Request failed" }));
    const error = new Error(errorDetail(err));
    error.status = res.status;
    throw error;
  }
  if (res.status === 204) return null;
  return res.json();
}

/** Strip separators and uppercase ISBN-10 check digit X. */
function normalizeIsbn(raw) {
  return String(raw || "").replace(/[^0-9Xx]/g, "").toUpperCase();
}

function isbnCheckOk(isbn) {
  if (!isbn) return false;
  if (isbn.length === 10) {
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      const d = isbn.charCodeAt(i) - 48;
      if (d < 0 || d > 9) return false;
      sum += d * (10 - i);
    }
    const check = isbn[9] === "X" ? 10 : isbn.charCodeAt(9) - 48;
    if (check < 0 || check > 10) return false;
    return (sum + check) % 11 === 0;
  }
  if (isbn.length === 13) {
    if (!/^\d{13}$/.test(isbn)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      sum += (isbn.charCodeAt(i) - 48) * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    return check === (isbn.charCodeAt(12) - 48);
  }
  return false;
}

function authorsFromOpenLibrary(data) {
  if (!data) return "";
  if (Array.isArray(data.authors) && data.authors.length) {
    // Prefer display names only — edition JSON often has { key: "/authors/…" } with no name.
    const names = data.authors.map(a => (a && a.name ? String(a.name).trim() : "")).filter(Boolean);
    if (names.length) return names.join(", ");
  }
  if (Array.isArray(data.by_statement) && data.by_statement.length) return data.by_statement.join(", ");
  if (typeof data.by_statement === "string") return data.by_statement;
  return "";
}

/** Browser-side Open Library lookup when the Reads API cannot resolve an ISBN. */
async function lookupIsbnOpenLibrary(isbn) {
  const bib = await fetch(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`
  );
  if (!bib.ok) throw new Error("Open Library lookup failed.");
  const map = await bib.json();
  const entry = map[`ISBN:${isbn}`];
  if (!entry || !entry.title) {
    // Direct ISBN endpoint as a second chance (follows redirect to edition JSON).
    const direct = await fetch(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`);
    if (!direct.ok) return null;
    const data = await direct.json();
    if (!data || !data.title) return null;
    let author = authorsFromOpenLibrary(data);
    if (!author && Array.isArray(data.authors)) {
      // Edition docs often only have author keys; leave Unknown rather than blocking add.
      author = "Unknown";
    }
    const coverId = Array.isArray(data.covers) && data.covers.length ? data.covers[0] : null;
    const coverUrl = coverId
      ? `https://covers.openlibrary.org/b/id/${encodeURIComponent(String(coverId))}-L.jpg`
      : `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-L.jpg`;
    return {
      title: data.title,
      author: author || "Unknown",
      isbn,
      genre: Array.isArray(data.subjects) ? data.subjects.slice(0, 3).map(s => s.name || s).join(", ") : "",
      tldr: typeof data.description === "string" ? data.description.slice(0, 280) : (data.description?.value || "").slice(0, 280),
      cover_url: safeHttpsUrl(coverUrl),
      page_count: data.number_of_pages || 0,
      published_date: data.publish_date || "",
    };
  }
  const cover = entry.cover || {};
  const coverUrl = safeHttpsUrl(cover.large || cover.medium || cover.small)
    || `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-L.jpg`;
  return {
    title: entry.title,
    author: authorsFromOpenLibrary(entry) || "Unknown",
    isbn,
    genre: Array.isArray(entry.subjects) ? entry.subjects.slice(0, 3).map(s => s.name || s).join(", ") : "",
    tldr: (entry.excerpts && entry.excerpts[0] && entry.excerpts[0].text) || "",
    cover_url: safeHttpsUrl(coverUrl),
    page_count: entry.number_of_pages || 0,
    published_date: entry.publish_date || "",
  };
}

function showToast(msg) {
  let toast = qs(".toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add("show");
  setTimeout(function () { toast.classList.remove("show"); }, 2500);
}

function escapeHtml(str) {
  // Explicit entity encoding — textContent→innerHTML does not encode quotes,
  // which is unsafe when the result is placed inside HTML attributes (e.g. alt="...").
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Allow only http(s) image/link URLs for HTML attribute sinks (blocks javascript:/data: XSS).
 *  http is upgraded to https so Open Library / Google Books thumbnails still work. */
function safeHttpsUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    const u = new URL(value);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:") return "";
    // Reject credentials in the URL authority.
    if (u.username || u.password) return "";
    return u.href;
  } catch {
    return "";
  }
}

/** Normalized ISBN safe for query-string / path use, or "" if invalid. */
function safeIsbn(raw) {
  const isbn = normalizeIsbn(raw);
  return isbnCheckOk(isbn) ? isbn : "";
}

function attrUrl(raw) {
  return escapeHtml(safeHttpsUrl(raw));
}

// --- Auth ---

async function checkAuth() {
  const token = getToken();
  if (!token) {
    currentUser = null;
    updateAuthUI();
    return;
  }
  try {
    const data = await api("/api/auth/me");
    currentUser = data.user;
  } catch {
    currentUser = null;
    setToken(null);
  }
  updateAuthUI();
}

function updateAuthUI() {
  const loggedOut = qs("#user-nav-loggedout");
  const loggedIn = qs("#user-nav-loggedin");
  const addBtn = qs("#btn-add-book");

  if (currentUser) {
    loggedOut.style.display = "none";
    loggedIn.style.display = "flex";
    qs("#user-display-name").textContent = currentUser.display_name;
    addBtn.style.display = "inline-flex";
  } else {
    loggedOut.style.display = "flex";
    loggedIn.style.display = "none";
    addBtn.style.display = "none";
  }
}

function openAuthModal(mode = "login") {
  const modal = qs("#auth-modal");
  const title = qs("#auth-modal-title");
  const displayField = qs("#auth-display-name-field");
  const submitBtn = qs("#auth-submit-btn");
  const toggleText = qs("#auth-toggle-text");
  const toggleLink = qs("#auth-toggle-link");
  const error = qs("#auth-error");

  error.style.display = "none";
  modal.style.display = "flex";
  modal.dataset.mode = mode;

  if (mode === "signup") {
    title.textContent = "Create Account";
    displayField.style.display = "block";
    submitBtn.textContent = "Create Account";
    toggleText.textContent = "Already have an account?";
    toggleLink.textContent = "Sign in";
  } else {
    title.textContent = "Sign In";
    displayField.style.display = "none";
    submitBtn.textContent = "Sign In";
    toggleText.textContent = "Don't have an account?";
    toggleLink.textContent = "Create one";
  }
}

function closeAuthModal() {
  qs("#auth-modal").style.display = "none";
  qs("#auth-form").reset();
  qs("#auth-error").style.display = "none";
}

async function handleAuth(e) {
  e.preventDefault();
  const modal = qs("#auth-modal");
  const mode = modal.dataset.mode;
  const username = qs("#auth-username").value.trim();
  const password = qs("#auth-password").value;
  const error = qs("#auth-error");

  error.style.display = "none";

  try {
    let data;
    if (mode === "signup") {
      const displayNameVal = qs("#auth-display").value.trim();
      if (!displayNameVal) {
        error.textContent = "Display name is required.";
        error.style.display = "block";
        return;
      }
      data = await api("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({ username, password, display_name: displayNameVal }),
      });
    } else {
      data = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
    }

    // Store token from response
    if (data.token) {
      setToken(data.token);
    }
    if (data.user) {
      currentUser = data.user;
    }

    closeAuthModal();
    updateAuthUI();

    // Switch to viewing own books
    if (currentUser) {
      viewingUser = currentUser.username;
    }
    await loadUsers();
    await loadBooks();
    showToast(mode === "signup" ? "Account created." : "Signed in.");
  } catch (err) {
    error.textContent = err.message;
    error.style.display = "block";
  }
}

async function handleLogout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch { /* ok */ }
  setToken(null);
  currentUser = null;
  updateAuthUI();
  await loadBooks();
  showToast("Signed out.");
}

// --- Users ---

async function loadUsers() {
  try {
    const data = await api("/api/users");
    const select = qs("#user-select");
    select.innerHTML = "";
    data.users.forEach(u => {
      const opt = document.createElement("option");
      opt.value = u.username;
      opt.textContent = `${u.display_name} (${u.book_count} books)`;
      select.appendChild(opt);
    });
    if (viewingUser) {
      select.value = viewingUser;
    } else if (data.users.length > 0) {
      viewingUser = data.users[0].username;
      select.value = viewingUser;
    }
  } catch { /* ok */ }
}

// --- Books ---

async function loadBooks() {
  const container = qs("#books-list");
  container.innerHTML = '<div style="text-align:center;padding:3em;"><div class="spinner"></div></div>';

  try {
    const params = viewingUser ? `?username=${encodeURIComponent(viewingUser)}` : "";
    const data = await api(`/api/books${params}`);
    bookData = data.years || [];
    displayName = data.display_name || "";
    renderBooks();
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><h3>No books yet</h3><p>${escapeHtml(err.message)}</p></div>`;
  }
}

function renderBooks() {
  const container = qs("#books-list");
  container.innerHTML = "";

  const isOwner = currentUser && viewingUser === currentUser.username;

  // Find most recent year data for progress
  const mostRecentYearData = bookData.length > 0 ? bookData[0] : null;

  // Progress bar
  if (mostRecentYearData) {
    const scored = mostRecentYearData.books.filter(b => b.score !== null && b.score !== undefined && b.score > 0).length;
    const goal = mostRecentYearData.goal || 12;
    const pct = Math.min(100, Math.round((scored / goal) * 100));

    const prog = document.createElement("div");
    prog.className = "progress-container";
    prog.innerHTML = `
      <div class="progress-bar" style="width: 0%"></div>
      <div class="progress-text">Books read: ${scored} of ${goal} (${pct}%)</div>
    `;
    container.appendChild(prog);

    // Animate
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        prog.querySelector(".progress-bar").style.width = pct + "%";
      });
    });
  }

  // Filter
  const filter = searchFilter.toLowerCase();

  let anyBooks = false;

  bookData.forEach(yearData => {
    const filtered = yearData.books.filter(b => {
      if (!filter) return true;
      const str = `${b.title} ${b.author} ${b.genre || ""} ${b.tldr || ""}`.toLowerCase();
      return str.includes(filter);
    });
    if (filtered.length === 0 && !filter) {
      // Show year even if empty when not filtering
    } else if (filtered.length === 0) {
      return;
    }

    anyBooks = true;

    const yearDiv = document.createElement("div");
    yearDiv.className = "book-year";
    yearDiv.innerHTML = `${yearData.year}`;
    if (isOwner) {
      yearDiv.innerHTML += `<span class="year-goal-edit" data-year="${yearData.year}" data-goal="${yearData.goal}">(Goal: ${yearData.goal} &#9998;)</span>`;
    } else {
      yearDiv.innerHTML += `<span class="year-goal-edit" style="cursor:default;">(Goal: ${yearData.goal})</span>`;
    }
    container.appendChild(yearDiv);

    const grid = document.createElement("div");
    grid.className = "books-grid";
    container.appendChild(grid);

    if (filtered.length === 0) {
      grid.innerHTML = '<div class="empty-state"><p>No books yet this year.</p></div>';
      return;
    }

    filtered.forEach(b => {
      const card = document.createElement("div");
      card.className = "book-item";

      const isbn = safeIsbn(b.isbn);
      const scoreHtml = b.score != null && b.score > 0
        ? `<span class="book-score">${escapeHtml(String(b.score))} / 100</span>`
        : `<span class="book-score" style="opacity:0.4;">Unrated</span>`;

      const coverSrc = attrUrl(getCoverSrc(b));
      const isbnQ = isbn ? encodeURIComponent(isbn) : "";

      const formatLabel = b.format && b.format !== "book" ? b.format : "";
      const formatHtml = formatLabel ? `<span class="book-format">${escapeHtml(formatLabel)}</span>` : "";

      card.innerHTML = `
        <img class="book-cover" width="90" height="135"
             src="${coverSrc || 'https://via.placeholder.com/90x135?text=...'}"
             alt="${escapeHtml(b.title)} cover"
             loading="lazy"
             onerror="this.onerror=null;this.src='https://via.placeholder.com/90x135?text=No+Cover';">
        <div class="book-info">
          <div class="book-title">${escapeHtml(b.title)}</div>
          <div class="book-meta">
            <strong>${escapeHtml(b.author)}</strong><br>
            ${scoreHtml} ${formatHtml}<br>
            ${b.genre ? escapeHtml(b.genre) : ""}
          </div>
          ${b.tldr ? `<div class="book-tldr">${escapeHtml(b.tldr)}</div>` : ""}
          <div class="book-links">
            ${isbnQ ? `<a href="https://www.amazon.com/s?k=${escapeHtml(isbnQ)}" target="_blank" rel="noopener noreferrer">Amazon</a>` : ""}
            ${isbnQ ? `<a href="https://www.kobo.com/search?Query=${escapeHtml(isbnQ)}" target="_blank" rel="noopener noreferrer">Kobo</a>` : ""}
          </div>
        </div>
        ${isOwner ? `<div class="book-actions">
          <button class="btn-edit btn-sm" data-edit="${escapeHtml(b.id)}" title="Edit">&#9998;</button>
          <button class="btn-danger btn-sm" data-delete="${escapeHtml(b.id)}" title="Remove">&#10005;</button>
        </div>` : ""}
      `;
      grid.appendChild(card);

      // Fetch cover by title/author (and ISBN when valid) if the primary image is missing/tiny
      const img = card.querySelector(".book-cover");
      function tryGoogleFallback() {
        if (!b.title && !b.author && !isbn) return;
        fetchCover(isbn, b.title, b.author).then(function (url) {
          const safe = safeHttpsUrl(url);
          if (safe) img.src = safe;
        });
      }
      img.addEventListener("error", function () {
        img.onerror = null;
        tryGoogleFallback();
      }, { once: true });
      // Open Library returns a valid 1x1 image (not a 404) for missing covers
      img.addEventListener("load", function () {
        if (img.naturalWidth <= 1 || img.naturalHeight <= 1) {
          tryGoogleFallback();
        }
      }, { once: true });
    });
  });

  if (!anyBooks && filter) {
    container.innerHTML += '<div class="empty-state"><h3>No matches</h3><p>Try a different search.</p></div>';
  } else if (!anyBooks) {
    container.innerHTML += '<div class="empty-state"><h3>No books yet</h3><p>Add your first book to get started.</p></div>';
  }

  // Wire edit buttons
  container.querySelectorAll("[data-edit]").forEach(btn => {
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      const id = btn.dataset.edit;
      // Find the book in bookData
      for (const yd of bookData) {
        for (const bk of yd.books) {
          if (bk.id === id) {
            openEditBookModal(bk, yd.year);
            return;
          }
        }
      }
    });
  });

  // Wire delete buttons
  container.querySelectorAll("[data-delete]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.delete;
      if (!confirm("Remove this book?")) return;
      try {
        await api(`/api/books/${id}`, { method: "DELETE" });
        await loadBooks();
        showToast("Book removed.");
      } catch (err) {
        showToast("Error: " + err.message);
      }
    });
  });

  // Wire goal edit
  if (isOwner) {
    container.querySelectorAll(".year-goal-edit").forEach(el => {
      el.addEventListener("click", async () => {
        const year = parseInt(el.dataset.year);
        const current = parseInt(el.dataset.goal);
        const newGoal = prompt(`Set reading goal for ${year}:`, current);
        if (!newGoal || isNaN(parseInt(newGoal))) return;
        try {
          await api("/api/goals", {
            method: "PUT",
            body: JSON.stringify({ year, goal: parseInt(newGoal) }),
          });
          await loadBooks();
          showToast("Goal updated.");
        } catch (err) {
          showToast("Error: " + err.message);
        }
      });
    });
  }
}

// Build cover URL: prefer stored https URL, else Open Library by validated ISBN
function getCoverSrc(book) {
  const stored = safeHttpsUrl(book.cover_url);
  if (stored) return stored;
  const isbn = safeIsbn(book.isbn);
  if (isbn) return `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg`;
  return "";
}

// Cover fetcher (client-side fallback)
// Open Library returns a 200-OK 1x1 placeholder for missing ISBN covers,
// so we have to re-derive via title+author search to get a real cover_i.
// Order: Open Library title search -> Google Books (last resort, often 429s).
const coverCache = {};

async function fetchOLByTitleAuthor(title, author) {
  try {
    const q = encodeURIComponent(`${title} ${author}`);
    const res = await fetch(`https://openlibrary.org/search.json?q=${q}&limit=5`);
    if (!res.ok) return null;
    const data = await res.json();
    const docs = (data && data.docs) || [];
    for (const d of docs) {
      if (d.cover_i) {
        return `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`;
      }
    }
  } catch { /* ok */ }
  return null;
}

async function fetchGoogleBooks(isbn, title, author) {
  try {
    const q = isbn ? `isbn:${isbn}` : `${title} ${author}`;
    const res = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.items && data.items.length) {
      const links = data.items[0].volumeInfo && data.items[0].volumeInfo.imageLinks;
      if (links) {
        const url = (links.thumbnail || links.smallThumbnail || "").replace("http://", "https://");
        if (url) return url;
      }
    }
  } catch { /* ok */ }
  return null;
}

async function fetchCover(isbn, title, author) {
  const key = isbn || `${title}-${author}`;
  if (coverCache[key] !== undefined) return coverCache[key];
  // Try Open Library title search first — no rate limiting from browser IPs
  let url = safeHttpsUrl(await fetchOLByTitleAuthor(title, author));
  // Last resort: Google Books (often rate-limited)
  if (!url) url = safeHttpsUrl(await fetchGoogleBooks(isbn, title, author));
  coverCache[key] = url || null;
  return url || null;
}

// --- Add Book Modal ---

let pendingBook = null;  // book data ready to add
/** Bumped when a newer search starts, the tab changes, or the modal resets — ignore stale awaits. */
let addBookLookupGen = 0;

function beginAddBookLookup() {
  addBookLookupGen += 1;
  return addBookLookupGen;
}

function shouldApplyAddBookLookup(gen) {
  return gen === addBookLookupGen;
}

/** Apply a lookup/manual preview only if this generation is still current. */
function applyAddBookPreview(gen, book) {
  if (!shouldApplyAddBookLookup(gen)) return false;
  showBookPreview(book);
  return true;
}

function openAddBookModal() {
  if (!currentUser) {
    openAuthModal("login");
    return;
  }
  const modal = qs("#add-book-modal");
  modal.style.display = "flex";
  resetAddBookModal();
}

function closeAddBookModal() {
  qs("#add-book-modal").style.display = "none";
  resetAddBookModal();
}

function resetAddBookModal() {
  beginAddBookLookup(); // invalidate any in-flight ISBN/title lookups
  qs("#isbn-input").value = "";
  qs("#title-input").value = "";
  qs("#title-results").style.display = "none";
  qs("#title-results").innerHTML = "";
  qs("#book-preview").style.display = "none";
  qs("#search-status").style.display = "none";
  hideManualFallbackBtn();
  const manualForm = qs("#manual-book-form");
  if (manualForm) manualForm.reset();
  qs("#confirm-score").value = "";
  qs("#confirm-year").value = new Date().getFullYear();
  qs("#confirm-format").value = "book";
  pendingBook = null;
  setActiveTab("isbn", { preserveLookupGen: true });
}

function setActiveTab(tabName, opts = {}) {
  if (!opts.preserveLookupGen) beginAddBookLookup();
  $$(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tabName));
  $$("#tab-isbn, #tab-title, #tab-manual").forEach(p => { if (p) p.style.display = "none"; });
  const panel = qs(`#tab-${tabName}`);
  if (panel) panel.style.display = "block";
  qs("#book-preview").style.display = "none";
  qs("#search-status").style.display = "none";
  hideManualFallbackBtn();
}

function showSearchStatus(msg, type = "loading") {
  const el = qs("#search-status");
  el.textContent = msg;
  el.className = `search-status ${type}`;
  el.style.display = "block";
}

function showManualFallbackBtn() {
  const btn = qs("#search-manual-btn");
  if (btn) btn.style.display = "block";
}

function hideManualFallbackBtn() {
  const btn = qs("#search-manual-btn");
  if (btn) btn.style.display = "none";
}

async function lookupIsbn(isbn) {
  try {
    return await api(`/api/search/isbn/${encodeURIComponent(isbn)}`);
  } catch (err) {
    // API often returns 422 "invalid" for both bad check digits and not-found.
    // Fall back to Open Library directly so real ISBNs still resolve.
    if (err.status === 503) throw err;
    const fallback = await lookupIsbnOpenLibrary(isbn);
    if (fallback) return fallback;
    throw err;
  }
}

async function handleISBNSearch(e) {
  e.preventDefault();
  const raw = qs("#isbn-input").value.trim();
  const isbn = normalizeIsbn(raw);
  if (!isbn) return;

  const gen = beginAddBookLookup();
  hideManualFallbackBtn();
  showSearchStatus("Looking up ISBN...", "loading");
  qs("#book-preview").style.display = "none";

  if (!isbnCheckOk(isbn)) {
    if (!shouldApplyAddBookLookup(gen)) return;
    showSearchStatus("Please check the ISBN. Enter a valid 10- or 13-digit ISBN, or use Manual Entry.", "error");
    showManualFallbackBtn();
    return;
  }

  try {
    const data = await lookupIsbn(isbn);
    if (!shouldApplyAddBookLookup(gen)) return;
    if (!data || !data.title) {
      showSearchStatus("No book found for that ISBN. Try Manual Entry.", "error");
      showManualFallbackBtn();
      return;
    }
    // Prefer the normalized ISBN the user entered when the API omits it.
    if (!data.isbn) data.isbn = isbn;
    applyAddBookPreview(gen, data);
    qs("#search-status").style.display = "none";
    hideManualFallbackBtn();
  } catch (err) {
    if (!shouldApplyAddBookLookup(gen)) return;
    showSearchStatus(err.message || "ISBN lookup failed.", "error");
    showManualFallbackBtn();
  }
}

async function handleManualBook(e) {
  e.preventDefault();
  const title = qs("#manual-title").value.trim();
  const author = qs("#manual-author").value.trim();
  if (!title || !author) {
    showSearchStatus("Title and author are required.", "error");
    return;
  }
  const isbnRaw = qs("#manual-isbn").value.trim();
  const isbn = normalizeIsbn(isbnRaw);
  if (isbnRaw && !isbnCheckOk(isbn)) {
    showSearchStatus("That ISBN does not look valid. Clear it or correct it.", "error");
    return;
  }
  // Bump generation so an in-flight ISBN/title lookup cannot overwrite this preview.
  const gen = beginAddBookLookup();
  applyAddBookPreview(gen, {
    title,
    author,
    isbn: isbn || "",
    genre: qs("#manual-genre").value.trim(),
    tldr: "",
    cover_url: isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg` : "",
    page_count: 0,
    published_date: "",
  });
  qs("#search-status").style.display = "none";
  hideManualFallbackBtn();
}

async function handleTitleSearch(e) {
  e.preventDefault();
  const q = qs("#title-input").value.trim();
  if (!q) return;

  const gen = beginAddBookLookup();
  hideManualFallbackBtn();
  showSearchStatus("Searching...", "loading");
  qs("#title-results").style.display = "none";
  qs("#book-preview").style.display = "none";

  try {
    const data = await api(`/api/search/title?q=${encodeURIComponent(q)}`);
    if (!shouldApplyAddBookLookup(gen)) return;
    if (!data.results || data.results.length === 0) {
      showSearchStatus("No books found. Try different keywords, or use Manual Entry.", "error");
      showManualFallbackBtn();
      return;
    }
    qs("#search-status").style.display = "none";
    hideManualFallbackBtn();
    renderSearchResults(data.results);
  } catch (err) {
    if (!shouldApplyAddBookLookup(gen)) return;
    showSearchStatus(err.message, "error");
    showManualFallbackBtn();
  }
}

function renderSearchResults(results) {
  const container = qs("#title-results");
  container.innerHTML = "";
  container.style.display = "flex";

  results.forEach(book => {
    const item = document.createElement("div");
    item.className = "search-result-item";
    const cover = attrUrl(book.cover_url) || "https://via.placeholder.com/40x60?text=?";
    item.innerHTML = `
      <img src="${cover}" alt="" loading="lazy">
      <div class="search-result-info">
        <h4>${escapeHtml(book.title)}</h4>
        <p>${escapeHtml(book.author)}${book.published_date ? ` &middot; ${escapeHtml(book.published_date)}` : ""}</p>
      </div>
    `;
    item.addEventListener("click", () => {
      container.style.display = "none";
      showBookPreview(book);
    });
    container.appendChild(item);
  });
}

function showBookPreview(book) {
  pendingBook = {
    ...book,
    isbn: safeIsbn(book.isbn),
    cover_url: safeHttpsUrl(book.cover_url),
  };
  const preview = qs("#book-preview");
  preview.style.display = "block";

  qs("#preview-cover").src = pendingBook.cover_url || "https://via.placeholder.com/80x120?text=No+Cover";
  qs("#preview-title").textContent = book.title || "";
  qs("#preview-author").textContent = book.author || "";
  qs("#preview-genre").textContent = book.genre || "No genre";
  qs("#preview-tldr").textContent = book.tldr || "";
  qs("#confirm-year").value = new Date().getFullYear();
}

async function handleConfirmAdd() {
  if (!pendingBook || !currentUser) return;

  const score = qs("#confirm-score").value;
  const year = parseInt(qs("#confirm-year").value) || new Date().getFullYear();
  const format = qs("#confirm-format").value || "book";

  try {
    await api("/api/books", {
      method: "POST",
      body: JSON.stringify({
        title: pendingBook.title,
        author: pendingBook.author,
        score: score ? parseInt(score) : null,
        genre: pendingBook.genre || "",
        isbn: pendingBook.isbn || "",
        tldr: pendingBook.tldr || "",
        cover_url: pendingBook.cover_url || "",
        year: year,
        format: format,
      }),
    });
    const addedTitle = pendingBook.title;
    closeAddBookModal();
    await loadBooks();
    showToast(`"${addedTitle}" added.`);
  } catch (err) {
    showToast("Error: " + err.message);
  }
}

// --- Edit Book Modal ---

let editingBookId = null;

function openEditBookModal(book, year) {
  editingBookId = book.id;
  qs("#edit-title").value = book.title || "";
  qs("#edit-author").value = book.author || "";
  qs("#edit-score").value = (book.score != null && book.score > 0) ? book.score : "";
  qs("#edit-year").value = year || new Date().getFullYear();
  qs("#edit-format").value = book.format || "book";
  qs("#edit-genre").value = book.genre || "";
  qs("#edit-tldr").value = book.tldr || "";
  qs("#edit-book-modal").style.display = "flex";
}

function closeEditBookModal() {
  qs("#edit-book-modal").style.display = "none";
  qs("#edit-book-form").reset();
  editingBookId = null;
}

async function handleEditBook(e) {
  e.preventDefault();
  if (!editingBookId || !currentUser) return;

  const title = qs("#edit-title").value.trim();
  const author = qs("#edit-author").value.trim();
  const scoreVal = qs("#edit-score").value;
  const year = parseInt(qs("#edit-year").value) || new Date().getFullYear();
  const format = qs("#edit-format").value || "book";
  const genre = qs("#edit-genre").value.trim();
  const tldr = qs("#edit-tldr").value.trim();

  if (!title || !author) {
    showToast("Title and author are required.");
    return;
  }

  try {
    await api("/api/books/" + encodeURIComponent(editingBookId), {
      method: "PUT",
      body: JSON.stringify({
        title: title,
        author: author,
        score: scoreVal ? parseInt(scoreVal) : null,
        year: year,
        format: format,
        genre: genre,
        tldr: tldr,
      }),
    });
    closeEditBookModal();
    await loadBooks();
    showToast("Book updated.");
  } catch (err) {
    showToast("Error: " + err.message);
  }
}

// --- Wishlist & AI ---

let wishlistData = [];        // [{id,title,author,...,priority,source}]
let aiSuggestions = [];       // last AI result
let currentView = "reads";    // "reads" | "wishlist"

function switchView(v) {
  currentView = v;
  $$(".page-tab").forEach(t => t.classList.toggle("active", t.dataset.view === v));
  qs("#view-reads").style.display = v === "reads" ? "" : "none";
  qs("#view-wishlist").style.display = v === "wishlist" ? "" : "none";
  if (v === "wishlist") {
    refreshWishlistUI();
  }
}

function refreshWishlistUI() {
  // Show whose wishlist we're viewing
  qs("#wish-viewing-name").textContent = displayName || (viewingUser || "");

  const isOwner = currentUser && viewingUser === currentUser.username;
  qs("#btn-add-wish").style.display = isOwner ? "inline-flex" : "none";
  qs("#ai-controls").style.display = isOwner ? "block" : "none";
  qs("#ai-locked-msg").style.display = isOwner ? "none" : "block";
  if (!isOwner) {
    qs("#ai-locked-msg").textContent = currentUser
      ? "Switch to your own profile to get personalized AI suggestions."
      : "Sign in to get personalized AI suggestions.";
  }
  loadWishlist();
}

async function loadWishlist() {
  const container = qs("#wishlist-list");
  container.innerHTML = '<div style="text-align:center;padding:2em;"><div class="spinner"></div></div>';
  try {
    const params = viewingUser ? `?username=${encodeURIComponent(viewingUser)}` : "";
    const data = await api(`/api/wishlist${params}`);
    wishlistData = data.wishes || [];
    renderWishlist();
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
  }
}

const PRIORITY_LABELS = { 0: "Someday", 1: "Sometime", 2: "Next up", 3: "Top of the list" };

function renderWishlist() {
  const container = qs("#wishlist-list");
  container.innerHTML = "";
  const isOwner = currentUser && viewingUser === currentUser.username;

  if (wishlistData.length === 0) {
    container.innerHTML = `<div class="empty-state"><h3>Nothing queued yet</h3><p>${isOwner ? "Add a book or accept an AI suggestion to start your Read Next list." : "This reader hasn't added anything yet."}</p></div>`;
    return;
  }

  wishlistData.forEach(w => {
    const card = document.createElement("div");
    card.className = "wish-item";
    const cover = attrUrl(getCoverSrc(w));
    const pLabel = PRIORITY_LABELS[w.priority] || "Someday";
    const priorityClass = Number.isFinite(Number(w.priority)) ? Number(w.priority) : 0;
    card.innerHTML = `
      <img class="book-cover" width="72" height="108"
           src="${cover || 'https://via.placeholder.com/72x108?text=...'}"
           alt="${escapeHtml(w.title)} cover"
           loading="lazy"
           onerror="this.onerror=null;this.src='https://via.placeholder.com/72x108?text=No+Cover';">
      <div class="wish-info">
        <div class="book-title">${escapeHtml(w.title)}</div>
        <div class="book-meta"><strong>${escapeHtml(w.author)}</strong></div>
        <div class="book-meta">
          <span class="chip priority-${priorityClass}">${escapeHtml(pLabel)}</span>
          ${w.source === "ai" ? '<span class="chip chip-ai">AI pick</span>' : ""}
          ${w.genre ? `<span class="book-genre-text">${escapeHtml(w.genre)}</span>` : ""}
        </div>
        ${w.note ? `<div class="book-tldr">${escapeHtml(w.note)}</div>` : ""}
      </div>
      ${isOwner ? `<div class="wish-actions">
        <button class="btn-primary btn-sm" data-promote="${escapeHtml(w.id)}" title="I read this — move to Reads">Read &rarr;</button>
        <button class="btn-danger btn-sm" data-wish-delete="${escapeHtml(w.id)}" title="Remove">&#10005;</button>
      </div>` : ""}
    `;
    container.appendChild(card);
  });

  if (isOwner) {
    container.querySelectorAll("[data-wish-delete]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.wishDelete;
        if (!confirm("Remove from Read Next?")) return;
        try {
          await api(`/api/wishlist/${encodeURIComponent(id)}`, { method: "DELETE" });
          await loadWishlist();
          showToast("Removed.");
        } catch (err) { showToast("Error: " + err.message); }
      });
    });
    container.querySelectorAll("[data-promote]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.promote;
        const w = wishlistData.find(x => x.id === id);
        if (!w) return;
        const scoreInput = prompt(`You read "${w.title}". Score (0-100, blank for unrated):`, "");
        if (scoreInput === null) return;
        const score = scoreInput.trim() === "" ? null : parseInt(scoreInput);
        if (score !== null && (isNaN(score) || score < 0 || score > 100)) {
          showToast("Score must be 0-100.");
          return;
        }
        try {
          await api(`/api/wishlist/${encodeURIComponent(id)}/promote`, {
            method: "POST",
            body: JSON.stringify({ score, year: new Date().getFullYear(), format: "book" }),
          });
          await loadWishlist();
          await loadBooks();
          showToast(`Moved to Reads.`);
        } catch (err) { showToast("Error: " + err.message); }
      });
    });
  }
}

function openAddWishModal() {
  if (!currentUser) { openAuthModal("login"); return; }
  qs("#add-wish-form").reset();
  qs("#wish-cover").value = "";
  qs("#add-wish-modal").style.display = "flex";
}
function closeAddWishModal() { qs("#add-wish-modal").style.display = "none"; }

async function handleAddWish(e) {
  e.preventDefault();
  if (!currentUser) return;
  const wishIsbnRaw = qs("#wish-isbn").value.trim();
  const wishIsbn = normalizeIsbn(wishIsbnRaw);
  if (wishIsbnRaw && !isbnCheckOk(wishIsbn)) {
    showToast("That ISBN does not look valid. Clear it or correct it.");
    return;
  }
  const body = {
    title: qs("#wish-title").value.trim(),
    author: qs("#wish-author").value.trim(),
    isbn: wishIsbn || "",
    genre: qs("#wish-genre").value.trim(),
    note: qs("#wish-note").value.trim(),
    cover_url: safeHttpsUrl(qs("#wish-cover").value.trim()),
    priority: parseInt(qs("#wish-priority").value) || 0,
    source: "manual",
  };
  if (!body.title || !body.author) { showToast("Title and author are required."); return; }
  try {
    await api("/api/wishlist", { method: "POST", body: JSON.stringify(body) });
    closeAddWishModal();
    await loadWishlist();
    showToast("Added to Read Next.");
  } catch (err) { showToast("Error: " + err.message); }
}

// AI Suggestions
async function handleGetSuggestions() {
  if (!currentUser) return;
  const promptVal = qs("#ai-prompt").value.trim();
  const btn = qs("#btn-ai-suggest");
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = "Thinking…";
  qs("#ai-status").style.display = "none";
  try {
    const data = await api("/api/suggestions", {
      method: "POST",
      body: JSON.stringify({ prompt: promptVal }),
    });
    if (!data.configured) {
      qs("#ai-results").innerHTML = "";
      qs("#ai-status").textContent = data.message || "AI suggestions are not configured yet.";
      qs("#ai-status").className = "search-status error";
      qs("#ai-status").style.display = "block";
      return;
    }
    if (data.error) {
      qs("#ai-status").textContent = data.error;
      qs("#ai-status").className = "search-status error";
      qs("#ai-status").style.display = "block";
      qs("#ai-results").innerHTML = "";
      return;
    }
    aiSuggestions = data.suggestions || [];
    renderAISuggestions();
  } catch (err) {
    qs("#ai-status").textContent = err.message;
    qs("#ai-status").className = "search-status error";
    qs("#ai-status").style.display = "block";
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

function renderAISuggestions() {
  const container = qs("#ai-results");
  container.innerHTML = "";
  if (aiSuggestions.length === 0) {
    container.innerHTML = '<div class="empty-state-sm">No suggestions yet — try a seed prompt above.</div>';
    return;
  }
  aiSuggestions.forEach((s, idx) => {
    const card = document.createElement("div");
    card.className = "ai-item";
    const cover = attrUrl(getCoverSrc(s));
    card.innerHTML = `
      <img class="book-cover" width="60" height="90"
           src="${cover || 'https://via.placeholder.com/60x90?text=?'}"
           alt="" loading="lazy"
           onerror="this.onerror=null;this.src='https://via.placeholder.com/60x90?text=No+Cover';">
      <div class="ai-info">
        <div class="book-title">${escapeHtml(s.title)}</div>
        <div class="book-meta"><strong>${escapeHtml(s.author)}</strong>${s.genre ? " · " + escapeHtml(s.genre) : ""}</div>
        <div class="book-tldr">${escapeHtml(s.reason || "")}</div>
      </div>
      <div class="ai-actions">
        <button class="btn-primary btn-sm" data-accept-ai="${escapeHtml(String(idx))}">+ Read Next</button>
      </div>
    `;
    container.appendChild(card);
  });
  container.querySelectorAll("[data-accept-ai]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const idx = parseInt(btn.dataset.acceptAi);
      const s = aiSuggestions[idx];
      if (!s) return;
      btn.disabled = true;
      try {
        await api("/api/wishlist", {
          method: "POST",
          body: JSON.stringify({
            title: s.title,
            author: s.author,
            isbn: safeIsbn(s.isbn),
            genre: s.genre || "",
            note: s.reason || "",
            cover_url: safeHttpsUrl(s.cover_url),
            priority: 2,
            source: "ai",
          }),
        });
        showToast(`"${s.title}" added to Read Next.`);
        btn.textContent = "Added";
        btn.classList.remove("btn-primary");
        await loadWishlist();
      } catch (err) {
        showToast("Error: " + err.message);
        btn.disabled = false;
      }
    });
  });
}

// --- Export ---

function handleExport() {
  const json = JSON.stringify(bookData, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `reads-${viewingUser || "export"}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported.");
}

// --- Init ---

document.addEventListener("DOMContentLoaded", async () => {
  // Auth events
  qs("#btn-signin").addEventListener("click", () => openAuthModal("login"));
  qs("#btn-signout").addEventListener("click", handleLogout);
  qs("#auth-form").addEventListener("submit", handleAuth);
  qs("#auth-modal-close").addEventListener("click", closeAuthModal);
  qs("#auth-toggle-link").addEventListener("click", (e) => {
    e.preventDefault();
    const mode = qs("#auth-modal").dataset.mode === "login" ? "signup" : "login";
    openAuthModal(mode);
  });

  // Edit book events
  qs("#edit-book-close").addEventListener("click", closeEditBookModal);
  qs("#edit-book-form").addEventListener("submit", handleEditBook);

  // Close modals on overlay click
  qs("#auth-modal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeAuthModal();
  });
  qs("#add-book-modal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeAddBookModal();
  });
  qs("#edit-book-modal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeEditBookModal();
  });

  // Add book events
  qs("#btn-add-book").addEventListener("click", openAddBookModal);
  qs("#add-book-close").addEventListener("click", closeAddBookModal);
  $$(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => setActiveTab(btn.dataset.tab));
  });
  qs("#isbn-search-form").addEventListener("submit", handleISBNSearch);
  qs("#title-search-form").addEventListener("submit", handleTitleSearch);
  const manualForm = qs("#manual-book-form");
  if (manualForm) manualForm.addEventListener("submit", handleManualBook);
  const manualFallbackBtn = qs("#search-manual-btn");
  if (manualFallbackBtn) {
    manualFallbackBtn.addEventListener("click", () => {
      const typed = qs("#isbn-input").value.trim();
      const normalized = normalizeIsbn(typed);
      setActiveTab("manual");
      // Only carry over a check-digit-valid ISBN; invalid values would block Manual Entry submit.
      if (normalized && isbnCheckOk(normalized) && qs("#manual-isbn")) {
        qs("#manual-isbn").value = normalized;
      } else if (qs("#manual-isbn")) {
        qs("#manual-isbn").value = "";
      }
      hideManualFallbackBtn();
    });
  }
  qs("#confirm-add-btn").addEventListener("click", handleConfirmAdd);

  // Search
  qs("#search").addEventListener("input", (e) => {
    searchFilter = e.target.value;
    renderBooks();
  });

  // User switcher
  qs("#user-select").addEventListener("change", (e) => {
    viewingUser = e.target.value;
    loadBooks().then(() => {
      if (currentView === "wishlist") refreshWishlistUI();
    });
  });

  // Page tabs
  $$(".page-tab").forEach(t => {
    t.addEventListener("click", () => switchView(t.dataset.view));
  });

  // Wishlist events
  qs("#btn-add-wish").addEventListener("click", openAddWishModal);
  qs("#add-wish-close").addEventListener("click", closeAddWishModal);
  qs("#add-wish-modal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeAddWishModal();
  });
  qs("#add-wish-form").addEventListener("submit", handleAddWish);
  qs("#btn-ai-suggest").addEventListener("click", handleGetSuggestions);

  // Export
  qs("#btn-export").addEventListener("click", handleExport);

  // Keyboard shortcut: Escape closes modals
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAuthModal();
      closeAddBookModal();
      closeEditBookModal();
      closeAddWishModal();
    }
  });

  // Bootstrap
  await checkAuth();
  await loadUsers();

  // Default to first user or current user
  if (currentUser) {
    viewingUser = currentUser.username;
    const select = qs("#user-select");
    if (select.querySelector(`option[value="${currentUser.username}"]`)) {
      select.value = currentUser.username;
    }
  }

  await loadBooks();
});
