const $ = id => document.getElementById(id);

let feedTab = "foryou";
let profileTab = "mine";
let activeCommentPostId = null;

// Configuration Cloud Supabase (optionnelle)
let cloudConfig = JSON.parse(localStorage.getItem("tariktak_cloud")) || { url: "", key: "" };

// --- STOCKAGE PERMANENT DES VIDÉOS (IndexedDB) ---
const DB_NAME = "TarikTakVideosDB";
const STORE_NAME = "videos";

function openVideoDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveVideoBlob(id, blob) {
  const db = await openVideoDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put({ id, blob });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getVideoBlob(id) {
  const db = await openVideoDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result ? req.result.blob : null);
    req.onerror = () => reject(req.error);
  });
}

async function deleteVideoBlob(id) {
  const db = await openVideoDB();
  return new Promise(resolve => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
  });
}

// --- ÉTAT DE L'APPLICATION ---
let state = JSON.parse(localStorage.getItem("tariktak_state")) || {
  user: null,
  following: [],
  posts: [
    {
      id: "demo-1",
      author: "Tarik",
      caption: "Bienvenue sur Tarik Tak ! Teste la caméra, les filtres et les commentaires 🎥",
      type: "emoji",
      emo: "🔥",
      src: "",
      likes: 12,
      liked: false,
      comments: [
        { author: "Sara", text: "Super application !" }
      ]
    }
  ]
};

if (!state.following) state.following = [];
state.posts.forEach(p => { if (!p.comments) p.comments = []; });

function saveState() {
  const serializable = {
    user: state.user,
    following: state.following,
    posts: state.posts.map(p => ({
      ...p,
      src: p.hasIndexedDB ? "" : p.src
    }))
  };
  localStorage.setItem("tariktak_state", JSON.stringify(serializable));
}

async function restoreSavedVideos() {
  for (const post of state.posts) {
    if (post.hasIndexedDB) {
      const blob = await getVideoBlob(post.id);
      if (blob) {
        post.src = URL.createObjectURL(blob);
      }
    }
  }
}

// --- SYNCHRONISATION CLOUD SUPABASE ---
function updateCloudBadge() {
  const pill = $("btn-cloud-settings");
  if (cloudConfig.url && cloudConfig.key) {
    pill.textContent = "☁️ En ligne";
    pill.classList.add("online");
  } else {
    pill.textContent = "☁️ Local";
    pill.classList.remove("online");
  }
}

async function uploadToSupabase(post, blob) {
  if (!cloudConfig.url || !cloudConfig.key) return null;
  try {
    const fileName = `${post.id}.webm`;
    const uploadRes = await fetch(`${cloudConfig.url}/storage/v1/object/videos/${fileName}`, {
      method: "POST",
      headers: {
        "apikey": cloudConfig.key,
        "Authorization": `Bearer ${cloudConfig.key}`,
        "Content-Type": "video/webm"
      },
      body: blob
    });
    if (!uploadRes.ok) throw new Error("Échec upload Storage");

    const publicUrl = `${cloudConfig.url}/storage/v1/object/public/videos/${fileName}`;

    await fetch(`${cloudConfig.url}/rest/v1/posts`, {
      method: "POST",
      headers: {
        "apikey": cloudConfig.key,
        "Authorization": `Bearer ${cloudConfig.key}`,
        "Content-Type": "application/json",
        "Prefer": "return=minimal"
      },
      body: JSON.stringify({
        id: post.id,
        author: post.author,
        caption: post.caption,
        video_url: publicUrl,
        likes: 0
      })
    });
    return publicUrl;
  } catch (e) {
    console.warn("Erreur synchronisation Supabase :", e);
    return null;
  }
}

