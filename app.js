(() => {
  'use strict';

  const STORAGE_KEY = 'snapsolver_settings_v1';
  const REQUEST_TIMEOUT_MS = 60000;
  const MAX_IMAGE_SIDE = 1280;
  const JPEG_QUALITY = 0.78;

  const PROMPTS = {
    short:
      'Реши все задания на фото. Выдай ТОЛЬКО финальные ответы (номер задания — ответ), максимально кратко, без объяснений, формул и вступлений. Язык: русский.',
    detailed:
      'Реши все задания на фото. Дай четкий ответ и краткое понятное решение по шагам на русском языке. Без воды.'
  };

  const DEFAULT_SETTINGS = {
    captureMode: 'single', // 'single' | 'batch'
    answerMode: 'short',   // 'short' | 'detailed'
    selectedDeviceId: '',
    geminiKey: '',
    geminiModel: 'gemini-3.8-flash',
    customProxy: '',
    openrouterKey: '',
    openrouterModel: 'openrouter/free',
    groqKey: '',
    groqModel: 'qwen/qwen3.8-27b',
    fontSize: 22,
    stealthBrightness: 85 // 85 = #555555
  };

  // DOM References
  const dom = {
    app: document.getElementById('app'),
    video: document.getElementById('cameraVideo'),
    shutterFlash: document.getElementById('shutterFlash'),
    cameraFallback: document.getElementById('cameraFallback'),
    cameraErrorText: document.getElementById('cameraErrorText'),
    retryCameraBtn: document.getElementById('retryCameraBtn'),
    fallbackNativeCamBtn: document.getElementById('fallbackNativeCamBtn'),

    topBar: document.getElementById('topBar'),
    bottomArea: document.getElementById('bottomArea'),
    captureModeBtns: document.querySelectorAll('[data-capture-mode]'),
    answerModeBtns: document.querySelectorAll('[data-answer-mode]'),
    stealthBtn: document.getElementById('stealthBtn'),
    settingsBtn: document.getElementById('settingsBtn'),

    zoomToggleBtn: document.getElementById('zoomToggleBtn'),
    lensBadge: document.getElementById('lensBadge'),
    batchTray: document.getElementById('batchTray'),
    batchThumbs: document.getElementById('batchThumbs'),
    clearBatchBtn: document.getElementById('clearBatchBtn'),
    solveBatchBtn: document.getElementById('solveBatchBtn'),

    nativeCameraBtn: document.getElementById('nativeCameraBtn'),
    nativeCameraInput: document.getElementById('nativeCameraInput'),
    shutterBtn: document.getElementById('shutterBtn'),
    switchLensBtn: document.getElementById('switchLensBtn'),
    switchLensLabel: document.getElementById('switchLensLabel'),

    loadingOverlay: document.getElementById('loadingOverlay'),
    loadingStatus: document.getElementById('loadingStatus'),
    cancelRequestBtn: document.getElementById('cancelRequestBtn'),

    resultOverlay: document.getElementById('resultOverlay'),
    resultModelBadge: document.getElementById('resultModelBadge'),
    resultText: document.getElementById('resultText'),
    copyResultBtn: document.getElementById('copyResultBtn'),
    resultStealthBtn: document.getElementById('resultStealthBtn'),
    newPhotoBtn: document.getElementById('newPhotoBtn'),

    stealthOverlay: document.getElementById('stealthOverlay'),
    stealthExitZone: document.getElementById('stealthExitZone'),
    stealthModelBadge: document.getElementById('stealthModelBadge'),
    stealthAnswerText: document.getElementById('stealthAnswerText'),

    toast: document.getElementById('toast'),

    settingsDialog: document.getElementById('settingsDialog'),
    settingsForm: document.getElementById('settingsForm'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    geminiKeyInput: document.getElementById('geminiKeyInput'),
    geminiModelInput: document.getElementById('geminiModelInput'),
    customProxyInput: document.getElementById('customProxyInput'),
    testProxyBtn: document.getElementById('testProxyBtn'),
    testProxyResult: document.getElementById('testProxyResult'),
    openrouterKeyInput: document.getElementById('openrouterKeyInput'),
    openrouterModelInput: document.getElementById('openrouterModelInput'),
    groqKeyInput: document.getElementById('groqKeyInput'),
    groqModelInput: document.getElementById('groqModelInput'),
    fontSizeSlider: document.getElementById('fontSizeSlider'),
    fontSizeValue: document.getElementById('fontSizeValue'),
    stealthBrightnessSlider: document.getElementById('stealthBrightnessSlider'),
    stealthBrightnessValue: document.getElementById('stealthBrightnessValue'),
    stealthPreview: document.getElementById('stealthPreview'),
    presetChips: document.querySelectorAll('[data-model-preset]'),
    toggleEyeBtns: document.querySelectorAll('.toggle-eye')
  };

  // App State
  const state = {
    settings: loadSettings(),
    stream: null,
    videoTrack: null,
    rearDevices: [],
    currentDeviceIndex: 0,
    zoomCapabilities: null,
    isUltraWideZoom: false,
    batchQueue: [], // Array of { id, dataUrl, base64 }
    isStealth: false,
    stealthHasAnswer: false,
    panicHidden: false,
    isSolving: false,
    activeAbortController: null,
    lastAnswerText: '',
    lastModelLabel: '',
    wakeLock: null,
    toastTimer: null
  };

  // Reusable offscreen canvas for compression
  const compressCanvas = document.createElement('canvas');
  const compressCtx = compressCanvas.getContext('2d');

  // --- Utilities ---

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  function brightnessToHex(val) {
    const clamped = Math.max(10, Math.min(200, Number(val) || 85));
    const hex = clamped.toString(16).padStart(2, '0');
    return `#${hex}${hex}${hex}`;
  }

  function applyVisualSettings() {
    const root = document.documentElement;
    const fontSize = Math.max(16, Math.min(48, Number(state.settings.fontSize) || 22));
    const stealthHex = brightnessToHex(state.settings.stealthBrightness);
    root.style.setProperty('--answer-font-size', `${fontSize}px`);
    root.style.setProperty('--stealth-color', stealthHex);
  }

  function vibrate(pattern) {
    try {
      if (typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignore unsupported vibrate
    }
  }

  function showToast(message, durationMs = 2200) {
    if (state.isStealth) return;
    clearTimeout(state.toastTimer);
    dom.toast.textContent = message;
    dom.toast.classList.remove('hidden');
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.add('hidden');
    }, durationMs);
  }

  function flashShutter() {
    if (state.isStealth) return;
    dom.shutterFlash.classList.add('active');
    requestAnimationFrame(() => {
      setTimeout(() => dom.shutterFlash.classList.remove('active'), 35);
    });
  }

  function getGeminiBaseUrl(customProxyOverride) {
    const raw = (customProxyOverride !== undefined ? customProxyOverride : state.settings.customProxy || '').trim();
    if (raw) return raw.replace(/\/+$/, '');
    return `${window.location.origin}/api/gemini`;
  }

  function stripThinkBlocks(text) {
    if (!text) return '';
    return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !state.wakeLock) {
        state.wakeLock = await navigator.wakeLock.request('screen');
        state.wakeLock.addEventListener('release', () => {
          state.wakeLock = null;
        });
      }
    } catch {
      // Wake lock optional
    }
  }

  function releaseWakeLock() {
    try {
      if (state.wakeLock) {
        state.wakeLock.release();
        state.wakeLock = null;
      }
    } catch {
      // Ignore
    }
  }

  // --- Camera Management ---

  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
      state.videoTrack = null;
    }
  }

  function isFrontCameraLabel(label) {
    return /\b(front|user|selfie)\b|передн|фронт|facing front/i.test(label || '');
  }

  async function refreshRearDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      const rearOnly = videoInputs.filter((d) => !isFrontCameraLabel(d.label));
      state.rearDevices = rearOnly.length > 0 ? rearOnly : videoInputs;

      const activeId = state.videoTrack?.getSettings?.().deviceId || state.settings.selectedDeviceId;
      const idx = state.rearDevices.findIndex((d) => d.deviceId === activeId);
      state.currentDeviceIndex = idx >= 0 ? idx : 0;

      updateLensUI();
    } catch {
      // Keep existing device list
    }
  }

  function updateLensUI() {
    const total = state.rearDevices.length;
    if (total > 1) {
      dom.switchLensLabel.textContent = `Линза ${state.currentDeviceIndex + 1}/${total}`;
      const current = state.rearDevices[state.currentDeviceIndex];
      const cleanLabel = current?.label ? current.label.replace(/camera\d*\s*/i, '').trim() : '';
      if (cleanLabel) {
        dom.lensBadge.textContent = cleanLabel;
        dom.lensBadge.classList.remove('hidden');
      } else {
        dom.lensBadge.classList.add('hidden');
      }
    } else {
      dom.switchLensLabel.textContent = 'Модуль';
      dom.lensBadge.classList.add('hidden');
    }
  }

  function setupHardwareZoom(track) {
    state.zoomCapabilities = null;
    state.isUltraWideZoom = false;
    dom.zoomToggleBtn.classList.add('hidden');
    dom.zoomToggleBtn.classList.remove('active');

    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities();
      if (caps && caps.zoom && typeof caps.zoom.min === 'number' && caps.zoom.min < 1.0) {
        state.zoomCapabilities = caps.zoom;
        const minLabel = `${Number(caps.zoom.min.toFixed(1))}x`;
        dom.zoomToggleBtn.textContent = minLabel;
        dom.zoomToggleBtn.classList.remove('hidden');
      }
    } catch {
      // Zoom capabilities unsupported
    }
  }

  async function toggleHardwareZoom() {
    if (!state.videoTrack || !state.zoomCapabilities) return;
    const targetZoom = state.isUltraWideZoom ? 1.0 : state.zoomCapabilities.min;
    try {
      await state.videoTrack.applyConstraints({
        advanced: [{ zoom: targetZoom }]
      });
      state.isUltraWideZoom = !state.isUltraWideZoom;
      const minLabel = `${Number(state.zoomCapabilities.min.toFixed(1))}x`;
      dom.zoomToggleBtn.textContent = state.isUltraWideZoom ? '1x' : minLabel;
      dom.zoomToggleBtn.classList.toggle('active', state.isUltraWideZoom);
      vibrate(20);
    } catch {
      showToast('Зум не поддерживается этим модулем');
    }
  }

  async function startCamera(deviceId = '') {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraFallback('Браузер не поддерживает прямой доступ к камере. Используйте «Родную камеру».');
      return;
    }

    stopCamera();
    dom.cameraFallback.classList.add('hidden');

    const baseVideo = {
      width: { ideal: 1920 },
      height: { ideal: 1080 }
    };

    const constraintsList = [];
    if (deviceId) {
      constraintsList.push({ audio: false, video: { ...baseVideo, deviceId: { exact: deviceId } } });
    }
    constraintsList.push({ audio: false, video: { ...baseVideo, facingMode: { ideal: 'environment' } } });
    constraintsList.push({ audio: false, video: true });

    let stream = null;
    let lastError = null;
    for (const constraints of constraintsList) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!stream) {
      const msg =
        lastError?.name === 'NotAllowedError'
          ? 'Доступ к камере запрещен. Разрешите камеру в Chrome или используйте «Родную камеру».'
          : 'Не удалось запустить камеру. Используйте «Родную камеру» или повторите.';
      showCameraFallback(msg);
      return;
    }

    state.stream = stream;
    state.videoTrack = stream.getVideoTracks()[0] || null;
    dom.video.srcObject = stream;

    try {
      await dom.video.play();
    } catch {
      // Autoplay handled by playsinline + muted
    }

    const actualDeviceId = state.videoTrack?.getSettings?.().deviceId;
    if (actualDeviceId) {
      state.settings.selectedDeviceId = actualDeviceId;
      saveSettings();
    }

    setupHardwareZoom(state.videoTrack);
    await refreshRearDevices();
  }

  function showCameraFallback(message) {
    dom.cameraErrorText.textContent = message;
    dom.cameraFallback.classList.remove('hidden');
  }

  async function switchRearCamera() {
    await refreshRearDevices();
    if (state.rearDevices.length <= 1) {
      showToast('Доступен только 1 задний модуль. Для 0.5x нажмите «Родная»');
      return;
    }

    state.currentDeviceIndex = (state.currentDeviceIndex + 1) % state.rearDevices.length;
    const nextDevice = state.rearDevices[state.currentDeviceIndex];
    vibrate(25);
    await startCamera(nextDevice.deviceId);
    showToast(`Модуль ${state.currentDeviceIndex + 1}/${state.rearDevices.length}`);
  }

  // --- Image Capture & Compression ---

  function compressToJpeg(source, srcWidth, srcHeight) {
    if (!srcWidth || !srcHeight) {
      throw new Error('Камера еще не готова');
    }

    let targetW = srcWidth;
    let targetH = srcHeight;
    const maxSide = Math.max(srcWidth, srcHeight);
    if (maxSide > MAX_IMAGE_SIDE) {
      const scale = MAX_IMAGE_SIDE / maxSide;
      targetW = Math.round(srcWidth * scale);
      targetH = Math.round(srcHeight * scale);
    }

    compressCanvas.width = targetW;
    compressCanvas.height = targetH;
    compressCtx.drawImage(source, 0, 0, targetW, targetH);

    const dataUrl = compressCanvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const base64 = dataUrl.split(',')[1];
    return {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dataUrl,
      base64
    };
  }

  function captureFromVideo() {
    if (!dom.video.videoWidth || !dom.video.videoHeight) {
      throw new Error('Камера не активна');
    }
    return compressToJpeg(dom.video, dom.video.videoWidth, dom.video.videoHeight);
  }

  async function compressFile(file) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      try {
        return compressToJpeg(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    }

    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          resolve(compressToJpeg(img, img.naturalWidth, img.naturalHeight));
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Не удалось прочитать изображение'));
      };
      img.src = url;
    });
  }

  // --- Batch Queue ---

  function renderBatchTray() {
    const count = state.batchQueue.length;
    if (state.settings.captureMode !== 'batch' || count === 0) {
      dom.batchTray.classList.add('hidden');
      return;
    }

    dom.batchTray.classList.remove('hidden');
    dom.solveBatchBtn.textContent = `Решить (${count})`;

    dom.batchThumbs.innerHTML = '';
    for (const item of state.batchQueue) {
      const wrap = document.createElement('div');
      wrap.className = 'thumb-item';

      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = 'Фото в очереди';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'thumb-remove';
      delBtn.textContent = '×';
      delBtn.setAttribute('aria-label', 'Удалить фото');
      delBtn.addEventListener('click', () => {
        state.batchQueue = state.batchQueue.filter((x) => x.id !== item.id);
        renderBatchTray();
      });

      wrap.append(img, delBtn);
      dom.batchThumbs.appendChild(wrap);
    }
  }

  async function handleCapturedImage(photo) {
    if (state.settings.captureMode === 'batch') {
      state.batchQueue.push(photo);
      renderBatchTray();
      if (!state.isStealth) {
        showToast(`Добавлено фото (${state.batchQueue.length})`);
      }
    } else {
      await solveImages([photo]);
    }
  }

  async function triggerShutterCapture() {
    if (state.isSolving) return;
    try {
      const photo = captureFromVideo();
      flashShutter();
      vibrate(40);
      await handleCapturedImage(photo);
    } catch (err) {
      if (state.isStealth) {
        vibrate([80, 60, 80]);
      } else {
        showToast(err.message || 'Камера еще запускается');
      }
    }
  }

  // --- AI API Clients & Fallback Chain ---

  async function fetchWithTimeout(url, options, parentSignal, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Таймаут (${Math.round(timeoutMs / 1000)}с)`)), timeoutMs);

    const onParentAbort = () => controller.abort(new Error('Отменено пользователем'));
    if (parentSignal) {
      if (parentSignal.aborted) {
        clearTimeout(timer);
        throw new Error('Отменено пользователем');
      }
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  function isAppsScriptProxy(url) {
    return /script\.google\.com/i.test(url || '');
  }

  async function postToGeminiEndpoint(baseUrl, pathAndQuery, payload, signal, timeoutMs = REQUEST_TIMEOUT_MS) {
    if (isAppsScriptProxy(baseUrl)) {
      const res = await fetchWithTimeout(
        baseUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ path: pathAndQuery, payload })
        },
        signal,
        timeoutMs
      );
      const text = await res.text();
      let wrapped = null;
      try {
        wrapped = JSON.parse(text);
      } catch {
        throw new Error(`Apps Script вернул не JSON (HTTP ${res.status})`);
      }
      const status = typeof wrapped?.status === 'number' ? wrapped.status : res.status;
      const data = wrapped?.data !== undefined ? wrapped.data : wrapped;
      return { ok: status >= 200 && status < 300, status, data };
    }

    const res = await fetchWithTimeout(
      `${baseUrl}${pathAndQuery}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      },
      signal,
      timeoutMs
    );
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  }

  async function callGemini(images, systemPrompt, signal) {
    const key = (state.settings.geminiKey || '').trim();
    if (!key) throw new Error('Не задан Gemini API Key');

    const model = (state.settings.geminiModel || 'gemini-3.8-flash').trim();
    const baseUrl = getGeminiBaseUrl();
    const pathAndQuery = `/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

    const userParts = [
      { text: images.length > 1 ? 'Реши все задания на этих фотографиях.' : 'Реши все задания на этом фото.' },
      ...images.map((img) => ({
        inlineData: {
          mimeType: 'image/jpeg',
          data: img.base64
        }
      }))
    ];

    const generationConfig = {
      temperature: 0.2
    };
    if (state.settings.answerMode === 'short' && /^gemini-(3|4)/i.test(model)) {
      generationConfig.thinkingConfig = { thinkingLevel: 'low' };
    }

    const body = {
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      contents: [
        {
          role: 'user',
          parts: userParts
        }
      ],
      generationConfig
    };

    const { ok, status, data } = await postToGeminiEndpoint(baseUrl, pathAndQuery, body, signal, REQUEST_TIMEOUT_MS);
    if (!ok) {
      const apiMsg = data?.error?.message || `HTTP ${status}`;
      throw new Error(`Gemini (${status}): ${apiMsg}`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const answerParts = parts.filter((p) => typeof p.text === 'string' && !p.thought);
    const finalParts = answerParts.length > 0 ? answerParts : parts.filter((p) => typeof p.text === 'string');
    const text = stripThinkBlocks(finalParts.map((p) => p.text).join('\n').trim());

    if (!text) {
      const blockReason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
      throw new Error(`Gemini вернул пустой ответ${blockReason ? ` (${blockReason})` : ''}`);
    }

    return { text, modelLabel: `Gemini • ${model}` };
  }

  async function callOpenAICompatible({ providerName, endpoint, apiKey, model, images, systemPrompt, extraHeaders, maxImages, signal }) {
    const key = (apiKey || '').trim();
    if (!key) throw new Error(`Не задан ${providerName} API Key`);

    const sliced = maxImages ? images.slice(0, maxImages) : images;
    const content = [
      { type: 'text', text: sliced.length > 1 ? 'Реши все задания на этих фотографиях.' : 'Реши все задания на этом фото.' },
      ...sliced.map((img) => ({
        type: 'image_url',
        image_url: { url: img.dataUrl }
      }))
    ];

    const body = {
      model: model.trim(),
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content }
      ]
    };

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          ...extraHeaders
        },
        body: JSON.stringify(body)
      },
      signal
    );

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const apiMsg = data?.error?.message || `HTTP ${res.status}`;
      throw new Error(`${providerName} (${res.status}): ${apiMsg}`);
    }

    const rawContent = data?.choices?.[0]?.message?.content;
    const text = stripThinkBlocks(
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((c) => c.text || '').join('\n')
          : ''
    );

    if (!text) {
      throw new Error(`${providerName} вернул пустой ответ`);
    }

    const usedModel = data?.model || model.trim();
    return { text, modelLabel: `${providerName} • ${usedModel}` };
  }

  async function solveImages(images) {
    if (!images || images.length === 0 || state.isSolving) return;

    const hasAnyKey =
      state.settings.geminiKey.trim() ||
      state.settings.openrouterKey.trim() ||
      state.settings.groqKey.trim();

    if (!hasAnyKey) {
      if (state.isStealth) {
        showStealthAnswer('Нет API ключей. Выйдите из стелса и укажите ключ в настройках.', 'Ошибка');
        vibrate([100, 60, 100]);
      } else {
        showToast('Добавьте хотя бы один API-ключ в настройках ⚙️');
        openSettings();
      }
      return;
    }

    state.isSolving = true;
    const controller = new AbortController();
    state.activeAbortController = controller;

    if (!state.isStealth) {
      dom.loadingOverlay.classList.remove('hidden');
      dom.loadingStatus.textContent = 'Отправка фото...';
    }

    const systemPrompt = PROMPTS[state.settings.answerMode] || PROMPTS.short;

    const providers = [
      {
        name: 'Gemini',
        hasKey: Boolean(state.settings.geminiKey.trim()),
        run: () => callGemini(images, systemPrompt, controller.signal)
      },
      {
        name: 'OpenRouter',
        hasKey: Boolean(state.settings.openrouterKey.trim()),
        run: () =>
          callOpenAICompatible({
            providerName: 'OpenRouter',
            endpoint: 'https://openrouter.ai/api/v1/chat/completions',
            apiKey: state.settings.openrouterKey,
            model: state.settings.openrouterModel || 'openrouter/free',
            images,
            systemPrompt,
            extraHeaders: {
              'HTTP-Referer': window.location.origin,
              'X-Title': 'SnapSolver'
            },
            signal: controller.signal
          })
      },
      {
        name: 'Groq',
        hasKey: Boolean(state.settings.groqKey.trim()),
        run: () =>
          callOpenAICompatible({
            providerName: 'Groq',
            endpoint: 'https://api.groq.com/openai/v1/chat/completions',
            apiKey: state.settings.groqKey,
            model: state.settings.groqModel || 'qwen/qwen3.8-27b',
            images,
            systemPrompt,
            extraHeaders: {},
            maxImages: 3,
            signal: controller.signal
          })
      }
    ];

    const errors = [];
    let result = null;

    try {
      for (const provider of providers) {
        if (controller.signal.aborted) break;
        if (!provider.hasKey) {
          errors.push(`${provider.name}: ключ не задан`);
          continue;
        }

        if (!state.isStealth) {
          dom.loadingStatus.textContent = `Запрос в ${provider.name}...`;
        }

        try {
          result = await provider.run();
          break;
        } catch (err) {
          if (controller.signal.aborted) break;
          errors.push(err?.message || `${provider.name}: ошибка сети`);
        }
      }

      if (controller.signal.aborted) {
        return;
      }

      if (result) {
        state.batchQueue = [];
        renderBatchTray();
        state.lastAnswerText = result.text;
        state.lastModelLabel = result.modelLabel;

        if (state.isStealth) {
          vibrate([50, 50, 50]);
          showStealthAnswer(result.text, result.modelLabel);
        } else {
          vibrate([40, 40, 40]);
          showNormalResult(result.text, result.modelLabel, false);
        }
      } else {
        const errorText = `Не удалось получить ответ:\n\n${errors.join('\n')}`;
        if (state.isStealth) {
          vibrate([120, 60, 120]);
          showStealthAnswer(errorText, 'Ошибка');
        } else {
          showNormalResult(errorText, 'Все провайдеры недоступны', true);
        }
      }
    } finally {
      state.isSolving = false;
      state.activeAbortController = null;
      dom.loadingOverlay.classList.add('hidden');
    }
  }

  // --- Result Display ---

  function showNormalResult(text, modelLabel, isError = false) {
    dom.resultModelBadge.textContent = modelLabel;
    dom.resultText.textContent = text;
    dom.resultText.classList.toggle('is-error', isError);
    dom.resultOverlay.classList.remove('hidden');
  }

  function hideNormalResult() {
    dom.resultOverlay.classList.add('hidden');
  }

  // --- Stealth Mode ---

  function enterStealthMode() {
    state.isStealth = true;
    state.panicHidden = false;
    dom.app.classList.add('is-stealth');
    dom.stealthOverlay.classList.remove('hidden', 'panic-hidden');
    dom.loadingOverlay.classList.add('hidden');
    dom.toast.classList.add('hidden');

    if (!dom.resultOverlay.classList.contains('hidden') && state.lastAnswerText) {
      dom.resultOverlay.classList.add('hidden');
      showStealthAnswer(state.lastAnswerText, state.lastModelLabel);
    } else {
      clearStealthAnswer();
    }

    requestWakeLock();
    vibrate(30);
  }

  function exitStealthMode() {
    state.isStealth = false;
    state.panicHidden = false;
    dom.app.classList.remove('is-stealth');
    dom.stealthOverlay.classList.add('hidden');
    dom.stealthOverlay.classList.remove('panic-hidden');
    releaseWakeLock();
    vibrate([30, 40, 30]);

    if (state.stealthHasAnswer && state.lastAnswerText) {
      showNormalResult(state.lastAnswerText, state.lastModelLabel || 'Ответ', false);
    }
  }

  function showStealthAnswer(text, modelLabel) {
    state.stealthHasAnswer = true;
    state.panicHidden = false;
    dom.stealthOverlay.classList.remove('panic-hidden');
    dom.stealthModelBadge.textContent = modelLabel || '';
    dom.stealthAnswerText.textContent = text;
    dom.stealthOverlay.scrollTop = 0;
  }

  function clearStealthAnswer() {
    state.stealthHasAnswer = false;
    state.panicHidden = false;
    dom.stealthOverlay.classList.remove('panic-hidden');
    dom.stealthModelBadge.textContent = '';
    dom.stealthAnswerText.textContent = '';
  }

  function setupStealthGestures() {
    // 1. Long press (1.5s) in top-right corner to exit stealth mode
    let exitTimer = null;
    let exitTriggered = false;

    const cancelExitTimer = () => {
      if (exitTimer) {
        clearTimeout(exitTimer);
        exitTimer = null;
      }
    };

    dom.stealthExitZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      exitTriggered = false;
      cancelExitTimer();
      exitTimer = setTimeout(() => {
        exitTriggered = true;
        exitStealthMode();
      }, 1500);
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach((evt) => {
      dom.stealthExitZone.addEventListener(evt, (e) => {
        e.stopPropagation();
        cancelExitTimer();
        // If user quickly tapped the top-right corner instead of holding, treat as normal stealth tap
        if (evt === 'pointerup' && !exitTriggered && state.isStealth) {
          handleStealthTap();
        }
      });
    });

    // 2. Tap to shoot / Double-tap for Panic Mode
    let downX = 0;
    let downY = 0;
    let lastTapTime = 0;
    let singleTapTimer = null;

    function handleStealthTap() {
      const now = Date.now();
      const isDoubleTap = now - lastTapTime < 320;

      if (state.stealthHasAnswer) {
        if (isDoubleTap) {
          clearTimeout(singleTapTimer);
          lastTapTime = 0;
          // Panic Mode toggle: hide/restore answer text
          state.panicHidden = !state.panicHidden;
          dom.stealthOverlay.classList.toggle('panic-hidden', state.panicHidden);
          return;
        }

        lastTapTime = now;
        clearTimeout(singleTapTimer);
        singleTapTimer = setTimeout(() => {
          // In Panic Mode, single tap does nothing so accidental touches never reveal text
          if (state.panicHidden || !state.isStealth) return;
          clearStealthAnswer();
          triggerShutterCapture();
        }, 330);
        return;
      }

      // No answer shown yet: pure black screen
      if (state.settings.captureMode === 'batch') {
        if (isDoubleTap && state.batchQueue.length > 0) {
          clearTimeout(singleTapTimer);
          lastTapTime = 0;
          vibrate([30, 30]);
          solveImages([...state.batchQueue]);
          return;
        }
        lastTapTime = now;
        clearTimeout(singleTapTimer);
        singleTapTimer = setTimeout(() => {
          if (state.isStealth && !state.stealthHasAnswer) {
            triggerShutterCapture();
          }
        }, 280);
      } else {
        // Single-photo mode: instant capture on tap with zero delay
        triggerShutterCapture();
      }
    }

    dom.stealthOverlay.addEventListener('pointerdown', (e) => {
      if (e.target === dom.stealthExitZone) return;
      downX = e.clientX;
      downY = e.clientY;
    });

    dom.stealthOverlay.addEventListener('pointerup', (e) => {
      if (e.target === dom.stealthExitZone) return;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 16) return; // Ignore scroll gestures
      handleStealthTap();
    });
  }

  // --- Settings Modal ---

  function openSettings() {
    dom.geminiKeyInput.value = state.settings.geminiKey;
    dom.geminiModelInput.value = state.settings.geminiModel;
    dom.customProxyInput.value = state.settings.customProxy;
    dom.openrouterKeyInput.value = state.settings.openrouterKey;
    dom.openrouterModelInput.value = state.settings.openrouterModel;
    dom.groqKeyInput.value = state.settings.groqKey;
    dom.groqModelInput.value = state.settings.groqModel;

    dom.fontSizeSlider.value = String(state.settings.fontSize);
    dom.fontSizeValue.textContent = `${state.settings.fontSize}px`;

    dom.stealthBrightnessSlider.value = String(state.settings.stealthBrightness);
    const hex = brightnessToHex(state.settings.stealthBrightness);
    dom.stealthBrightnessValue.textContent = hex;
    dom.stealthPreview.style.color = hex;
    dom.stealthPreview.style.fontSize = `${state.settings.fontSize}px`;

    dom.testProxyResult.classList.add('hidden');
    dom.settingsDialog.showModal();
  }

  function saveSettingsFromForm() {
    state.settings.geminiKey = dom.geminiKeyInput.value.trim();
    state.settings.geminiModel = dom.geminiModelInput.value.trim() || 'gemini-3.8-flash';
    state.settings.customProxy = dom.customProxyInput.value.trim();
    state.settings.openrouterKey = dom.openrouterKeyInput.value.trim();
    state.settings.openrouterModel = dom.openrouterModelInput.value.trim() || 'openrouter/free';
    state.settings.groqKey = dom.groqKeyInput.value.trim();
    state.settings.groqModel = dom.groqModelInput.value.trim() || 'qwen/qwen3.8-27b';
    state.settings.fontSize = Number(dom.fontSizeSlider.value) || 22;
    state.settings.stealthBrightness = Number(dom.stealthBrightnessSlider.value) || 85;

    saveSettings();
    applyVisualSettings();
    dom.settingsDialog.close();
    showToast('Настройки сохранены');
  }

  async function testGeminiProxyAndKey() {
    const key = dom.geminiKeyInput.value.trim();
    const model = (dom.geminiModelInput.value.trim() || 'gemini-3.8-flash');
    const customProxy = dom.customProxyInput.value.trim();

    dom.testProxyResult.classList.remove('hidden', 'ok', 'err');
    if (!key) {
      dom.testProxyResult.classList.add('err');
      dom.testProxyResult.textContent = 'Сначала введите Gemini API Key.';
      return;
    }

    dom.testProxyBtn.disabled = true;
    dom.testProxyBtn.textContent = 'Проверка...';
    dom.testProxyResult.textContent = 'Тест GET + POST через прокси...';

    const baseUrl = getGeminiBaseUrl(customProxy);
    const pathAndQuery = `/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const t0 = performance.now();

    try {
      const generationConfig = { temperature: 0 };
      if (/^gemini-(3|4)/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingLevel: 'low' };
      }

      const { ok, status, data } = await postToGeminiEndpoint(
        baseUrl,
        pathAndQuery,
        {
          contents: [{ role: 'user', parts: [{ text: 'Ответь одним словом: OK' }] }],
          generationConfig
        },
        null,
        25000
      );
      const sec = ((performance.now() - t0) / 1000).toFixed(1);

      if (ok && data?.candidates?.[0]) {
        dom.testProxyResult.classList.add('ok');
        dom.testProxyResult.textContent = `✅ Прокси и POST (${model}) работают без VPN! Ответ за ${sec}с`;
      } else {
        const msg = data?.error?.message || `HTTP ${status}`;
        dom.testProxyResult.classList.add('err');
        dom.testProxyResult.textContent = `❌ Ошибка (${status}): ${msg}`;
      }
    } catch (err) {
      dom.testProxyResult.classList.add('err');
      dom.testProxyResult.textContent = `❌ Ошибка POST через прокси: ${err?.message || 'таймаут / сеть'}`;
    } finally {
      dom.testProxyBtn.disabled = false;
      dom.testProxyBtn.textContent = 'Проверить прокси и ключ';
    }
  }

  // --- Mode Toggles ---

  function syncModeButtons() {
    dom.captureModeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.captureMode === state.settings.captureMode);
    });
    dom.answerModeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.answerMode === state.settings.answerMode);
    });
    renderBatchTray();
  }

  // --- Event Bindings ---

  function bindEvents() {
    dom.captureModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.captureMode = btn.dataset.captureMode;
        saveSettings();
        syncModeButtons();
        vibrate(15);
      });
    });

    dom.answerModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.answerMode = btn.dataset.answerMode;
        saveSettings();
        syncModeButtons();
        vibrate(15);
      });
    });

    dom.shutterBtn.addEventListener('click', triggerShutterCapture);
    dom.switchLensBtn.addEventListener('click', switchRearCamera);
    dom.zoomToggleBtn.addEventListener('click', toggleHardwareZoom);
    dom.retryCameraBtn.addEventListener('click', () => startCamera(state.settings.selectedDeviceId));

    const openNativeCamera = () => {
      dom.nativeCameraInput.value = '';
      dom.nativeCameraInput.click();
    };
    dom.nativeCameraBtn.addEventListener('click', openNativeCamera);
    dom.fallbackNativeCamBtn.addEventListener('click', openNativeCamera);

    dom.nativeCameraInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const photo = await compressFile(file);
        vibrate(40);
        await handleCapturedImage(photo);
      } catch (err) {
        showToast(err?.message || 'Ошибка обработки фото');
      }
    });

    dom.clearBatchBtn.addEventListener('click', () => {
      state.batchQueue = [];
      renderBatchTray();
    });

    dom.solveBatchBtn.addEventListener('click', () => {
      if (state.batchQueue.length > 0) {
        solveImages([...state.batchQueue]);
      }
    });

    dom.cancelRequestBtn.addEventListener('click', () => {
      if (state.activeAbortController) {
        state.activeAbortController.abort();
      }
    });

    dom.newPhotoBtn.addEventListener('click', () => {
      hideNormalResult();
      state.stealthHasAnswer = false;
    });

    dom.copyResultBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(dom.resultText.textContent || '');
        showToast('Скопировано');
      } catch {
        showToast('Не удалось скопировать');
      }
    });

    dom.stealthBtn.addEventListener('click', enterStealthMode);
    dom.resultStealthBtn.addEventListener('click', enterStealthMode);

    dom.settingsBtn.addEventListener('click', openSettings);
    dom.closeSettingsBtn.addEventListener('click', () => dom.settingsDialog.close());
    dom.settingsDialog.addEventListener('click', (e) => {
      if (e.target === dom.settingsDialog) dom.settingsDialog.close();
    });

    dom.settingsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      saveSettingsFromForm();
    });

    dom.testProxyBtn.addEventListener('click', testGeminiProxyAndKey);

    dom.presetChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        dom.geminiModelInput.value = chip.dataset.modelPreset;
      });
    });

    dom.toggleEyeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.target);
        if (!input) return;
        input.type = input.type === 'password' ? 'text' : 'password';
      });
    });

    dom.fontSizeSlider.addEventListener('input', () => {
      const size = `${dom.fontSizeSlider.value}px`;
      dom.fontSizeValue.textContent = size;
      dom.stealthPreview.style.fontSize = size;
    });

    dom.stealthBrightnessSlider.addEventListener('input', () => {
      const hex = brightnessToHex(dom.stealthBrightnessSlider.value);
      dom.stealthBrightnessValue.textContent = hex;
      dom.stealthPreview.style.color = hex;
    });

    // Re-acquire camera & wake lock if returning from background
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (state.isStealth) requestWakeLock();
        if (!state.videoTrack || state.videoTrack.readyState === 'ended') {
          startCamera(state.settings.selectedDeviceId);
        }
      }
    });

    setupStealthGestures();
  }

  // --- Service Worker Registration ---

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore SW registration failure
      });
    }
  }

  // --- Bootstrap ---

  function init() {
    applyVisualSettings();
    syncModeButtons();
    bindEvents();
    registerServiceWorker();
    startCamera(state.settings.selectedDeviceId);
  }

  init();
})();
