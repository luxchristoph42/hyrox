import {
  PoseLandmarker,
  FilesetResolver,
  DrawingUtils
} from "https://jsdelivr.net";

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const statusBadge = document.getElementById("statusBadge");
const validCountEl = document.getElementById("validCount");
const noRepCountEl = document.getElementById("noRepCount");

let poseLandmarker;
let validReps = 0;
let noReps = 0;
let isSquatting = false;
let reachedDepth = false;
let isLoopRunning = false;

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

// 1. MediaPipe KI-Modell mit vollständigen URLs laden
async function initPoseLandmarker() {
  try {
    statusBadge.textContent = "Lade KI-Modell...";
    const vision = await FilesetResolver.forVisionTasks(
      "https://jsdelivr.net"
    );
    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          "https://googleapis.com",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numPoses: 1
    });
    statusBadge.textContent = "KI bereit! Starte Kamera oder lade ein Video hoch.";
  } catch (err) {
    statusBadge.textContent = "Fehler beim Laden der KI: " + err.message;
    console.error(err);
  }
}

initPoseLandmarker();

// 2. Live-Kamera starten (mit Fallback & klarer Fehlermeldung)
document.getElementById("webcamBtn").addEventListener("click", async () => {
  if (!poseLandmarker) {
    statusBadge.textContent = "Bitte kurz warten, KI lädt noch...";
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    statusBadge.textContent = "Kamera blockiert! Nutze localhost oder HTTPS.";
    return;
  }

  try {
    // Erst Rückkamera (Handy), falls nicht vorhanden jede verfügbare Kamera (Laptop)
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
    video.onloadedmetadata = () => {
      video.play();
      statusBadge.textContent = "Live-Kamera aktiv! Seitlich hinstellen.";
      if (!isLoopRunning) predictLoop();
    };
  } catch (err) {
    statusBadge.textContent = "Kamera-Fehler: " + err.name + " (Berechtigung prüfen)";
    console.error("Kamera-Fehler:", err);
  }
});

// 3. Video aus Galerie hochladen
document.getElementById("videoUpload").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (video.srcObject) {
    video.srcObject.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }
  video.src = URL.createObjectURL(file);
  video.loop = true;
  video.onloadeddata = () => {
    video.play();
    statusBadge.textContent = "Video läuft...";
    if (!isLoopRunning) predictLoop();
  };
});

// 4. Reset-Button
document.getElementById("resetBtn").addEventListener("click", () => {
  validReps = 0;
  noReps = 0;
  validCountEl.textContent = "0";
  noRepCountEl.textContent = "0";
  statusBadge.textContent = "Zähler zurückgesetzt.";
  statusBadge.style.background = "#222";
});

// 5. Haupt-Analyseschleife
function predictLoop() {
  isLoopRunning = true;
  const drawingUtils = new DrawingUtils(ctx);
  let lastVideoTime = -1;

  function render() {
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime && !video.paused) {
      lastVideoTime = video.currentTime;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      const results = poseLandmarker.detectForVideo(video, performance.now());
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (results.landmarks && results.landmarks.length > 0) {
        const landmarks = results.landmarks[0];
        drawingUtils.drawLandmarks(landmarks, { color: "#ffcc00", radius: 4 });
        drawingUtils.drawConnectors(landmarks, PoseLandmarker.POSE_CONNECTIONS, {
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

// 6. HYROX Wall-Ball Logik
function evaluateWallBallSquat(landmarks) {
  const leftVisibility = landmarks[23].visibility + landmarks[25].visibility;
  const rightVisibility = landmarks[24].visibility + landmarks[26].visibility;

  const hip = leftVisibility > rightVisibility ? landmarks[23] : landmarks[24];
  const knee = leftVisibility > rightVisibility ? landmarks[25] : landmarks[26];
  const ankle = leftVisibility > rightVisibility ? landmarks[27] : landmarks[28];

  const hipKneeDiff = knee.y - hip.y;
  const legLength = Math.abs(ankle.y - knee.y);

  if (hipKneeDiff < legLength * 0.25 && !isSquatting) {
    isSquatting = true;
    reachedDepth = false;
    statusBadge.textContent = "Runter...";
    statusBadge.style.background = "#333";
  }

  if (isSquatting && hip.y > knee.y) {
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