async function syncFromSupabase() {
  if (!cloudConfig.url || !cloudConfig.key) return;
  try {
    const res = await fetch(`${cloudConfig.url}/rest/v1/posts?select=*&order=created_at.desc`, {
      headers: {
        "apikey": cloudConfig.key,
        "Authorization": `Bearer ${cloudConfig.key}`
      }
    });
    if (!res.ok) return;
    const remotePosts = await res.json();
    remotePosts.forEach(rp => {
      if (!state.posts.some(p => p.id === rp.id)) {
        state.posts.unshift({
          id: rp.id,
          author: rp.author,
          caption: rp.caption,
          type: "video",
          src: rp.video_url,
          isCloud: true,
          likes: rp.likes || 0,
          liked: false,
          comments: []
        });
      }
    });
    saveState();
    renderFeed();
  } catch (e) {
    console.warn("Impossible de charger les vidéos en ligne :", e);
  }
}

// --- CONNEXION ---
$("login-btn").onclick = () => {
  const name = $("login-name").value.trim();
  if (!name) return alert("Entrez votre pseudo !");
  state.user = { name, bio: "Créateur sur Tarik Tak ✨" };
  saveState();
  bootApp();
};

async function bootApp() {
  $("auth-screen").classList.add("hidden");
  $("app").classList.remove("hidden");
  updateCloudBadge();
  await restoreSavedVideos();
  await syncFromSupabase();
  renderFeed();
  renderProfile();
}

// --- NAVIGATION ---
function switchView(viewName) {
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("on"));

  $(`view-${viewName}`).classList.add("active");
  const activeBtn = document.querySelector(`.nav-btn[data-view="${viewName}"]`);
  if (activeBtn) activeBtn.classList.add("on");

  if (viewName === "camera") {
    startCamera();
  } else {
    stopCamera();
  }
}

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.onclick = () => switchView(btn.dataset.view);
});

// --- CAMÉRA EN DIRECT & FILTRES ---
let mediaStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let recordedBlob = null;
let recordedBlobUrl = null;
let facingMode = "user";
let timerInterval = null;
let seconds = 0;
let currentFilter = "none";
let animFrameId = null;

async function startCamera(deviceId = null) {
  stopCamera();
  resetRecorderUI();

  const constraints = {
    audio: true,
    video: deviceId
      ? { deviceId: { exact: deviceId } }
      : { facingMode: facingMode, width: { ideal: 720 }, height: { ideal: 1280 } }
  };

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    const rawVideo = $("cam-raw");
    rawVideo.srcObject = mediaStream;
    await rawVideo.play();

    startCanvasPreview();
    await loadCameraDevices();
  } catch (err) {
    alert("Impossible d'accéder à la caméra/micro. Vérifiez les permissions (HTTPS ou localhost requis).");
    console.error(err);
  }
}

function startCanvasPreview() {
  const rawVideo = $("cam-raw");
  const canvas = $("cam-canvas");
  const ctx = canvas.getContext("2d");

  function draw() {
    if (!mediaStream) return;
    if (rawVideo.videoWidth && rawVideo.videoHeight) {
      canvas.width = rawVideo.videoWidth;
      canvas.height = rawVideo.videoHeight;
      ctx.filter = currentFilter;
      ctx.drawImage(rawVideo, 0, 0, canvas.width, canvas.height);
    }
    animFrameId = requestAnimationFrame(draw);
  }
  draw();
}

function stopCamera() {
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }
  clearInterval(timerInterval);
}

async function loadCameraDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const videoInputs = devices.filter(d => d.kind === "videoinput");
  const select = $("cam-select");

  if (videoInputs.length > 1) {
    select.classList.remove("hidden");
    select.innerHTML = videoInputs
      .map((d, i) => `<option value="${d.deviceId}">${d.label || "Caméra " + (i + 1)}</option>`)
      .join("");
  }
}

$("cam-select").onchange = e => startCamera(e.target.value);

$("btn-flip").onclick = () => {
  facingMode = facingMode === "user" ? "environment" : "user";
  startCamera();
};

