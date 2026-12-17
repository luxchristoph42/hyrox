// URLs über Array-Bausteine zusammensetzen, damit nichts abgeschnitten wird
const CDN_BASE = [
  "https:",
  "",
  "cdn." + "jsdelivr.net",
  "npm",
  "@mediapipe",
  "tasks-vision@0.10.14"
].join("/");

const BUNDLE_URL = CDN_BASE + "/vision_bundle.mjs";
const WASM_URL = CDN_BASE + "/wasm";

const MODEL_URL = [
  "https:",
  "",
  "storage." + "googleapis.com",
  "mediapipe-models",
  "pose_landmarker",
  "pose_landmarker_lite",
  "float16",
  "1",
  "pose_landmarker_lite.task"
].join("/");

// PWA Service Worker registrieren
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch((err) => {
    console.warn("SW Registrierung fehlgeschlagen:", err);
  });
}

// DOM-Elemente
const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const statusBadge = document.getElementById("statusBadge");
const validCountEl = document.getElementById("validCount");
const noRepCountEl = document.getElementById("noRepCount");
const countdownOverlay = document.getElementById("countdownOverlay");
const summaryModal = document.getElementById("summaryModal");

let poseLandmarker = null;
let DrawingUtilsClass = null;
let PoseLandmarkerClass = null;

let validReps = 0;
let noReps = 0;
let isSquatting = false;
let reachedDepth = false;
let isLoopRunning = false;
let isCountingActive = false; // Aktiv erst nach Ablauf des Countdowns

function playBeep(frequency, duration = 150) {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, audioCtx.currentTime);
    oscillator.connect(audioCtx.destination);
    oscillator.start();
    setTimeout(() => oscillator.stop(), duration);
  } catch (e) {
    console.warn("Audio blockiert:", e);
  }
}

// 1. MediaPipe KI laden
async function initPoseLandmarker() {
  try {
    statusBadge.textContent = "1/2 Lade MediaPipe Bibliothek...";
    const visionModule = await import(BUNDLE_URL);
    PoseLandmarkerClass = visionModule.PoseLandmarker;
    DrawingUtilsClass = visionModule.DrawingUtils;
    const FilesetResolver = visionModule.FilesetResolver;

    statusBadge.textContent = "2/2 Lade KI-Modell...";
    const vision = await FilesetResolver.forVisionTasks(WASM_URL);

    poseLandmarker = await PoseLandmarkerClass.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MODEL_URL,
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numPoses: 1
    });

    statusBadge.textContent = "KI bereit! Kamera starten & Position einnehmen.";
    statusBadge.style.background = "#005533";
  } catch (err) {
    statusBadge.textContent = "KI-Fehler: " + err.message;
    statusBadge.style.background = "#881111";
  }
}

initPoseLandmarker();

// 3-Sekunden-Countdown bevor gezählt wird
function startCountdown(seconds = 3) {
  isCountingActive = false;
  countdownOverlay.classList.remove("hidden");
  let remaining = seconds;
  countdownOverlay.textContent = remaining;
  playBeep(520, 100);

  const timer = setInterval(() => {
    remaining--;
    if (remaining > 0) {
      countdownOverlay.textContent = remaining;
      playBeep(520, 100);
    } else {
      clearInterval(timer);
      countdownOverlay.classList.add("hidden");
      isCountingActive = true;
      playBeep(880, 250);
      statusBadge.textContent = "LOS GEHT'S! Seitlich squatten.";
      statusBadge.style.background = "#005533";
    }
  }, 1000);
}

// 2. Live-Kamera starten + 3s Countdown
document.getElementById("webcamBtn").addEventListener("click", async () => {
  statusBadge.textContent = "Starte Kamera...";

  try {
    if (video.srcObject) {
      video.srcObject.getTracks().forEach((track) => track.stop());
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }

    video.srcObject = stream;
    await video.play();
    if (!isLoopRunning) predictLoop();
    startCountdown(3);
  } catch (err) {
    statusBadge.textContent = "Kamera-Fehler: " + err.message;
    statusBadge.style.background = "#881111";
  }
});

// 3. Video hochladen (ohne Countdown sofort starten)
document.getElementById("videoUpload").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  if (video.srcObject) {
    video.srcObject.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }

  video.src = URL.createObjectURL(file);
  video.loop = true;
  await video.play();
  isCountingActive = true;
  statusBadge.textContent = "Video-Analyse läuft...";
  if (!isLoopRunning) predictLoop();
});

