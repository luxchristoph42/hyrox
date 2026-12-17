// WICHTIG: Die URLs werden über Array-Bausteine zusammengesetzt, damit sie nicht gekürzt werden!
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

// HTML-Elemente aus der index.html verknüpfen
const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const statusBadge = document.getElementById("statusBadge");
const validCountEl = document.getElementById("validCount");
const noRepCountEl = document.getElementById("noRepCount");

let poseLandmarker = null;
let DrawingUtilsClass = null;
let PoseLandmarkerClass = null;

let validReps = 0;
let noReps = 0;
let isSquatting = false;
let reachedDepth = false;
let isLoopRunning = false;

// Audio-Feedback erzeugen (funktioniert ohne MP3-Dateien)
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

// 1. MediaPipe KI-Bibliothek und Modell dynamisch laden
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

    statusBadge.textContent = "KI bereit! Jetzt Kamera starten.";
    statusBadge.style.background = "#005533";
  } catch (err) {
    statusBadge.textContent = "KI-Fehler: " + err.message;
    statusBadge.style.background = "#881111";
    console.error(err);
  }
}

initPoseLandmarker();

// 2. Live-Kamera auf dem Smartphone starten
document.getElementById("webcamBtn").addEventListener("click", async () => {
  statusBadge.textContent = "Frage Kamera-Zugriff an...";

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    statusBadge.textContent = "Fehler: Kamera nur über HTTPS verfügbar!";
    statusBadge.style.background = "#881111";
    return;
  }

  try {
    // Laufende Streams vorher sauber beenden
    if (video.srcObject) {
      video.srcObject.getTracks().forEach((track) => track.stop());
    }

    // Rückkamera anfordern (mit Fallback, falls nicht vorhanden)
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false
      });
    }

    video.srcObject = stream;
    await video.play();
    statusBadge.textContent = "Live-Kamera aktiv! Seitlich hinstellen.";
    statusBadge.style.background = "#005533";

    if (!isLoopRunning) {
      predictLoop();
    }
  } catch (err) {
    statusBadge.textContent = "Kamera-Fehler: " + err.name + " – " + err.message;
    statusBadge.style.background = "#881111";
    console.error(err);
  }
});

// 3. Video aus Handy-Galerie hochladen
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
  statusBadge.textContent = "Video-Analyse läuft...";

  if (!isLoopRunning) {
    predictLoop();
  }
});

// 4. Zähler zurücksetzen
document.getElementById("resetBtn").addEventListener("click", () => {
  validReps = 0;
  noReps = 0;
  validCountEl.textContent = "0";
  noRepCountEl.textContent = "0";
  statusBadge.textContent = "Zähler zurückgesetzt.";
  statusBadge.style.background = "#222";
});

// 5. Hauptschleife: Zeichnet Skelett auf jedes Videobild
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

        // Gelbe Gelenkpunkte und weiße Verbindungslinien zeichnen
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

// 6. HYROX Wall-Ball Regelwerk (Seitenansicht: Hüfte unter Knie)
function evaluateWallBallSquat(landmarks) {
  // Die besser sichtbare Körperseite wählen (links: 23/25/27, rechts: 24/26/28)
  const leftVisibility = landmarks[23].visibility + landmarks[25].visibility;
  const rightVisibility = landmarks[24].visibility + landmarks[26].visibility;

  const hip = leftVisibility > rightVisibility ? landmarks[23] : landmarks[24];
  const knee = leftVisibility > rightVisibility ? landmarks[25] : landmarks[26];
  const ankle = leftVisibility > rightVisibility ? landmarks[27] : landmarks[28];

  // Im Bild ist Y=0 oben und Y=1 unten -> hip.y > knee.y bedeutet Hüfte ist tiefer als Knie
  const hipKneeDiff = knee.y - hip.y;
  const legLength = Math.abs(ankle.y - knee.y);

  // Kniebeuge beginnt
  if (hipKneeDiff < legLength * 0.25 && !isSquatting) {
    isSquatting = true;
    reachedDepth = false;
    statusBadge.textContent = "Runter...";
    statusBadge.style.background = "#333";
  }

  // HYROX-Tiefe erreicht
  if (isSquatting && hip.y > knee.y) {
    reachedDepth = true;
    statusBadge.textContent = "TIEFE ERREICHT! (OK)";
    statusBadge.style.background = "#006633";
  }

  // Wieder komplett aufgestanden -> Rep bewerten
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