document.querySelectorAll(".filter-btn").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("on"));
    btn.classList.add("on");
    currentFilter = btn.dataset.filter;
  };
});

$("btn-record").onclick = () => {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
  } else {
    startRecording();
  }
};

function startRecording() {
  if (!mediaStream) return;
  recordedChunks = [];

  const canvasStream = $("cam-canvas").captureStream(30);
  const audioTracks = mediaStream.getAudioTracks();
  if (audioTracks.length > 0) {
    canvasStream.addTrack(audioTracks[0]);
  }

  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";

  mediaRecorder = new MediaRecorder(canvasStream, { mimeType });

  mediaRecorder.ondataavailable = e => {
    if (e.data.size > 0) recordedChunks.push(e.data);
  };

  mediaRecorder.onstop = () => {
    clearInterval(timerInterval);
    $("btn-record").classList.remove("recording");
    $("rec-badge").classList.add("hidden");

    recordedBlob = new Blob(recordedChunks, { type: "video/webm" });
    recordedBlobUrl = URL.createObjectURL(recordedBlob);

    $("cam-canvas").classList.add("hidden");
    $("filter-bar").classList.add("hidden");
    $("cam-playback").src = recordedBlobUrl;
    $("cam-playback").classList.remove("hidden");
    $("cam-playback").play();

    $("publish-panel").classList.remove("hidden");
    $("btn-record").classList.add("hidden");
  };

  mediaRecorder.start();
  $("btn-record").classList.add("recording");
  $("rec-badge").classList.remove("hidden");

  seconds = 0;
  $("rec-timer").textContent = "00:00";
  timerInterval = setInterval(() => {
    seconds++;
    const mins = String(Math.floor(seconds / 60)).padStart(2, "0");
    const secs = String(seconds % 60).padStart(2, "0");
    $("rec-timer").textContent = `${mins}:${secs}`;
  }, 1000);
}

function resetRecorderUI() {
  $("cam-canvas").classList.remove("hidden");
  $("filter-bar").classList.remove("hidden");
  $("cam-playback").classList.add("hidden");
  $("cam-playback").pause();
  $("publish-panel").classList.add("hidden");
  $("btn-record").classList.remove("hidden", "recording");
  $("rec-badge").classList.add("hidden");
  $("video-caption").value = "";
}

$("btn-retake").onclick = () => {
  resetRecorderUI();
};

// Publier la vidéo (IndexedDB + Cloud Supabase si configuré)
$("btn-publish").onclick = async () => {
  if (!recordedBlob || !recordedBlobUrl) return;
  const btn = $("btn-publish");
  btn.disabled = true;
  btn.textContent = "Publication...";

  const caption = $("video-caption").value.trim() || "Vidéo en direct 🎥";
  const postId = "vid-" + Date.now();

  await saveVideoBlob(postId, recordedBlob);

  const newPost = {
    id: postId,
    author: state.user.name,
    caption,
    type: "video",
    src: recordedBlobUrl,
    hasIndexedDB: true,
    likes: 0,
    liked: false,
    comments: []
  };

  const cloudUrl = await uploadToSupabase(newPost, recordedBlob);
  if (cloudUrl) {
    newPost.src = cloudUrl;
    newPost.isCloud = true;
  }

  state.posts.unshift(newPost);
  saveState();

  btn.disabled = false;
  btn.textContent = "Publier";
  renderFeed();
  renderProfile();
  switchView("home");
};