// 4. Satz beenden & Zusammenfassung anzeigen
document.getElementById("finishSetBtn").addEventListener("click", () => {
  isCountingActive = false;
  const total = validReps + noReps;
  const quote = total > 0 ? Math.round((validReps / total) * 100) : 0;

  document.getElementById("sumValid").textContent = validReps;
  document.getElementById("sumInvalid").textContent = noReps;
  document.getElementById("sumQuote").textContent = quote + "%";

  const feedbackEl = document.getElementById("sumFeedback");
  if (total === 0) {
    feedbackEl.textContent = "Noch keine Wiederholungen erfasst.";
  } else if (quote >= 90) {
    feedbackEl.textContent = "Wettkampf-Niveau! Fast jede Wiederholung sauber unter parallel.";
  } else if (quote >= 70) {
    feedbackEl.textContent = "Guter Satz, aber achte bei Ermüdung darauf, die Hüfte tiefer zu setzen.";
  } else {
    feedbackEl.textContent = "Viele No-Reps – reduziere das Tempo und geh bewusst tiefer in den Squat.";
  }

  summaryModal.classList.remove("hidden");
});

document.getElementById("closeModalBtn").addEventListener("click", () => {
  summaryModal.classList.add("hidden");
  isCountingActive = true;
});

// 5. Reset-Button
document.getElementById("resetBtn").addEventListener("click", () => {
  validReps = 0;
  noReps = 0;
  isSquatting = false;
  reachedDepth = false;
  validCountEl.textContent = "0";
  noRepCountEl.textContent = "0";
  statusBadge.textContent = "Zähler zurückgesetzt.";
  statusBadge.style.background = "#222";
});

// 6. Haupt-Analyseschleife
function predictLoop() {
  isLoopRunning = true;
  let lastVideoTime = -1;

  function render() {
    if (
      poseLandmarker &&
      DrawingUtilsClass &&
      video.readyState >= 2 &&
      video.currentTime !== lastVideoTime &&
      !video.paused
    ) {
      lastVideoTime = video.currentTime;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      const results = poseLandmarker.detectForVideo(video, performance.now());
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (results.landmarks && results.landmarks.length > 0) {
        const landmarks = results.landmarks[0];
        const drawingUtils = new DrawingUtilsClass(ctx);

        drawingUtils.drawLandmarks(landmarks, { color: "#ffcc00", radius: 4 });
        drawingUtils.drawConnectors(landmarks, PoseLandmarkerClass.POSE_CONNECTIONS, {
          color: "#ffffff",
          lineWidth: 2
        });

        evaluateWallBallSquat(landmarks);
      }
    }
    requestAnimationFrame(render);
  }
  render();
}

// 7. HYROX Wall-Ball Logik + Visuelle Knie-Referenzlinie
function evaluateWallBallSquat(landmarks) {
  const leftVisibility = landmarks[23].visibility + landmarks[25].visibility;
  const rightVisibility = landmarks[24].visibility + landmarks[26].visibility;

  const hip = leftVisibility > rightVisibility ? landmarks[23] : landmarks[24];
  const knee = leftVisibility > rightVisibility ? landmarks[25] : landmarks[26];
  const ankle = leftVisibility > rightVisibility ? landmarks[27] : landmarks[28];

  // Visuelle Knie-Referenzlinie (gestrichelt) auf das Canvas zeichnen
  const kneeY = knee.y * canvas.height;
  const hipIsDeepEnough = hip.y > knee.y;

  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([8, 6]);
  ctx.moveTo(0, kneeY);
  ctx.lineTo(canvas.width, kneeY);
  ctx.lineWidth = 3;
  ctx.strokeStyle = hipIsDeepEnough ? "#00e676" : "#ffcc00";
  ctx.stroke();
  ctx.restore();

  // Erst zählen, wenn der Countdown abgelaufen ist
  if (!isCountingActive) return;

  const hipKneeDiff = knee.y - hip.y;
  const legLength = Math.abs(ankle.y - knee.y);

  if (hipKneeDiff < legLength * 0.25 && !isSquatting) {
    isSquatting = true;
    reachedDepth = false;
    statusBadge.textContent = "Runter...";
    statusBadge.style.background = "#333";
  }

  if (isSquatting && hipIsDeepEnough) {
    reachedDepth = true;
    statusBadge.textContent = "TIEFE ERREICHT! (OK)";
    statusBadge.style.background = "#006633";
  }

  if (isSquatting && hipKneeDiff > legLength * 0.45) {
    if (reachedDepth) {
      validReps++;
      validCountEl.textContent = validReps;
      statusBadge.textContent = "GÜLTIGE REP!";
      statusBadge.style.background = "#008844";
      playBeep(880, 150);
    } else {
      noReps++;
      noRepCountEl.textContent = noReps;
      statusBadge.textContent = "NO-REP! Nicht tief genug!";
      statusBadge.style.background = "#991111";
      playBeep(220, 300);
    }
    isSquatting = false;
    reachedDepth = false;
  }
}
