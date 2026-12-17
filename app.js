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
let runningMode = "VIDEO";
let validReps = 0;
let noReps = 0;

// Bewegungs-Status für Squat-Erkennung
let isSquatting = false;
let reachedDepth = false;

// Audio-Feedback (ohne externe Sound-Dateien)
function playBeep(frequency, duration = 150) {
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const oscillator = audioCtx.createOscillator();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, audioCtx.currentTime);
  oscillator.connect(audioCtx.destination);
  oscillator.start();
  setTimeout(() => oscillator.stop(), duration);
}

// 1. MediaPipe KI-Modell initialisieren
async function initPoseLandmarker() {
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
    runningMode: runningMode,
    numPoses: 1
  });
  statusBadge.textContent = "Bereit! Bitte seitlich zur Kamera stellen.";
}

initPoseLandmarker();

// 2. Live-Kamera starten
document.getElementById("webcamBtn").addEventListener("click", async () => {
  if (!poseLandmarker) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" }
  });
  video.srcObject = stream;
  video.play();
  video.onloadeddata = () => predictLoop();
});

// 3. Video aus Galerie hochladen
document.getElementById("videoUpload").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  video.srcObject = null;
  video.src = URL.createObjectURL(file);
  video.loop = true;
  video.play();
  video.onloadeddata = () => predictLoop();
});

// 4. Reset-Button
document.getElementById("resetBtn").addEventListener("click", () => {
  validReps = 0;
  noReps = 0;
  validCountEl.textContent = "0";
  noRepCountEl.textContent = "0";
  statusBadge.textContent = "Zähler zurückgesetzt.";
});

// 5. Haupt-Analyseschleife
async function predictLoop() {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const drawingUtils = new DrawingUtils(ctx);

  let lastVideoTime = -1;

  async function render() {
    if (video.currentTime !== lastVideoTime && !video.paused && !video.ended) {
      lastVideoTime = video.currentTime;
      const results = poseLandmarker.detectForVideo(video, performance.now());

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (results.landmarks && results.landmarks.length > 0) {
        const landmarks = results.landmarks[0];

        // Skelett zeichnen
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

// 6. HYROX Wall-Ball Logik (Seitenansicht)
function evaluateWallBallSquat(landmarks) {
  // MediaPipe Punkte: 23/24 = Hüfte, 25/26 = Knie, 27/28 = Knöchel
  // Wir nehmen die jeweils besser sichtbare Körperseite
  const leftVisibility = landmarks[23].visibility + landmarks[25].visibility;
  const rightVisibility = landmarks[24].visibility + landmarks[26].visibility;

  const hip = leftVisibility > rightVisibility ? landmarks[23] : landmarks[24];
  const knee = leftVisibility > rightVisibility ? landmarks[25] : landmarks[26];
  const ankle = leftVisibility > rightVisibility ? landmarks[27] : landmarks[28];

  // Y-Koordinate: 0 ist oben im Bild, 1 ist unten im Bild!
  // Hüfte unter Knie bedeutet: hip.y > knee.y
  const hipKneeDiff = knee.y - hip.y;
  const legLength = Math.abs(ankle.y - knee.y);

  // Schwelle: Wenn Hüfte sich dem Knie auf 25% der Unterschenkellänge nähert -> Squat gestartet
  if (hipKneeDiff < legLength * 0.25 && !isSquatting) {
    isSquatting = true;
    reachedDepth = false;
    statusBadge.textContent = "Runter...";
    statusBadge.style.background = "#333";
  }

  // HYROX Standard: Hüftgelenk tiefer als Kniegelenk
  if (isSquatting && hip.y > knee.y) {
    reachedDepth = true;
    statusBadge.textContent = "TIEFE ERREICHT! (OK)";
    statusBadge.style.background = "#006633";
  }

  // Wieder aufgestanden (Hüfte deutlich über Knie)
  if (isSquatting && hipKneeDiff > legLength * 0.45) {
    if (reachedDepth) {
      validReps++;
      validCountEl.textContent = validReps;
      statusBadge.textContent = "GÜLTIGE REP!";
      statusBadge.style.background = "#008844";
      playBeep(880, 150); // Hoher Ton = Gültig
    } else {
      noReps++;
      noRepCountEl.textContent = noReps;
      statusBadge.textContent = "NO-REP! Nicht tief genug!";
      statusBadge.style.background = "#991111";
      playBeep(220, 300); // Tiefer Ton = No-Rep
    }
    isSquatting = false;
    reachedDepth = false;
  }
}