// --- FIL D'ACTUALITÉ ---
function renderFeed() {
  const feed = $("feed");
  let list = state.posts;
  if (feedTab === "following") {
    list = state.posts.filter(p => state.following.includes(p.author));
  }

  if (list.length === 0) {
    feed.innerHTML = `<div style="padding:40px 20px;text-align:center;color:var(--muted)">Aucune vidéo dans cet onglet. Abonne-toi à un créateur ou filme ta vidéo !</div>`;
    return;
  }

  feed.innerHTML = list
    .map(p => {
      const isFollowing = state.following.includes(p.author);
      const isMe = state.user && p.author === state.user.name;
      return `
      <div class="card" data-id="${p.id}">
        ${
          p.type === "video" && p.src
            ? `<video src="${p.src}" loop playsinline controls></video>`
            : `<div class="card-emoji">${p.emo || "🎬"}</div>`
        }
        <div class="card-overlay">
          <strong>
            @${p.author}
            ${!isMe ? `<button class="follow-tag ${isFollowing ? "following" : ""}" data-follow="${p.author}">${isFollowing ? "Abonné" : "+ Suivre"}</button>` : ""}
          </strong>
          <p style="margin-top:4px">${p.caption}</p>
        </div>
        <div class="card-actions">
          <button class="act-btn ${p.liked ? "liked" : ""}" data-like="${p.id}">
            ♥<span>${p.likes}</span>
          </button>
          <button class="act-btn" data-comment="${p.id}" title="Commentaires">
            💬<span>${p.comments.length}</span>
          </button>
          ${
            p.type === "video" && p.src
              ? `<button class="act-btn" data-download="${p.id}" title="Télécharger">⬇️<span>Sauver</span></button>`
              : ""
          }
          ${
            isMe && p.type === "video"
              ? `<button class="act-btn" data-delete="${p.id}" title="Supprimer">🗑️<span>Suppr.</span></button>`
              : ""
          }
        </div>
      </div>`;
    })
    .join("");
}

$("feed").onclick = async e => {
  // Suivre / Se désabonner
  const followBtn = e.target.closest("[data-follow]");
  if (followBtn) {
    const author = followBtn.dataset.follow;
    if (state.following.includes(author)) {
      state.following = state.following.filter(a => a !== author);
    } else {
      state.following.push(author);
    }
    saveState();
    renderFeed();
    return;
  }

  // J'aime
  const likeBtn = e.target.closest("[data-like]");
  if (likeBtn) {
    const post = state.posts.find(p => p.id === likeBtn.dataset.like);
    if (!post) return;
    post.liked = !post.liked;
    post.likes += post.liked ? 1 : -1;
    saveState();
    renderFeed();
    renderProfile();
    return;
  }

  // Ouvrir les commentaires
  const commentBtn = e.target.closest("[data-comment]");
  if (commentBtn) {
    openComments(commentBtn.dataset.comment);
    return;
  }

  // Télécharger
  const dlBtn = e.target.closest("[data-download]");
  if (dlBtn) {
    const post = state.posts.find(p => p.id === dlBtn.dataset.download);
    if (!post || !post.src) return;
    const a = document.createElement("a");
    a.href = post.src;
    a.download = `TarikTak-${post.id}.webm`;
    a.click();
    return;
  }

  // Supprimer
  const delBtn = e.target.closest("[data-delete]");
  if (delBtn) {
    const id = delBtn.dataset.delete;
    if (!confirm("Supprimer cette vidéo définitivement ?")) return;
    await deleteVideoBlob(id);
    state.posts = state.posts.filter(p => p.id !== id);
    saveState();
    renderFeed();
    renderProfile();
  }
};

document.querySelectorAll(".ftabs button").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".ftabs button").forEach(x => x.classList.remove("on"));
    btn.classList.add("on");
    feedTab = btn.dataset.ftab;
    renderFeed();
  };
});

// --- TIROIR DE COMMENTAIRES ---
function openComments(postId) {
  activeCommentPostId = postId;
  renderCommentsList();
  $("comments-drawer").classList.remove("hidden");
}

