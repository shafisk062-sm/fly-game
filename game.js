(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const photoInput = document.getElementById("photoInput");
  const musicInput = document.getElementById("musicInput");
  const photoPreview = document.getElementById("photoPreview");
  const defaultAvatar = document.querySelector(".default-avatar");
  const backgroundMusic = document.getElementById("backgroundMusic");
  const gameOverAudio = new Audio();
  const homeOverlay = document.getElementById("homeOverlay");
  const pauseOverlay = document.getElementById("pauseOverlay");
  const overOverlay = document.getElementById("overOverlay");
  const startButton = document.getElementById("startButton");
  const pauseButton = document.getElementById("pauseButton");
  const accountPanel = document.getElementById("accountPanel");
  const scoreSaveStatus = document.getElementById("scoreSaveStatus");
  const playerDashboard = document.getElementById("playerDashboard");
  const gameHistoryList = document.getElementById("gameHistory");
  const playerPicture = document.getElementById("playerPicture");
  const dashboardAvatarFallback = document.getElementById("dashboardAvatarFallback");

  const WIDTH = canvas.width;
  const HEIGHT = canvas.height;
  const GROUND_HEIGHT = 77;
  const PLAYER_X = 106;
  const PLAYER_SIZE = 43;
  const GRAVITY = 0.34;
  const FLAP_VELOCITY = -6.5;
  const PIPE_WIDTH = 62;
  const PIPE_INTERVAL = 92;
  const PIPE_GAP = 174;
  const PLAYER_TOP = 22;
  const GROUND_TOP = HEIGHT - GROUND_HEIGHT;

  let state = "home";
  let playerY = HEIGHT * 0.43;
  let velocity = 0;
  let pipes = [];
  let score = 0;
  let frame = 0;
  let groundOffset = 0;
  let cityOffset = 0;
  const defaultCharacterUrl = "/images/default-player.webp";
  const defaultCharacter = new Image();
  defaultCharacter.src = defaultCharacterUrl;
  let photo = defaultCharacter;
  let photoUrl = null;
  const defaultMusicUrl = "/audio/bg-music.mp3";
  let musicUrl = defaultMusicUrl;
  let audioContext = null;
  let muted = false;
  let lastTime = 0;
  let elapsed = 0;
  let currentUser = null;
  let bestScore = 0;
  backgroundMusic.loop = true;
  backgroundMusic.preload = "auto";
  backgroundMusic.src = defaultMusicUrl;
  gameOverAudio.preload = "auto";
  document.getElementById("trackName").textContent = "Default soundtrack";

  async function configureDefaultAudio() {
    async function isAvailable(url) {
      try {
        const response = await fetch(url, { method: "HEAD", cache: "no-store" });
        return response.ok;
      } catch (error) {
        console.warn("Could not check for optional default audio.", error);
        return false;
      }
    }

    const gameOverAvailable = await isAvailable("game-over-dialogue.mp3");
    if (gameOverAvailable) gameOverAudio.src = "game-over-dialogue.mp3";
    updateMusicControls();
  }

  const buildings = [
    { x: 8, w: 38, h: 51 }, { x: 51, w: 29, h: 77 }, { x: 86, w: 47, h: 59 },
    { x: 141, w: 35, h: 94 }, { x: 182, w: 48, h: 64 }, { x: 238, w: 32, h: 80 },
    { x: 278, w: 51, h: 53 }, { x: 336, w: 34, h: 89 }, { x: 378, w: 45, h: 66 },
    { x: 431, w: 41, h: 78 }
  ];

  function formatScore(value) {
    return String(value).padStart(3, "0");
  }

  function updateStartAvailability() {
    startButton.disabled = !(photo && photo.complete && photo.naturalWidth > 0);
    if (!startButton.disabled && state === "home") setStatus("READY WHEN YOU ARE");
  }

  defaultCharacter.addEventListener("load", updateStartAvailability);
  defaultCharacter.addEventListener("error", () => {
    updateStartAvailability();
    if (photo === defaultCharacter) setStatus("DEFAULT CHARACTER FAILED TO LOAD");
    console.error("The default character image failed to load.", defaultCharacter.src);
  });
  updateStartAvailability();

  function updateBestLabels() {
    const best = formatScore(bestScore);
    document.getElementById("bestScore").textContent = best;
    document.getElementById("footerBest").textContent = best;
    document.getElementById("overBestScore").textContent = best;
    document.getElementById("dashboardBestScore").textContent = best;
  }

  function updateDashboardStats() {
    document.getElementById("dashboardCurrentScore").textContent = String(score);
    document.getElementById("dashboardGamesPlayed").textContent = String(currentUser ? currentUser.totalGamesPlayed : 0);
  }

  function updateAuthUI() {
    const signedIn = currentUser !== null;
    accountPanel.hidden = !signedIn;
    playerDashboard.hidden = !signedIn;
    startButton.hidden = !signedIn;
    document.getElementById("adminDashboardLink").hidden = !signedIn || !currentUser.isAdmin;
    if (signedIn) {
      document.getElementById("accountGreeting").textContent = `Signed in as ${currentUser.fullName}`;
      document.getElementById("playerName").textContent = currentUser.fullName;
      document.getElementById("playerEmail").textContent = currentUser.email;
      playerPicture.hidden = true;
      dashboardAvatarFallback.hidden = false;
      updateDashboardStats();
    }
  }

  async function loadCurrentUser() {
    const response = await fetch("/auth/me", { credentials: "same-origin" });
    if (!response.ok) throw new Error(`Account check failed (${response.status}).`);
    const result = await response.json();
    currentUser = result.user || null;
    if (!currentUser) {
      window.location.assign("/");
      return;
    }
    bestScore = currentUser ? currentUser.highestScore : 0;
    updateBestLabels();
    updateAuthUI();
    await loadGameHistory();
  }

  async function loadGameHistory() {
    try {
      const response = await fetch("/api/games", { credentials: "same-origin" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Game history request failed (${response.status}).`);
      renderGameHistory(result.games);
    } catch (error) {
      gameHistoryList.replaceChildren();
      const item = document.createElement("li");
      item.className = "history-empty";
      item.textContent = "Could not load your flight history.";
      gameHistoryList.appendChild(item);
      console.error("Could not load the player's game history.", error);
    }
  }

  function renderGameHistory(games) {
    gameHistoryList.replaceChildren();
    if (!games.length) {
      const item = document.createElement("li");
      item.className = "history-empty";
      item.textContent = "Your game history will appear here.";
      gameHistoryList.appendChild(item);
      return;
    }
    for (const game of games) {
      const item = document.createElement("li");
      const date = document.createElement("span");
      const gameScore = document.createElement("strong");
      date.textContent = new Date(game.playedAt).toLocaleDateString();
      gameScore.textContent = String(game.score);
      item.append(date, gameScore);
      gameHistoryList.appendChild(item);
    }
  }

  async function signOut() {
    const response = await fetch("/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" }
    });
    if (!response.ok) throw new Error(`Sign out failed (${response.status}).`);
    window.location.assign("/");
  }

  async function saveGame(value) {
    scoreSaveStatus.hidden = false;
    scoreSaveStatus.textContent = "Saving your flight…";
    try {
      const response = await fetch("/api/games", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ score: value })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Game save failed (${response.status}).`);
      bestScore = result.user.highestScore;
      currentUser = result.user;
      updateBestLabels();
      updateAuthUI();
      scoreSaveStatus.textContent = "Flight and score saved to your account.";
      await loadGameHistory();
    } catch (error) {
      scoreSaveStatus.textContent = "Could not save this flight. Check your connection and sign in again.";
      console.error("Could not save the completed game.", error);
    }
  }

  function setStatus(text) {
    document.getElementById("gameStatus").textContent = text;
  }

  function setOverlay(which) {
    homeOverlay.classList.toggle("hidden", which !== "home");
    pauseOverlay.classList.toggle("hidden", which !== "paused");
    overOverlay.classList.toggle("hidden", which !== "over");
  }

  function choosePipes() {
    const minCenter = PLAYER_TOP + PIPE_GAP / 2 + 20;
    const maxCenter = GROUND_TOP - PIPE_GAP / 2 - 25;
    const center = minCenter + Math.random() * (maxCenter - minCenter);
    return { x: WIDTH + 14, gapY: center, scored: false };
  }

  function startGame() {
    if (!currentUser) {
      window.location.assign("/");
      return;
    }
    if (!photo || !photo.complete || !photo.naturalWidth) {
      setStatus("CHARACTER IMAGE IS NOT READY");
      return;
    }
    scoreSaveStatus.hidden = true;
    gameOverAudio.pause();
    gameOverAudio.currentTime = 0;
    state = "playing";
    playerY = HEIGHT * 0.43;
    velocity = -2.2;
    pipes = [];
    score = 0;
    updateDashboardStats();
    frame = 0;
    elapsed = 0;
    setOverlay("none");
    pauseButton.disabled = false;
    pauseButton.innerHTML = '<span aria-hidden="true">Ⅱ</span> Pause';
    setStatus("IN THE AIR");
    playMusic();
    playTone(520, 0.08, "sine", 0.025);
  }

  function pauseGame() {
    if (state === "playing") {
      state = "paused";
      setOverlay("paused");
      pauseButton.innerHTML = '<span aria-hidden="true">▶</span> Resume';
      setStatus("FLIGHT PAUSED");
      backgroundMusic.pause();
    } else if (state === "paused") {
      resumeGame();
    }
  }

  function resumeGame() {
    state = "playing";
    setOverlay("none");
    pauseButton.innerHTML = '<span aria-hidden="true">Ⅱ</span> Pause';
    setStatus("IN THE AIR");
    playMusic();
    lastTime = performance.now();
  }

  function endGame() {
    if (state !== "playing") return;
    state = "over";
    pauseButton.disabled = true;
    pauseButton.innerHTML = '<span aria-hidden="true">Ⅱ</span> Pause';
    setStatus("FLIGHT COMPLETE");
    backgroundMusic.pause();
    if (gameOverAudio.src) {
      gameOverAudio.currentTime = 0;
      const dialogue = gameOverAudio.play();
      if (dialogue && typeof dialogue.catch === "function") {
        dialogue.catch(error => {
          console.warn("The game-over dialogue could not be played.", error);
        });
      }
    }
    document.getElementById("finalScore").textContent = String(score);
    updateBestLabels();
    setOverlay("over");
    void saveGame(score);
    playTone(180, 0.2, "triangle", 0.035);
  }

  function flap() {
    if (state !== "playing") return;
    velocity = FLAP_VELOCITY;
    playTone(640, 0.065, "sine", 0.018);
  }

  function playTone(frequency, duration, type, volume) {
    if (muted) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      audioContext = audioContext || new AudioContextClass();
      if (audioContext.state === "suspended") audioContext.resume();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
      gain.gain.setValueAtTime(volume, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + duration);
    } catch (error) {
      console.warn("Could not play a sound effect.", error);
    }
  }

  function drawBackground() {
    const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, "#83dce4");
    sky.addColorStop(0.76, "#c8f2e4");
    sky.addColorStop(1, "#e5f5db");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    drawCloud(45 - (cityOffset * 0.22) % 550, 427, 1.05);
    drawCloud(276 - (cityOffset * 0.18) % 550, 459, 0.82);
    drawCloud(468 - (cityOffset * 0.25) % 550, 414, 0.72);

    ctx.fillStyle = "#b1dfb8";
    for (const building of buildings) {
      let x = building.x - cityOffset * 0.28;
      while (x < -building.w) x += WIDTH + 14;
      ctx.fillRect(Math.round(x), GROUND_TOP - building.h, building.w, building.h);
      ctx.fillStyle = "#a3d8ad";
      for (let wy = GROUND_TOP - building.h + 12; wy < GROUND_TOP - 9; wy += 16) {
        for (let wx = x + 7; wx < x + building.w - 6; wx += 13) {
          ctx.fillRect(Math.round(wx), wy, 4, 5);
        }
      }
      ctx.fillStyle = "#b1dfb8";
    }
  }

  function drawCloud(x, y, scale) {
    x = ((x % (WIDTH + 120)) + WIDTH + 120) % (WIDTH + 120) - 48;
    ctx.fillStyle = "#f4fff0";
    ctx.fillRect(x + 7 * scale, y, 23 * scale, 10 * scale);
    ctx.fillRect(x, y + 8 * scale, 47 * scale, 10 * scale);
    ctx.fillRect(x + 12 * scale, y + 16 * scale, 27 * scale, 5 * scale);
    ctx.fillStyle = "#d9f3dc";
    ctx.fillRect(x + 8 * scale, y + 18 * scale, 30 * scale, 2 * scale);
  }

  function drawPipes() {
    for (const pipe of pipes) {
      const gapTop = pipe.gapY - PIPE_GAP / 2;
      const gapBottom = pipe.gapY + PIPE_GAP / 2;
      drawPipe(pipe.x, 0, PIPE_WIDTH, gapTop, true);
      drawPipe(pipe.x, gapBottom, PIPE_WIDTH, GROUND_TOP - gapBottom, false);
    }
  }

  function drawPipe(x, y, width, height, fromTop) {
    if (height <= 0) return;
    const capHeight = 19;
    const capY = fromTop ? Math.max(0, y + height - capHeight) : y;
    const bodyEnd = fromTop ? capY : y + height;
    const bodyStart = fromTop ? y : y + capHeight;
    ctx.fillStyle = "#44c765";
    ctx.fillRect(Math.round(x + 5), Math.round(bodyStart), width - 10, Math.max(0, bodyEnd - bodyStart));
    ctx.fillStyle = "#53d774";
    ctx.fillRect(Math.round(x + 12), Math.round(bodyStart), 9, Math.max(0, bodyEnd - bodyStart));
    ctx.fillStyle = "#289e4f";
    ctx.fillRect(Math.round(x + width - 15), Math.round(bodyStart), 7, Math.max(0, bodyEnd - bodyStart));
    ctx.fillStyle = "#35ba5b";
    ctx.fillRect(Math.round(x), Math.round(capY), width, capHeight);
    ctx.fillStyle = "#71e17f";
    ctx.fillRect(Math.round(x + 4), Math.round(capY + 3), 9, capHeight - 6);
    ctx.fillStyle = "#258b48";
    ctx.fillRect(Math.round(x), Math.round(capY + capHeight - 3), width, 3);
    ctx.fillRect(Math.round(x + width - 5), Math.round(capY + 3), 5, capHeight - 3);
  }

  function drawGround(delta) {
    groundOffset = (groundOffset + delta * currentPipeSpeed() * 0.85) % 20;
    ctx.fillStyle = "#70c66d";
    ctx.fillRect(0, GROUND_TOP, WIDTH, 13);
    ctx.fillStyle = "#a3dc72";
    ctx.fillRect(0, GROUND_TOP, WIDTH, 5);
    ctx.fillStyle = "#4b9f60";
    ctx.fillRect(0, GROUND_TOP + 13, WIDTH, GROUND_HEIGHT - 13);
    for (let x = -20 - groundOffset; x < WIDTH + 20; x += 20) {
      ctx.fillStyle = "#79c873";
      ctx.fillRect(Math.round(x), GROUND_TOP + 18, 10, 4);
      ctx.fillRect(Math.round(x + 10), GROUND_TOP + 30, 10, 4);
      ctx.fillStyle = "#398a54";
      ctx.fillRect(Math.round(x), GROUND_TOP + 39, 10, 4);
      ctx.fillRect(Math.round(x + 10), GROUND_TOP + 51, 10, 4);
    }
    ctx.fillStyle = "#2c744e";
    ctx.fillRect(0, HEIGHT - 4, WIDTH, 4);
  }

  function drawPlayer() {
    const centerX = PLAYER_X + PLAYER_SIZE / 2;
    const centerY = playerY + PLAYER_SIZE / 2;
    const angle = state === "playing" ? Math.max(-0.45, Math.min(0.75, velocity * 0.055)) : Math.sin(elapsed / 520) * 0.07;

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(angle);
    ctx.fillStyle = "#286c50";
    ctx.fillRect(-PLAYER_SIZE / 2 - 2, -PLAYER_SIZE / 2 - 2, PLAYER_SIZE + 4, PLAYER_SIZE + 4);
    ctx.fillStyle = "#fff8d9";
    ctx.fillRect(-PLAYER_SIZE / 2, -PLAYER_SIZE / 2, PLAYER_SIZE, PLAYER_SIZE);
    if (photo && photo.complete && photo.naturalWidth) {
      const imageSize = PLAYER_SIZE - 4;
      const scale = Math.min(imageSize / photo.naturalWidth, imageSize / photo.naturalHeight);
      const imageWidth = photo.naturalWidth * scale;
      const imageHeight = photo.naturalHeight * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-imageSize / 2, -imageSize / 2, imageSize, imageSize);
      ctx.clip();
      ctx.drawImage(photo, -imageWidth / 2, -imageHeight / 2, imageWidth, imageHeight);
      ctx.restore();
    } else {
      ctx.fillStyle = "#d59a70";
      ctx.fillRect(-PLAYER_SIZE / 2 + 2, -PLAYER_SIZE / 2 + 2, PLAYER_SIZE - 4, PLAYER_SIZE - 4);
      ctx.fillStyle = "#171b1b";
      ctx.fillRect(-PLAYER_SIZE / 2 + 3, -PLAYER_SIZE / 2 + 2, PLAYER_SIZE - 6, 12);
      ctx.fillRect(-PLAYER_SIZE / 2 + 2, -PLAYER_SIZE / 2 + 9, 7, 18);
      ctx.fillRect(PLAYER_SIZE / 2 - 9, -PLAYER_SIZE / 2 + 9, 7, 18);
      ctx.fillStyle = "#e3ae82";
      ctx.fillRect(-PLAYER_SIZE / 2 + 8, -PLAYER_SIZE / 2 + 12, PLAYER_SIZE - 16, 20);
      ctx.fillStyle = "#fff";
      ctx.fillRect(-7, -5, 8, 6);
      ctx.fillRect(5, -5, 8, 6);
      ctx.fillStyle = "#283b39";
      ctx.fillRect(-4, -4, 4, 5);
      ctx.fillRect(8, -4, 4, 5);
      ctx.fillStyle = "#382722";
      ctx.fillRect(-7, 7, 21, 10);
      ctx.fillRect(-PLAYER_SIZE / 2 + 8, PLAYER_SIZE / 2 - 6, PLAYER_SIZE - 16, 6);
    }
    ctx.restore();
  }

  function drawScore() {
    ctx.textAlign = "center";
    ctx.font = "500 32px 'DM Mono', monospace";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#285a4c";
    ctx.strokeText(String(score), WIDTH / 2, 55);
    ctx.fillStyle = "#fffef3";
    ctx.fillText(String(score), WIDTH / 2, 55);
  }

  function currentPipeSpeed() {
    return Math.min(3.1, 2.15 + Math.floor(score / 5) * 0.12);
  }

  function hitsPipe(pipe) {
    const left = PLAYER_X + 5;
    const right = PLAYER_X + PLAYER_SIZE - 5;
    const top = playerY + 5;
    const bottom = playerY + PLAYER_SIZE - 5;
    if (right < pipe.x || left > pipe.x + PIPE_WIDTH) return false;
    const gapTop = pipe.gapY - PIPE_GAP / 2;
    const gapBottom = pipe.gapY + PIPE_GAP / 2;
    return top < gapTop || bottom > gapBottom;
  }

  function update(delta) {
    elapsed += delta;
    if (state === "home" || state === "over") {
      playerY = HEIGHT * 0.43 + Math.sin(elapsed / 420) * 7;
      cityOffset = (cityOffset + delta * 0.012) % (WIDTH + 20);
      return;
    }
    if (state !== "playing") return;

    const step = Math.min(delta / 16.67, 2.5);
    frame += step;
    cityOffset = (cityOffset + delta * 0.018) % (WIDTH + 20);
    velocity += GRAVITY * step;
    playerY += velocity * step;

    if (frame >= PIPE_INTERVAL && (pipes.length === 0 || pipes[pipes.length - 1].x < WIDTH - PIPE_INTERVAL * 2.2)) {
      pipes.push(choosePipes());
      frame = 0;
    }
    const speed = currentPipeSpeed() * step;
    pipes = pipes.filter(pipe => pipe.x + PIPE_WIDTH > -2);
    for (const pipe of pipes) {
      pipe.x -= speed;
      if (!pipe.scored && pipe.x + PIPE_WIDTH < PLAYER_X) {
        pipe.scored = true;
        score += 1;
        document.getElementById("finalScore").textContent = String(score);
        updateDashboardStats();
        playTone(820, 0.09, "sine", 0.024);
      }
      if (hitsPipe(pipe)) {
        endGame();
        return;
      }
    }
    if (playerY < PLAYER_TOP || playerY + PLAYER_SIZE >= GROUND_TOP) endGame();
  }

  function render(timestamp) {
    const delta = lastTime ? Math.min(timestamp - lastTime, 40) : 16.67;
    lastTime = timestamp;
    update(delta);
    drawBackground();
    drawPipes();
    drawGround(delta);
    drawPlayer();
    if (state === "playing" || state === "paused" || state === "over") drawScore();
    if (state === "home") {
      ctx.fillStyle = "#285a4c";
      ctx.font = "500 11px 'DM Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText("YOUR NEXT ADVENTURE", WIDTH / 2, 55);
    }
    requestAnimationFrame(render);
  }

  function playMusic() {
    if (!musicUrl || muted) return;
    const promise = backgroundMusic.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(error => {
        document.getElementById("musicNote").textContent = "Could not play this track. Try another audio file.";
        console.warn("Background music could not be played.", error);
      });
    }
  }

  function stopMusic() {
    backgroundMusic.pause();
    backgroundMusic.currentTime = 0;
    updateMusicControls();
  }

  function updateMusicControls() {
    document.getElementById("playMusicButton").disabled = !musicUrl;
    document.getElementById("pauseMusicButton").disabled = !musicUrl;
    document.getElementById("stopMusicButton").disabled = !musicUrl;
    document.getElementById("trackIndicator").classList.toggle("playing", !backgroundMusic.paused);
    if (musicUrl) {
      document.getElementById("trackTime").textContent = formatTime(backgroundMusic.duration);
    }
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "—:—";
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
    return `${minutes}:${remainder}`;
  }

  function releaseUrl(url) {
    if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
  }

  function showHome() {
    state = "home";
    pauseButton.disabled = true;
    setStatus("READY WHEN YOU ARE");
    setOverlay("home");
    backgroundMusic.pause();
    gameOverAudio.pause();
  }

  function openPhotoPicker() {
    showHome();
    photoInput.click();
  }

  document.getElementById("photoUploadButton").addEventListener("click", () => photoInput.click());
  document.getElementById("musicUploadButton").addEventListener("click", () => musicInput.click());
  document.getElementById("signOutButton").addEventListener("click", () => {
    signOut().catch(error => {
      scoreSaveStatus.hidden = false;
      scoreSaveStatus.textContent = "Could not sign out. Please try again.";
      console.error("Could not sign out.", error);
    });
  });

  photoInput.addEventListener("change", () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;
    if (!/\.(jpe?g|png|webp)$/i.test(file.name)) {
      window.alert("Please choose a JPG, PNG, or WEBP image.");
      photoInput.value = "";
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      releaseUrl(photoUrl);
      photoUrl = nextUrl;
      photo = image;
      photoPreview.src = photoUrl;
      photoPreview.hidden = false;
      defaultAvatar.hidden = true;
      updateStartAvailability();
      document.getElementById("photoButtonText").textContent = "Change your photo";
      document.getElementById("removePhotoButton").hidden = false;
      photoInput.value = "";
    };
    image.onerror = () => {
      releaseUrl(nextUrl);
      window.alert("That image could not be opened. Please try another photo.");
      photoInput.value = "";
    };
    image.src = nextUrl;
  });

  document.getElementById("removePhotoButton").addEventListener("click", () => {
    releaseUrl(photoUrl);
    photoUrl = null;
    photo = defaultCharacter;
    photoPreview.src = defaultCharacterUrl;
    photoPreview.hidden = false;
    defaultAvatar.hidden = true;
    updateStartAvailability();
    document.getElementById("photoButtonText").textContent = "Upload your photo";
    document.getElementById("removePhotoButton").hidden = true;
  });

  musicInput.addEventListener("change", () => {
    const file = musicInput.files && musicInput.files[0];
    if (!file) return;
    if (!/\.(mp3|wav|ogg)$/i.test(file.name)) {
      window.alert("Please choose an MP3, WAV, or OGG audio file.");
      musicInput.value = "";
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    backgroundMusic.pause();
    releaseUrl(musicUrl);
    musicUrl = nextUrl;
    backgroundMusic.src = musicUrl;
    backgroundMusic.load();
    document.getElementById("trackName").textContent = file.name;
    document.getElementById("musicNote").textContent = "Music starts when you take off.";
    musicInput.value = "";
    updateMusicControls();
    if (state === "playing") playMusic();
  });

  startButton.addEventListener("click", startGame);
  document.getElementById("playAgainButton").addEventListener("click", startGame);
  document.getElementById("restartButton").addEventListener("click", () => {
    if (state !== "home") startGame();
  });
  document.getElementById("changePhotoButton").addEventListener("click", openPhotoPicker);
  document.getElementById("homeButton").addEventListener("click", showHome);
  pauseButton.addEventListener("click", pauseGame);
  document.getElementById("resumeButton").addEventListener("click", resumeGame);
  document.getElementById("playMusicButton").addEventListener("click", () => {
    if (musicUrl) playMusic();
  });
  document.getElementById("pauseMusicButton").addEventListener("click", () => backgroundMusic.pause());
  document.getElementById("stopMusicButton").addEventListener("click", stopMusic);
  backgroundMusic.addEventListener("play", updateMusicControls);
  backgroundMusic.addEventListener("pause", updateMusicControls);
  backgroundMusic.addEventListener("loadedmetadata", updateMusicControls);
  backgroundMusic.addEventListener("ended", updateMusicControls);
  backgroundMusic.addEventListener("error", () => {
    document.getElementById("musicNote").textContent = "The background music could not be loaded.";
    console.error("Background music failed to load.", backgroundMusic.error);
  });
  document.getElementById("volumeSlider").addEventListener("input", event => {
    backgroundMusic.volume = Number(event.target.value);
    gameOverAudio.volume = Number(event.target.value);
  });
  backgroundMusic.volume = Number(document.getElementById("volumeSlider").value);
  gameOverAudio.volume = backgroundMusic.volume;
  photoPreview.addEventListener("error", () => {
    if (photo === defaultCharacter) {
      photoPreview.hidden = true;
      defaultAvatar.hidden = false;
    }
  });
  playerPicture.addEventListener("error", () => {
    playerPicture.hidden = true;
    dashboardAvatarFallback.hidden = false;
  });

  document.getElementById("muteButton").addEventListener("click", event => {
    muted = !muted;
    backgroundMusic.muted = muted;
    gameOverAudio.muted = muted;
    event.currentTarget.textContent = muted ? "×" : "♫";
    event.currentTarget.setAttribute("aria-label", muted ? "Unmute sounds" : "Mute sounds");
    event.currentTarget.title = muted ? "Unmute sounds" : "Mute sounds";
    if (!muted && state === "playing") playMusic();
  });

  canvas.addEventListener("pointerdown", event => {
    if (event.button !== undefined && event.button !== 0) return;
    if (state === "playing") {
      event.preventDefault();
      flap();
    }
  });
  window.addEventListener("keydown", event => {
    if (event.code === "Space" && state === "playing") {
      event.preventDefault();
      flap();
    } else if (event.code === "Escape" || event.code === "KeyP") {
      if (state === "playing" || state === "paused") {
        event.preventDefault();
        pauseGame();
      }
    }
  });
  window.addEventListener("beforeunload", () => {
    releaseUrl(photoUrl);
    releaseUrl(musicUrl);
  });

  updateBestLabels();
  updateMusicControls();
  updateAuthUI();
  void configureDefaultAudio();
  loadCurrentUser().catch(error => {
    console.error("Could not load the signed-in account.", error);
    window.location.assign("/");
  });
  requestAnimationFrame(render);
})();