function renderCommentsList() {
  const post = state.posts.find(p => p.id === activeCommentPostId);
  if (!post) return;
  $("comments-title").textContent = `Commentaires (${post.comments.length})`;
  const listEl = $("comments-list");

  if (post.comments.length === 0) {
    listEl.innerHTML = `<div style="color:var(--muted);text-align:center;padding:20px;font-size:0.88rem">Soyez le premier à commenter !</div>`;
    return;
  }

  listEl.innerHTML = post.comments
    .map(c => `
      <div class="comment-item">
        <strong>@${c.author}</strong>
        <span>${c.text}</span>
      </div>`)
    .join("");
  listEl.scrollTop = listEl.scrollHeight;
}

$("comment-form").onsubmit = e => {
  e.preventDefault();
  const input = $("comment-input");
  const text = input.value.trim();
  if (!text || !activeCommentPostId) return;

  const post = state.posts.find(p => p.id === activeCommentPostId);
  if (!post) return;

  post.comments.push({
    author: state.user.name,
    text
  });

  input.value = "";
  saveState();
  renderCommentsList();
  renderFeed();
};

$("close-comments").onclick = () => {
  $("comments-drawer").classList.add("hidden");
  activeCommentPostId = null;
};

// --- MODALE CONFIGURATION CLOUD ---
$("btn-cloud-settings").onclick = () => {
  $("sb-url").value = cloudConfig.url || "";
  $("sb-key").value = cloudConfig.key || "";
  $("cloud-modal").classList.remove("hidden");
};

$("close-cloud").onclick = () => $("cloud-modal").classList.add("hidden");

$("btn-save-cloud").onclick = async () => {
  cloudConfig.url = $("sb-url").value.trim().replace(/\/$/, "");
  cloudConfig.key = $("sb-key").value.trim();
  localStorage.setItem("tariktak_cloud", JSON.stringify(cloudConfig));
  updateCloudBadge();
  $("cloud-modal").classList.add("hidden");
  await syncFromSupabase();
};

$("btn-clear-cloud").onclick = () => {
  cloudConfig = { url: "", key: "" };
  localStorage.removeItem("tariktak_cloud");
  updateCloudBadge();
  $("cloud-modal").classList.add("hidden");
};

// --- PROFIL ---
function renderProfile() {
  if (!state.user) return;
  $("p-name").textContent = `@${state.user.name}`;
  $("p-bio").textContent = state.user.bio;
  $("p-avatar").textContent = state.user.name[0].toUpperCase();

  let gridList = state.posts.filter(p => p.author === state.user.name);
  if (profileTab === "liked") gridList = state.posts.filter(p => p.liked);

  const grid = $("pgrid");
  if (gridList.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;padding:30px;color:var(--muted);font-size:.9rem">Aucune vidéo dans cet onglet.</div>`;
    return;
  }

  grid.innerHTML = gridList
    .map(
      p => `
    <div class="gitem" data-play="${p.id}">
      ${
        p.type === "video" && p.src
          ? `<video src="${p.src}" muted></video>`
          : p.type === "image" && p.src
          ? `<img src="${p.src}" alt="" />`
          : p.emo || "🎬"
      }
      <span>♥ ${p.likes} · 💬 ${p.comments.length}</span>
    </div>`
    )
    .join("");
}

document.querySelectorAll(".ptabs button").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".ptabs button").forEach(x => x.classList.remove("on"));
    btn.classList.add("on");
    profileTab = btn.dataset.ptab;
    renderProfile();
  };
});

$("pgrid").onclick = e => {
  const item = e.target.closest("[data-play]");
  if (!item) return;
  feedTab = "foryou";
  switchView("home");
  renderFeed();
  const card = document.querySelector(`.card[data-id="${item.dataset.play}"]`);
  if (card) card.scrollIntoView();
};

$("edit-bio").onclick = () => {
  const nb = prompt("Nouvelle biographie :", state.user.bio);
  if (nb !== null) {
    state.user.bio = nb.trim() || "Créateur sur Tarik Tak ✨";
    saveState();
    renderProfile();
  }
};

$("out").onclick = () => {
  state.user = null;
  saveState();
  location.reload();
};

// Démarrage automatique si déjà connecté
if (state.user) bootApp();