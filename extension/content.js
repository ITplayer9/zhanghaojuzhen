(function () {
  if (window.RunwayBatchQueueExtension) {
    return;
  }

  const PANEL_ROOT_ID = "rcq-root";
  const PANEL_POSITION_STORAGE_KEY = "rcq:panel-position:v3";
  const PANEL_BUTTON_KEYWORDS = ["generate", "run", "生成"];
  const VIEWPORT_EDGE_PADDING = 4;
  const PANEL_DRAG_EDGE_PADDING = 12;
  const MAX_CONCURRENT = 2;
  const HEARTBEAT_IDLE_MS = 850;
  const HEARTBEAT_RUNNING_MS = 1400;
  const STEP_DELAY_MIN_MS = 500;
  const STEP_DELAY_MAX_MS = 1000;
  const UI_ACTION_DELAY_MIN_MS = 1500;
  const UI_ACTION_DELAY_MAX_MS = 3500;
  const GENERATE_HESITATION_MIN_MS = 10000;
  const GENERATE_HESITATION_MAX_MS = 45000;
  const HUMAN_TYPING_DELAY_MIN_MS = 50;
  const HUMAN_TYPING_DELAY_MAX_MS = 200;
  const HUMAN_TYPING_MAX_CHUNK = 3;
  const POMODORO_DISPATCH_THRESHOLD = 20;
  const POMODORO_PAUSE_MS = 15 * 60 * 1000;
  const POMODORO_HEARTBEAT_MS = 3000;
  const BUSY_START_TIMEOUT_MS = 60000;
  const RESULT_SETTLE_TIMEOUT_MS = 480000;
  const GENERATE_READY_TIMEOUT_MS = 180000;
  const GENERATE_WAIT_INTERVAL_MS = 2000;
  const GENERATE_WAIT_INTERVAL_JITTER_MS = 500;
  const GENERATE_MISSING_TIMEOUT_MS = 30000;
  const REFERENCE_CLEAR_STEP_BASE_MS = 800;
  const FIXED_WAIT_JITTER_MS = 500;
  const CLICK_JITTER_X_RANGE = 10;
  const CLICK_JITTER_Y_RANGE = 5;
  const LISTBOX_WAIT_TIMEOUT_MS = 6000;
  const REFERENCE_CHANGE_TIMEOUT_MS = 9000;
  const REFERENCE_READY_TIMEOUT_MS = 600000;
  const REFERENCE_READY_WAIT_INTERVAL_MS = 2000;
  const REFERENCE_READY_WAIT_INTERVAL_JITTER_MS = 500;
  const REFERENCE_READY_LOG_INTERVAL_MS = 2500;
  const REFERENCE_CLEAR_TIMEOUT_MS = 12000;
  const MAX_LOG_ENTRIES = 140;
  const MAX_VISIBLE_CHIPS = 3;
  const CLUSTER_BROKER_URL = "http://127.0.0.1:3000";
  const CLUSTER_EMPTY_WAIT_MS = 4000;
  const GENERATE_WAIT_LOG_MESSAGE = "\u23F3 Generate\u6309\u94AE\u51B7\u5374/\u4E0A\u4F20\u4E2D\uff0c\u7B49\u5F85\u6062\u590D\u53EF\u7528...";
  const GENERATE_WAIT_HUMAN_LOG_MESSAGE = "\u23F3 Generate \u6309\u94AE\u51B7\u5374\u6216\u5E76\u53D1\u69FD\u4F4D\u5DF2\u6EE1\uFF0C\u65E0\u9650\u671F\u6B7B\u7B49...";
  const REFERENCE_WAIT_HUMAN_LOG_MESSAGE = "\u23F3 \u53C2\u8003\u56FE\u4E0A\u4F20/\u4E91\u7AEF\u89E3\u6790\u4E2D\uFF0C\u8010\u5FC3\u6B7B\u7B49\u7A33\u5B9A...";
  const POMODORO_BREAK_LOG_MESSAGE = "\u2615 \u5df2\u6d3e\u53d1 20 \u4e2a\u4efb\u52a1\uff0c\u8fdb\u5165 15 \u5206\u949f\u8d5b\u535a\u8336\u6b47...";
  const GENERATE_MISSING_ERROR_MESSAGE = "Generate \u6309\u94ae\u5f7b\u5e95\u4e22\u5931\u8d85\u65f6";
  const GENERATE_DISABLED_ERROR_MESSAGE = "Generate \u6309\u94ae\u957f\u65f6\u95f4\u51b7\u5374\u6216\u4e0a\u4f20\u672a\u6062\u590d";
  const DRY_RUN_GENERATE_INTERCEPT_MESSAGE = "\uD83D\uDFE2 [Dry-run] \u6210\u529f\u5b9a\u4f4d\u5e76\u51c6\u5907\u70b9\u51fb Generate \u6309\u94ae\uff0c\u6d4b\u8bd5\u4e2d\u65ad\u62e6\u622a\u3002";
  const REPEAT_LABEL_TEXT = "\u8fd0\u884c\u6b21\u6570";
  const REPEAT_PROGRESS_LABEL_TEXT = "\u5f53\u524d\u8fdb\u5ea6";
  const CLONE_TASK_BUTTON_TEXT = "\ud83d\udccb \u514b\u9686";

  const PARAMETER_FIELDS = [
    {
      key: "model",
      label: "Model",
      placeholder: "Seedance 2.0",
      defaultValue: "Seedance 2.0",
      controlType: "overlay",
    },
    {
      key: "aspect",
      label: "Aspect Ratio",
      placeholder: "16:9",
      defaultValue: "16:9",
      controlType: "native-select",
    },
    {
      key: "resolution",
      label: "Resolution",
      placeholder: "720p",
      defaultValue: "720p",
      controlType: "native-select",
    },
    {
      key: "duration",
      label: "Duration",
      placeholder: "5s",
      defaultValue: "5s",
      controlType: "native-select",
    },
  ];

  const KNOWN_MODEL_OPTIONS = [
    "Seedance 2.0",
    "Kling 3.0 Pro",
    "Gen-4.5",
    "Kling O3 4K",
  ];

  const DEFAULT_PARAMETER_OPTIONS = {
    model: KNOWN_MODEL_OPTIONS,
    aspect: ["16:9", "9:16", "1:1"],
    resolution: ["720p", "1080p"],
    duration: ["5s", "10s", "15s"],
  };

  const TaskStatus = Object.freeze({
    PENDING: "PENDING",
    RUNNING: "RUNNING",
    GENERATING: "GENERATING",
    COMPLETED: "COMPLETED",
    ERROR: "ERROR",
  });

  const TEXT = {
    bannerWaiting: "等待开始。",
    bannerRunning: "连续队列已启动，新的 PENDING 任务会自动接续执行。",
    bannerStopped: "连续队列已停止，后续 PENDING 任务不会继续调度。",
    bannerAlreadyRunning: "队列已经在运行中。",
    bannerAllDone: "当前可执行任务已处理完毕。",
    bannerNoTasks: "当前没有任务卡，请先添加任务。",
    bannerTaskFailedPrefix: "任务 #",
    bannerTaskFailedMiddle: " 执行失败：",
    bannerTaskDonePrefix: "任务 #",
    bannerTaskDoneSuffix: " 已完成。",
    bannerStagedFilesPrefix: "已暂存 ",
    bannerStagedFilesSuffix: " 个素材文件。",
    bannerClearedFiles: "素材池已清空。",
    bannerClearedFilesKeepEphemeral: "本地素材池已清空，共享池临时素材已保留。",
    bannerAliasSavedPrefix: "已保存别名：",
    panelTitle: "Runway 连续任务面板",
    panelSubtitle: "素材池 + 可追加任务卡 + 连续调度。只命中真实控件，不依赖动态 class。",
    panelMinimize: "收起",
    panelExpand: "展开",
    panelMinimizeTitle: "收起面板",
    panelExpandTitle: "展开面板",
    collapseOpenLabel: "▼ 收起",
    collapseClosedLabel: "▶ 展开",
    miniIdle: "⚪ 闲置待机",
    miniRunningPrefix: "🟢 运行中",
    miniPausedPrefix: "🟡 已暂停",
    miniCloudLabel: "云端",
    miniSubmittingLabel: "提交中",
    miniPendingLabel: "待办",
    miniErrorLabel: "异常",
    clusterToggleLabel: "📡 开启全局抢单模式",
    clusterModeEnabled: "已切换到全局共享池抢单模式。",
    clusterModeDisabled: "已切换到单机本地队列模式。",
    clusterTaskPulledPrefix: "📡 已从全局共享池领取任务：",
    clusterTaskReportedPrefix: "📡 已向全局共享池回报任务：",
    clusterTaskBrokerEmpty: "📭 全局共享池当前无待领任务，稍后继续轮询。",
    clusterTaskPullFailedPrefix: "📡 抢单失败：",
    clusterTaskReportFailedPrefix: "📡 回单失败：",
    pushToPoolButton: "🚀 批量推送至全局共享池",
    pushToPoolEmpty: "当前没有可推送的本地草稿任务。",
    pushToPoolDonePrefix: "✅ 已成功将 ",
    pushToPoolDoneSuffix: " 个任务推送至全局共享池",
    pushToPoolFailedPrefix: "🚨 推送共享池失败：",
    stagedLabel: "素材池",
    stagedHint: "运行中可继续上传新素材；为防止引用断裂，运行期间现有素材的删除按钮会临时禁用。",
    stagedEmpty: "暂无暂存素材。",
    stagedDropTitle: "拖入或选择素材",
    stagedDropSubtitle: "支持图片 / 视频，多选后缓存在当前页面会话里。",
    stagedPickButton: "上传素材",
    stagedClearButton: "清空素材池",
    aliasLabel: "别名",
    aliasPlaceholder: "可选：给素材起个短别名",
    duplicateBadge: "重名",
    missingBadge: "缺失",
    exportTasksButton: "📤 导出任务",
    importTasksButton: "📥 导入任务",
    clearTasksButton: "🗑️ 清空任务",
    addTaskButton: "➕ 添加新任务",
    taskSectionTitle: "任务队列",
    taskSectionHint: "PENDING / ERROR 任务可继续编辑；RUNNING / COMPLETED 会自动锁定。",
    taskEmpty: "暂无任务，点击“添加新任务”开始。",
    taskLabelPrefix: "任务 #",
    promptLabel: "Prompt",
    promptPlaceholder: "支持文生视频，也支持留空后只靠素材做图生视频。",
    materialLabel: "素材",
    materialTrigger: "选择素材",
    materialNone: "无素材",
    materialMenuEmpty: "素材池为空，可先上传素材。",
    materialSelectedSuffix: " 已选",
    materialMissingPrefix: "缺失素材：",
    paramsLabel: "参数",
    statusLabel: "状态",
    deleteTaskButton: "删除任务",
    startButton: "开始批量处理",
    stopButton: "停止",
    logSectionTitle: "控制与状态日志",
    logEmpty: "日志会在这里滚动显示。",
    queueWaiting: "等待调度",
    queueCompleted: "任务完成",
    queueError: "执行失败",
    taskRevived: "已修改异常任务，恢复为待调度。",
    taskDeleted: "已删除任务。",
    taskAdded: "已添加新任务。",
    tasksCleared: "🧹 已手动清空本地草稿任务。",
    exportTasksEmpty: "当前没有可导出的任务。",
    exportTasksDone: "📤 已导出任务模板。",
    importTasksDonePrefix: "📥 成功导入 ",
    importTasksDoneSuffix: " 个任务，已加入队列末尾。",
    importTasksInvalid: "导入失败：JSON 文件内容不是合法的任务数组。",
    importTasksReadFailed: "导入失败：无法读取所选 JSON 文件。",
    importTasksParseFailed: "导入失败：JSON 解析失败。",
    preparingTask: "准备执行任务",
    applyingModel: "设置 Model",
    clearingReferences: "清空旧参考图",
    uploadingReferences: "上传新素材",
    waitingReferenceReady: "等待参考图缩略图加载完成",
    waitingReferenceClear: "等待参考图区完全清空",
    applyingParams: "设置 Aspect / Resolution / Duration",
    writingPrompt: "写入 Prompt",
    takingBaseline: "记录结果基线",
    findingGenerate: "定位 Generate",
    triggeringGenerate: "触发 Generate",
    waitingBusy: "已提交，等待页面进入生成状态",
    waitingBusyStart: "等待 Generate 进入繁忙状态",
    waitingResultIncrease: "等待新结果卡片出现",
    waitingReadyConfirm: "忙状态已结束，正在二次确认结果",
    missingInputNode: "未找到可写入的输入节点。",
    wrongInputNode: "目标节点既不是 input/textarea，也不是 contenteditable。",
    waitElementTimeout: "等待页面元素超时。",
    missingControlPrefix: "未找到控件：",
    missingOptionPrefix: "未找到目标选项：",
    triggerVerifyPrefix: "控件值校验失败：",
    uploadInputMissing: "未找到 Reference 上传 input[type=file]。",
    fileAssignFailed: "无法把 FileList 写入上传 input。",
    noBusyStateSeen: "触发 Generate 后长时间未观察到忙状态。",
    noResultIncreaseSeen: "忙状态结束后，结果卡片数量没有增加。",
    resultCountMissing: "无法建立结果卡片计数信号。",
    referenceStateTimeout: "Reference 区域长时间未观察到预期变化。",
    referenceClearFailed: "无法把旧参考图彻底清理干净。",
    referenceReadyTimeout: "参考图区长时间未进入稳定完成状态。",
    fatalEmptyTask: "既没有 Prompt，也没有素材，已跳过。",
    missingFilesLogPrefix: "素材引用已失效：",
    fallbackParamPrefix: "参数自动回退：",
    paramApplySkippedPrefix: "参数选项不存在，已回退：",
    ready: "待执行",
    panelPromptMeta: "文生 / 图生都支持",
    panelMaterialMeta: "折叠多选",
  };

  const CLEAR_TASKS_RUNNING_ALERT_MESSAGE = "⚠️ 正在执行批量任务，请先点击【停止】后再清空队列！";
  const CLEAR_TASKS_CONFIRM_MESSAGE = "🚨 确定要清空当前列表中的所有任务吗？\n\n此操作不可恢复，所有未保存的提示词都将丢失！";
  const BROKER_UNAVAILABLE_ALERT_MESSAGE = "❌ 推送失败：无法连接到本地调度中心！\n\n请打开电脑命令行终端，进入插件代码目录并运行以下命令开机：\nnode scripts/task-broker.mjs";

  function isBrokerUrl(url) {
    return /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(String(url || ""));
  }

  async function directJsonFetch(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (error) {
        payload = null;
      }
    }

    if (!response.ok) {
      const errorMessage = payload && payload.error
        ? payload.error
        : `${response.status} ${response.statusText}`.trim();
      throw new Error(errorMessage || "Request failed");
    }

    return payload;
  }

  async function backgroundFetch(url, options = {}) {
    if (!(globalThis.chrome && chrome.runtime && typeof chrome.runtime.sendMessage === "function")) {
      return directJsonFetch(url, options);
    }

    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          action: "PROXY_FETCH",
          url,
          options,
        },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!response) {
            reject(new Error("Background proxy failed"));
            return;
          }
          if (!response.ok) {
            const message = response.error
              || (response.data && typeof response.data === "object" && response.data.error)
              || `HTTP Error ${response.status}`;
            reject(new Error(message));
            return;
          }
          resolve(response.data);
        }
      );
    });
  }

  async function fetchJson(url, options = {}) {
    const normalizedOptions = {
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    };

    if (isBrokerUrl(url)) {
      return backgroundFetch(url, normalizedOptions);
    }

    return directJsonFetch(url, normalizedOptions);
  }

  function buildExportTimestamp() {
    return new Date()
      .toISOString()
      .replace(/[:.]/g, "-")
      .replace("T", "-")
      .replace("Z", "");
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      if (!(file instanceof File)) {
        reject(new Error(TEXT.importTasksReadFailed));
        return;
      }

      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(TEXT.importTasksReadFailed));
      reader.readAsText(file, "utf-8");
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!(file instanceof Blob)) {
        reject(new Error("无法读取素材数据"));
        return;
      }

      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("无法读取素材数据"));
      reader.readAsDataURL(file);
    });
  }

  async function dataUrlToFile(dataUrl, name, type = "application/octet-stream") {
    const response = await fetch(String(dataUrl || ""));
    if (!response.ok) {
      throw new Error(`无法还原素材：${name || "unknown"}`);
    }
    const blob = await response.blob();
    return new File([blob], normalizeText(name) || "reference.bin", {
      type: normalizeText(type) || blob.type || "application/octet-stream",
      lastModified: Date.now(),
    });
  }

  function downloadTextFile(filename, content, mimeType = "application/json;charset=utf-8") {
    const blob = new Blob([content], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function isBrokerUnavailableErrorMessage(message) {
    return /failed to fetch|networkerror|load failed/i.test(String(message || ""));
  }

  function isRunwayRequestBlocked() {
    const pageText = normalizeText(document.body && document.body.innerText).toLowerCase();
    return pageText.includes("the request was blocked");
  }

  async function dismissRunwayBlockedDialog() {
    const candidates = Array.from(document.querySelectorAll("button"))
      .filter((button) => button instanceof HTMLButtonElement)
      .filter((button) => !isPanelElement(button) && isElementLayoutVisible(button));

    const dismissButton = candidates.find((button) => {
      const text = normalizeText(button.innerText || button.textContent || "").toLowerCase();
      return text.includes("dismiss") || text.includes("close") || text.includes("okay");
    }) || null;

    if (!dismissButton) {
      return false;
    }

    try {
      await physicalClick(dismissButton);
    } catch (error) {
      dismissButton.click();
    }
    return true;
  }

  async function throwIfRunwayRequestBlocked() {
    if (!isRunwayRequestBlocked()) {
      return;
    }
    await dismissRunwayBlockedDialog();
    throw new Error("Runway 官方风控拦截 (敏感词/NSFW)");
  }

  function normalizeFileName(value) {
    return normalizeText(value).toLowerCase();
  }

  function normalizeKeyword(value) {
    return normalizeText(value).toLowerCase();
  }

  function normalizeControlValue(controlKey, value) {
    const normalized = normalizeText(value).toLowerCase();
    if (controlKey === "duration") {
      if (!normalized) {
        return "";
      }
      return normalized
        .replace(/\bseconds?\b/g, "s")
        .replace(/\s+/g, "")
        .replace(/^(\d+)$/, "$1s");
    }
    return normalized;
  }

  function formatDurationDisplay(value, label = "") {
    const normalizedValue = normalizeText(value);
    const normalizedLabel = normalizeText(label);
    if (/^\d+$/.test(normalizedValue)) {
      return `${normalizedValue}s`;
    }
    if (normalizedLabel) {
      return normalizedLabel.replace(/\bseconds?\b/i, "s").replace(/\s+/g, "");
    }
    return normalizedValue;
  }

  function formatParameterOptionDisplay(controlKey, value, label = "") {
    if (controlKey === "duration") {
      return formatDurationDisplay(value, label);
    }
    return normalizeText(label || value);
  }

  function createParameterOption(display, meta = {}) {
    const normalizedDisplay = normalizeText(display);
    return {
      value: normalizedDisplay,
      label: normalizedDisplay,
      title: normalizeText(meta.title || meta.label || normalizedDisplay),
    };
  }

  function createFallbackParameterOptions() {
    return PARAMETER_FIELDS.reduce((result, field) => {
      const defaults = DEFAULT_PARAMETER_OPTIONS[field.key] || [field.defaultValue];
      result[field.key] = defaults.map((value) => createParameterOption(value));
      return result;
    }, {});
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  const debugRandomState = {
    queue: [],
  };
  const runtimeDelayState = {
    uiActionDelayMinMs: UI_ACTION_DELAY_MIN_MS,
    uiActionDelayMaxMs: UI_ACTION_DELAY_MAX_MS,
    generateHesitationMinMs: GENERATE_HESITATION_MIN_MS,
    generateHesitationMaxMs: GENERATE_HESITATION_MAX_MS,
    typingDelayMinMs: HUMAN_TYPING_DELAY_MIN_MS,
    typingDelayMaxMs: HUMAN_TYPING_DELAY_MAX_MS,
  };

  function nextRandom() {
    if (debugRandomState.queue.length) {
      const next = Number(debugRandomState.queue.shift());
      if (Number.isFinite(next)) {
        return Math.min(1, Math.max(0, next));
      }
    }
    return Math.random();
  }

  function randomBetween(min, max) {
    return Math.floor(nextRandom() * (max - min + 1)) + min;
  }

  function randomFloatBetween(min, max) {
    return nextRandom() * (max - min) + min;
  }

  async function sleepWithJitter(baseMs, extraMs = FIXED_WAIT_JITTER_MS) {
    const safeBaseMs = Math.max(0, Number(baseMs) || 0);
    const safeExtraMs = Math.max(0, Number(extraMs) || 0);
    await sleep(safeBaseMs + (safeExtraMs ? Math.round(nextRandom() * safeExtraMs) : 0));
  }

  async function randomSleep(minMs, maxMs) {
    const safeMin = Math.max(0, Number(minMs) || 0);
    const safeMax = Math.max(safeMin, Number(maxMs) || 0);
    await sleep(randomBetween(safeMin, safeMax));
  }

  async function sleepWithRhythm(min = STEP_DELAY_MIN_MS, max = STEP_DELAY_MAX_MS) {
    await randomSleep(Math.min(min, max), Math.max(min, max));
  }

  async function pauseForUiNoise() {
    await randomSleep(runtimeDelayState.uiActionDelayMinMs, runtimeDelayState.uiActionDelayMaxMs);
  }

  async function pauseBeforeGenerateIntent() {
    await randomSleep(runtimeDelayState.generateHesitationMinMs, runtimeDelayState.generateHesitationMaxMs);
  }

  function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeRepeatCount(value, fallback = 1) {
    const parsed = Number.parseInt(String(value ?? ""), 10);
    if (!Number.isFinite(parsed)) {
      return clampNumber(fallback, 1, 99);
    }
    return clampNumber(parsed, 1, 99);
  }

  function createDefaultTaskMeta() {
    return {
      sawBusyState: false,
      readyStableTicks: 0,
      sawResultIncrease: false,
      generationSequence: 0,
    };
  }

  function createDefaultSmokeState(mode = "real", prompt = "") {
    return {
      mode: mode === "dry-run" ? "dry-run" : "real",
      prompt: String(prompt || ""),
      interceptedBeforeGenerate: false,
      generateClickable: false,
      generateDescriptor: null,
      taskId: null,
      completedAt: 0,
      message: "",
    };
  }

  function createDefaultRuntimeConfig() {
    return {
      busyStartTimeoutMs: BUSY_START_TIMEOUT_MS,
      resultSettleTimeoutMs: RESULT_SETTLE_TIMEOUT_MS,
      generateReadyTimeoutMs: GENERATE_READY_TIMEOUT_MS,
      referenceReadyTimeoutMs: REFERENCE_READY_TIMEOUT_MS,
      uiActionDelayMinMs: UI_ACTION_DELAY_MIN_MS,
      uiActionDelayMaxMs: UI_ACTION_DELAY_MAX_MS,
      generateHesitationMinMs: GENERATE_HESITATION_MIN_MS,
      generateHesitationMaxMs: GENERATE_HESITATION_MAX_MS,
      typingDelayMinMs: HUMAN_TYPING_DELAY_MIN_MS,
      typingDelayMaxMs: HUMAN_TYPING_DELAY_MAX_MS,
    };
  }

  function syncRuntimeDelayState(runtimeConfig = {}) {
    runtimeDelayState.uiActionDelayMinMs = Math.max(0, Number(runtimeConfig.uiActionDelayMinMs) || UI_ACTION_DELAY_MIN_MS);
    runtimeDelayState.uiActionDelayMaxMs = Math.max(runtimeDelayState.uiActionDelayMinMs, Number(runtimeConfig.uiActionDelayMaxMs) || UI_ACTION_DELAY_MAX_MS);
    runtimeDelayState.generateHesitationMinMs = Math.max(0, Number(runtimeConfig.generateHesitationMinMs) || GENERATE_HESITATION_MIN_MS);
    runtimeDelayState.generateHesitationMaxMs = Math.max(runtimeDelayState.generateHesitationMinMs, Number(runtimeConfig.generateHesitationMaxMs) || GENERATE_HESITATION_MAX_MS);
    runtimeDelayState.typingDelayMinMs = Math.max(0, Number(runtimeConfig.typingDelayMinMs) || HUMAN_TYPING_DELAY_MIN_MS);
    runtimeDelayState.typingDelayMaxMs = Math.max(runtimeDelayState.typingDelayMinMs, Number(runtimeConfig.typingDelayMaxMs) || HUMAN_TYPING_DELAY_MAX_MS);
  }

  function buildRepeatProgressLabel(task) {
    return `${Math.max(0, Number(task?.repeatDone) || 0)} / ${Math.max(1, Number(task?.repeatCount) || 1)}`;
  }

  function getTaskAttemptNo(task) {
    return Math.max(1, Number(task?.repeatDone || 0) + 1);
  }

  function getCompletedAttemptNo(task) {
    return Math.max(1, Number(task?.repeatDone || 0));
  }

  function buildRepeatPendingNote(task) {
    return `\u5df2\u5b8c\u6210 ${buildRepeatProgressLabel(task)}\uff0c\u7b49\u5f85\u4e0b\u4e00\u8f6e`;
  }

  function isTaskLockedStatus(status) {
    return status === TaskStatus.RUNNING || status === TaskStatus.GENERATING;
  }

  function isClusterTask(task) {
    return !!normalizeText(task?.brokerTaskId);
  }

  function isLocalDraftTask(task) {
    return !!task && !isClusterTask(task);
  }

  function getTaskStatusDisplay(status) {
    if (status === TaskStatus.GENERATING) {
      return "\u23F3 \u4E91\u7AEF\u751F\u6210\u4E2D...";
    }
    return String(status || TaskStatus.PENDING);
  }

  function uniqueValues(values) {
    return Array.from(new Set((values || []).filter(Boolean)));
  }

  function serializeRect(rect) {
    if (!rect) {
      return null;
    }

    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  }

  function serializeElement(element) {
    if (!(element instanceof Element)) {
      return null;
    }

    return {
      id: element.id || null,
      tag: element.tagName.toLowerCase(),
      role: element.getAttribute("role"),
      ariaLabel: element.getAttribute("aria-label"),
      dataTestId: element.getAttribute("data-testid"),
      text: normalizeText(element.textContent || ""),
      rect: serializeRect(element.getBoundingClientRect()),
    };
  }

  function getPanelRoot() {
    return document.getElementById(PANEL_ROOT_ID);
  }

  function isPanelElement(element) {
    const root = getPanelRoot();
    return !!(root && element instanceof Element && root.contains(element));
  }

  function isElementVisible(element) {
    if (!(element instanceof Element)) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0"
    );
  }

  function isElementLayoutVisible(element) {
    if (!(element instanceof Element)) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  }

  function isRectInsideViewport(rect) {
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > VIEWPORT_EDGE_PADDING &&
      rect.bottom > VIEWPORT_EDGE_PADDING &&
      rect.left < window.innerWidth - VIEWPORT_EDGE_PADDING &&
      rect.top < window.innerHeight - VIEWPORT_EDGE_PADDING
    );
  }

  function getElementRect(element) {
    return element instanceof Element ? element.getBoundingClientRect() : null;
  }

  function getElementCenterPoint(element) {
    const rect = getElementRect(element);
    if (!rect || !isRectInsideViewport(rect)) {
      return null;
    }

    return {
      x: Math.min(window.innerWidth - VIEWPORT_EDGE_PADDING, Math.max(VIEWPORT_EDGE_PADDING, rect.left + rect.width / 2)),
      y: Math.min(window.innerHeight - VIEWPORT_EDGE_PADDING, Math.max(VIEWPORT_EDGE_PADDING, rect.top + rect.height / 2)),
    };
  }

  function isPointOwnedByElement(element, point) {
    if (!(element instanceof Element) || !point) {
      return false;
    }

    const topNode = document.elementFromPoint(point.x, point.y);
    if (!(topNode instanceof Element)) {
      return false;
    }

    return topNode === element || element.contains(topNode) || topNode.contains(element);
  }

  function isElementActionable(element) {
    if (!(element instanceof Element)) {
      return false;
    }

    if (!isElementVisible(element) || isPanelElement(element)) {
      return false;
    }

    const rect = getElementRect(element);
    const style = window.getComputedStyle(element);
    if (!rect || !isRectInsideViewport(rect) || style.pointerEvents === "none") {
      return false;
    }

    return isPointOwnedByElement(element, getElementCenterPoint(element));
  }

  function isElementDisabled(element) {
    if (!(element instanceof Element)) {
      return true;
    }

    return (
      !!element.disabled ||
      element.getAttribute("aria-disabled") === "true" ||
      element.getAttribute("data-soft-disabled") === "true"
    );
  }

  function waitFor(predicate, timeoutMs = 10000, intervalMs = 120) {
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      const tick = () => {
        try {
          const result = predicate();
          if (result) {
            resolve(result);
            return;
          }
        } catch (error) {
          reject(error);
          return;
        }

        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(TEXT.waitElementTimeout));
          return;
        }

        window.setTimeout(tick, intervalMs + Math.round(nextRandom() * Math.min(120, Math.max(0, intervalMs))));
      };

      tick();
    });
  }

  function getPropertyDescriptorDeep(object, propertyName) {
    let current = object;
    while (current) {
      const descriptor = Object.getOwnPropertyDescriptor(current, propertyName);
      if (descriptor) {
        return descriptor;
      }
      current = Object.getPrototypeOf(current);
    }
    return null;
  }

  function setNativeTextValue(element, value) {
    const descriptor = getPropertyDescriptorDeep(Object.getPrototypeOf(element), "value");
    if (!descriptor || typeof descriptor.set !== "function") {
      throw new Error(TEXT.wrongInputNode);
    }
    descriptor.set.call(element, value);
  }

  function resolveInteractiveAncestor(element) {
    if (!(element instanceof Element)) {
      return null;
    }

    return element.closest("button, [role='button'], [role='option'], label, input[type='file'], [tabindex]");
  }

  function resolvePhysicalClickTarget(element, point) {
    if (!(element instanceof Element) || !point) {
      return null;
    }

    const topNode = document.elementFromPoint(point.x, point.y);
    if (!(topNode instanceof Element)) {
      return element;
    }

    const topInteractive = resolveInteractiveAncestor(topNode);
    if (topInteractive && (topInteractive === element || element.contains(topInteractive) || topInteractive.contains(element))) {
      return topInteractive;
    }

    if (topNode === element || element.contains(topNode) || topNode.contains(element)) {
      return topNode;
    }

    return element;
  }

  function buildJitteredClickPoint(element) {
    if (!(element instanceof Element)) {
      return null;
    }

    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return null;
    }

    const center = getElementCenterPoint(element);
    if (!center) {
      return null;
    }

    const clampPoint = (point) => ({
      x: clampNumber(point.x, rect.left + 0.5, rect.right - 0.5),
      y: clampNumber(point.y, rect.top + 0.5, rect.bottom - 0.5),
    });

    const isUsablePoint = (point) => {
      const target = resolvePhysicalClickTarget(element, point);
      return !!(target && (target === element || element.contains(target) || target.contains(element)));
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const point = clampPoint({
        x: center.x + randomFloatBetween(-CLICK_JITTER_X_RANGE, CLICK_JITTER_X_RANGE),
        y: center.y + randomFloatBetween(-CLICK_JITTER_Y_RANGE, CLICK_JITTER_Y_RANGE),
      });

      if ((point.x !== center.x || point.y !== center.y) && isUsablePoint(point)) {
        return point;
      }
    }

    const fallbackPoint = clampPoint({
      x: center.x + (rect.width > 1 ? (nextRandom() < 0.5 ? -1 : 1) * Math.max(0.5, Math.min(4, rect.width / 4)) : 0.5),
      y: center.y + (rect.height > 1 ? (nextRandom() < 0.5 ? -1 : 1) * Math.max(0.5, Math.min(3, rect.height / 4)) : 0.5),
    });

    if (fallbackPoint.x === center.x && fallbackPoint.y === center.y) {
      return clampPoint({
        x: center.x + 0.5,
        y: center.y + 0.5,
      });
    }

    return fallbackPoint;
  }

  async function physicalClick(element) {
    if (!(element instanceof Element)) {
      throw new Error(TEXT.waitElementTimeout);
    }

    element.scrollIntoView({ block: "center", inline: "center", behavior: "auto" });
    await sleepWithRhythm(120, 220);

    const point = buildJitteredClickPoint(element);
    if (!point) {
      throw new Error(TEXT.waitElementTimeout);
    }

    const target = resolvePhysicalClickTarget(element, point) || element;
    const events = ["mouseenter", "mouseover", "mousemove", "mousedown", "mouseup", "click"];

    for (const type of events) {
      target.dispatchEvent(new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: point.x,
        clientY: point.y,
        screenX: point.x,
        screenY: point.y,
        button: 0,
        buttons: type === "mousedown" ? 1 : 0,
      }));

      if (type === "mousedown") {
        await sleepWithRhythm(45, 90);
      }
    }

    return target;
  }

  function createLexicalParagraphNode(text) {
    const paragraph = {
      children: [],
      direction: null,
      format: "",
      indent: 0,
      type: "paragraph",
      version: 1,
      textFormat: 0,
      textStyle: "",
    };

    if (text) {
      paragraph.children.push({
        detail: 0,
        format: 0,
        mode: "normal",
        style: "",
        text,
        type: "text",
        version: 1,
      });
    }

    return paragraph;
  }

  function buildLexicalEditorState(value) {
    const lines = String(value || "").split(/\r?\n/);
    const paragraphs = (lines.length ? lines : [""]).map((line) => createLexicalParagraphNode(line));
    return {
      root: {
        children: paragraphs,
        direction: null,
        format: "",
        indent: 0,
        type: "root",
        version: 1,
      },
    };
  }

  function trySetLexicalEditorValue(element, value) {
    const editor = element && element.__lexicalEditor;
    if (!editor || typeof editor.parseEditorState !== "function" || typeof editor.setEditorState !== "function") {
      return false;
    }

    const nextState = editor.parseEditorState(buildLexicalEditorState(value));
    editor.setEditorState(nextState);
    return true;
  }

  function dispatchReactTextEvents(element, value, { dispatchChange = true, inputType = "insertText" } = {}) {
    element.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        data: value,
        inputType,
      })
    );
    if (dispatchChange) {
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function readPromptInputRawValue(element) {
    if (!element) {
      return "";
    }

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      return String(element.value || "");
    }

    return String(element.innerText || element.textContent || "");
  }

  function clearPromptInjectionLocks(element) {
    if (!element || !element.dataset) {
      return;
    }
    delete element.dataset.typingTaskId;
    delete element.dataset.injectedTaskId;
  }

  async function writePromptHumanized(element, value, task = null) {
    if (!element) {
      throw new Error(TEXT.missingInputNode);
    }

    const targetValue = String(value || "").trim();
    const currentTaskId = task
      ? String(task.id || task.taskId || targetValue.substring(0, 20) || "prompt-task")
      : (targetValue.substring(0, 20) || "prompt-task");

    if (element.dataset?.injectedTaskId === currentTaskId) {
      return;
    }
    if (element.dataset?.typingTaskId === currentTaskId) {
      return;
    }

    clearPromptInjectionLocks(element);
    element.dataset.typingTaskId = currentTaskId;

    try {
      element.focus();
      
      // 1. 彻底物理清空
      const editor = element.__lexicalEditor;
      if (editor && typeof editor.parseEditorState === "function") {
        editor.setEditorState(editor.parseEditorState(buildLexicalEditorState("")));
      } else if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
        const nativeSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
        if (nativeSetter) {
          nativeSetter.call(element, "");
        } else {
          element.value = "";
        }
      } else {
        element.innerHTML = "";
      }
      element.dispatchEvent(new Event("input", { bubbles: true }));
      
      await randomSleep(200, 400);

      // 2. 瞬间原子全量注入 (绝对安全，免疫撕裂)
      let currentText = "";
      let cursor = 0;
      const isHugeText = targetValue.length > 500;

      while (cursor < targetValue.length) {
        if (!document.body.contains(element)) break;
        if (element.dataset?.typingTaskId !== currentTaskId) break;

        const remaining = targetValue.length - cursor;
        const minChunk = isHugeText ? 15 : 1;
        const maxChunk = isHugeText ? 45 : 3;
        const nextChunkSize = Math.min(remaining, Math.floor(Math.random() * (maxChunk - minChunk + 1)) + minChunk);

        const chunk = targetValue.slice(cursor, cursor + nextChunkSize);
        currentText += chunk;
        cursor += nextChunkSize;

        element.focus();

        if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
          const nativeSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
          if (nativeSetter) {
            nativeSetter.call(element, currentText);
          } else {
            element.value = currentText;
          }
          element.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          const selection = window.getSelection();
          if (selection) {
            selection.selectAllChildren(element);
            selection.collapseToEnd();
          }

          let inserted = false;
          try {
            inserted = document.execCommand("insertText", false, chunk);
          } catch (error) {
            inserted = false;
          }

          if (!inserted) {
            if (editor && typeof editor.parseEditorState === "function") {
              editor.setEditorState(editor.parseEditorState(buildLexicalEditorState(currentText)));
            } else {
              element.textContent = currentText;
            }
            element.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }

        const minDelay = isHugeText ? 10 : runtimeDelayState.typingDelayMinMs;
        const maxDelay = isHugeText ? 30 : runtimeDelayState.typingDelayMaxMs;
        await randomSleep(minDelay, maxDelay);
      }

      // 3. 派发原生的 Paste 剪贴板事件，完美欺骗风控雷达
      element.dispatchEvent(new Event("change", { bubbles: true }));
      
      await randomSleep(300, 500);

      if (document.body.contains(element)) {
        element.dataset.injectedTaskId = currentTaskId;
      }
    } finally {
      if (element.dataset) {
        delete element.dataset.typingTaskId;
      }
    }
  }

  function setReactInputValue(element, value, options = {}) {
    if (!element) {
      throw new Error(TEXT.missingInputNode);
    }

    const { dispatchChange = true } = options;
    element.focus();

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      setNativeTextValue(element, value);
      dispatchReactTextEvents(element, value, { dispatchChange });
      return;
    }

    if (element.isContentEditable || element.getAttribute("contenteditable") === "true") {
      if (trySetLexicalEditorValue(element, value)) {
        dispatchReactTextEvents(element, value, { dispatchChange });
        return;
      }

      const selection = window.getSelection();
      const selectAll = () => {
        const range = document.createRange();
        range.selectNodeContents(element);
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      };
      const placeCaretAtStart = () => {
        const range = document.createRange();
        range.selectNodeContents(element);
        range.collapse(true);
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      };

      selectAll();

      let cleared = false;
      try {
        cleared = document.execCommand("delete", false);
      } catch (error) {
        cleared = false;
      }

      if (!cleared) {
        element.innerHTML = "";
        const blankParagraph = document.createElement("p");
        blankParagraph.setAttribute("dir", "auto");
        blankParagraph.appendChild(document.createElement("br"));
        element.appendChild(blankParagraph);
      }

      let inserted = value === "";
      if (value !== "") {
        placeCaretAtStart();
        try {
          inserted = document.execCommand("insertText", false, value);
        } catch (error) {
          inserted = false;
        }
      }

      if (!inserted) {
        element.innerHTML = "";
        const paragraph = document.createElement("p");
        paragraph.setAttribute("dir", "auto");
        if (value) {
          paragraph.textContent = value;
        } else {
          paragraph.appendChild(document.createElement("br"));
        }
        element.appendChild(paragraph);
        dispatchReactTextEvents(element, value, { dispatchChange });
      } else {
        dispatchReactTextEvents(element, value, { dispatchChange });
      }
      return;
    }

    throw new Error(TEXT.wrongInputNode);
  }

  function readPromptInputValue(element) {
    return normalizeText(readPromptInputRawValue(element));
  }

  function scoreKeywordMatch(candidateText, keyword) {
    if (!candidateText || !keyword) {
      return 0;
    }

    if (candidateText === keyword) {
      return 420;
    }

    const tokens = candidateText.split(/[^a-z0-9\u4e00-\u9fff]+/i).filter(Boolean);
    if (tokens.includes(keyword)) {
      return 260;
    }

    if (candidateText.startsWith(keyword)) {
      return 180;
    }

    if (candidateText.includes(keyword)) {
      return 90;
    }

    return 0;
  }

  function getElementDistance(left, right) {
    const leftPoint = getElementCenterPoint(left);
    const rightPoint = getElementCenterPoint(right);
    if (!leftPoint || !rightPoint) {
      return Number.POSITIVE_INFINITY;
    }

    const dx = leftPoint.x - rightPoint.x;
    const dy = leftPoint.y - rightPoint.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function getButtonTextParts(button) {
    return {
      textContent: normalizeText(button.textContent || "").toLowerCase(),
      ariaLabel: normalizeText(button.getAttribute("aria-label") || "").toLowerCase(),
    };
  }

  function getStablePromptElement() {
    return Array.from(document.querySelectorAll("[role='textbox'][aria-label='Prompt'], textarea"))
      .find((element) => !isPanelElement(element) && isElementActionable(element)) || null;
  }

  function getStableModelTriggerElement() {
    const candidates = Array.from(document.querySelectorAll("button[aria-label='Video models'], [role='button'][aria-label='Video models']"));
    return candidates.find((element) => isElementActionable(element) && element.getAttribute("data-testid") === "select-base-model")
      || candidates.find((element) => isElementActionable(element))
      || null;
  }

  function getStableGenerateButtonElement() {
    const candidates = Array.from(document.querySelectorAll("button, [role='button']"));
    return candidates.find((element) => {
      if (!isElementActionable(element)) {
        return false;
      }

      const parts = getButtonTextParts(element);
      return parts.textContent === "generate" && element.hasAttribute("data-soft-disabled");
    }) || null;
  }

  function getStableReferenceTriggerElement() {
    return Array.from(document.querySelectorAll("button, [role='button']"))
      .find((element) => {
        if (!isElementActionable(element)) {
          return false;
        }

        const parts = getButtonTextParts(element);
        return parts.textContent === "reference";
      }) || null;
  }

  function getControlAnchorElements(controlKey) {
    switch (controlKey) {
      case "reference":
        return [getStablePromptElement()].filter(Boolean);
      case "model":
        return [getStableGenerateButtonElement()].filter(Boolean);
      case "aspect":
      case "resolution":
      case "duration":
        return [getStableModelTriggerElement(), getStableGenerateButtonElement()].filter(Boolean);
      case "generate":
        return [getStableModelTriggerElement()].filter(Boolean);
      default:
        return [];
    }
  }

  function matchesControlCandidate(controlKey, button) {
    const parts = getButtonTextParts(button);
    const fullText = normalizeText(`${parts.textContent} ${parts.ariaLabel}`).toLowerCase();
    const textNoSpace = parts.textContent.replace(/\s+/g, "");

    switch (controlKey) {
      case "reference":
        return parts.textContent === "reference" || parts.ariaLabel.includes("reference") || fullText.includes("image");
      case "model":
        return parts.ariaLabel.includes("video models") || button.getAttribute("data-testid") === "select-base-model" || /seedance|gen-3/i.test(fullText);
      case "aspect":
        return parts.ariaLabel.includes("aspect") || parts.ariaLabel.includes("ratio") || /^(16:9|9:16|1:1|4:3|3:4|21:9|9:21)$/i.test(textNoSpace);
      case "resolution":
        return parts.ariaLabel.includes("resolution") || /^(720p|1080p|4k|2k)$/i.test(textNoSpace);
      case "duration":
        return parts.ariaLabel.includes("duration") || /^(5s|10s|15s)$/i.test(textNoSpace) || /seconds/i.test(textNoSpace);
      case "generate":
        return PANEL_BUTTON_KEYWORDS.some((keyword) => scoreKeywordMatch(fullText, normalizeKeyword(keyword)) > 0);
      default:
        return false;
    }
  }

  function scoreControlCandidate(controlKey, button, anchorElements) {
    const parts = getButtonTextParts(button);
    const fullText = normalizeText(`${parts.textContent} ${parts.ariaLabel}`).toLowerCase();
    const textNoSpace = parts.textContent.replace(/\s+/g, "");
    const rect = getElementRect(button);
    let score = 0;

    if (button.tagName === "BUTTON") {
      score += 20;
    }

    if (button.getAttribute("data-react-aria-pressable") === "true") {
      score += 50;
    }

    if (button.hasAttribute("data-rac")) {
      score += 20;
    }

    if ((button.id || "").startsWith("react-aria")) {
      score += 10;
    }

    switch (controlKey) {
      case "reference":
        score += scoreKeywordMatch(parts.textContent, "reference");
        if (rect && rect.width >= 90) {
          score += 40;
        }
        if (rect && rect.height >= 48) {
          score += 30;
        }
        break;
      case "model":
        if (parts.ariaLabel.includes("models")) {
          score += 320;
        }
        if (button.getAttribute("data-testid") === "select-base-model") {
          score += 220;
        }
        if (KNOWN_MODEL_OPTIONS.some((option) => fullText.includes(option.toLowerCase()))) {
          score += 60;
        }
        break;
      case "aspect":
        if (parts.ariaLabel.includes("aspect")) {
          score += 340;
        }
        if (/^(16:9|9:16|1:1|4:3|3:4|21:9|9:21)$/i.test(textNoSpace)) {
          score += 300;
        }
        break;
      case "resolution":
        if (parts.ariaLabel.includes("resolution")) {
          score += 340;
        }
        if (/^(720p|1080p|4k|2k)$/i.test(textNoSpace)) {
          score += 300;
        }
        break;
      case "duration":
        if (parts.ariaLabel.includes("duration")) {
          score += 340;
        }
        if (/^(5s|10s|15s)$/i.test(textNoSpace) || /seconds/i.test(textNoSpace)) {
          score += 300;
        }
        break;
      case "generate":
        for (const keyword of PANEL_BUTTON_KEYWORDS.map(normalizeKeyword)) {
          score += scoreKeywordMatch(parts.textContent, keyword);
          score += Math.floor(scoreKeywordMatch(parts.ariaLabel, keyword) * 0.7);
          score += Math.floor(scoreKeywordMatch(fullText, keyword) * 0.35);
        }
        if (button.hasAttribute("data-soft-disabled")) {
          score += 160;
        }
        break;
      default:
        break;
    }

    const anchorDistance = anchorElements
      .map((anchor) => getElementDistance(button, anchor))
      .filter((distance) => Number.isFinite(distance))
      .sort((left, right) => left - right)[0];

    if (Number.isFinite(anchorDistance)) {
      score += Math.max(0, 320 - Math.round(anchorDistance));
    }

    return score;
  }

  function collectControlButtonCandidates(controlKey, options = {}) {
    const allowDisabled = !!options.allowDisabled;
    const anchorElements = getControlAnchorElements(controlKey);
    const buttons = Array.from(document.querySelectorAll("button, [role='button']"));
    const candidates = [];

    for (const button of buttons) {
      if (!isElementActionable(button)) {
        continue;
      }

      if (!matchesControlCandidate(controlKey, button)) {
        continue;
      }

      if (!allowDisabled && isElementDisabled(button)) {
        continue;
      }

      candidates.push({
        element: button,
        score: scoreControlCandidate(controlKey, button, anchorElements),
        text: normalizeText(button.textContent || ""),
        ariaLabel: button.getAttribute("aria-label"),
        dataTestId: button.getAttribute("data-testid"),
        softDisabled: button.getAttribute("data-soft-disabled"),
        disabled: isElementDisabled(button),
        rect: serializeRect(button.getBoundingClientRect()),
        center: getElementCenterPoint(button),
        actionable: isElementActionable(button),
      });
    }

    candidates.sort((left, right) => right.score - left.score);
    return candidates;
  }

  function findControlButton(controlKey, options = {}) {
    const candidates = collectControlButtonCandidates(controlKey, options);
    return candidates.length ? candidates[0].element : null;
  }

  function findButtonByText(keywords) {
    const candidates = collectControlButtonCandidates("generate", { allowDisabled: false });
    if (keywords && keywords.length) {
      const normalizedKeywords = keywords.map(normalizeKeyword);
      return candidates
        .find((candidate) => normalizedKeywords.some((keyword) => {
          const fullText = normalizeText(`${candidate.text} ${candidate.ariaLabel || ""}`).toLowerCase();
          return scoreKeywordMatch(fullText, keyword) > 0;
        }))?.element || null;
    }
    return candidates.length ? candidates[0].element : null;
  }

  function findPromptInput() {
    const selectors = [
      "[role='textbox'][aria-label='Prompt'][contenteditable='true']",
      "textarea[placeholder*='prompt' i]",
      "textarea[aria-label*='prompt' i]",
      "textarea",
      "[role='textbox'][contenteditable='true']",
    ];

    for (const selector of selectors) {
      const candidate = Array.from(document.querySelectorAll(selector))
        .find((element) => !isPanelElement(element) && isElementActionable(element));
      if (candidate) {
        return candidate;
      }
    }

    return null;
  }

  function getVisibleOptionContainers(controlKey) {
    const selectors = [
      "[role='listbox']",
      "[role='menu']",
      "[role='dialog']",
      "[data-radix-popper-content-wrapper]"
    ];
    if (controlKey === "model") {
      selectors.push("[role='dialog'][aria-label='Video models']");
    }

    return Array.from(document.querySelectorAll(selectors.join(", ")))
      .filter((element) => !isPanelElement(element) && isElementVisible(element));
  }

  function findVisibleOptionsContainerNearTrigger(controlKey, trigger) {
    const containers = getVisibleOptionContainers(controlKey);
    if (!containers.length) {
      return null;
    }

    if (!(trigger instanceof Element)) {
      return containers[0];
    }

    const controlledId = trigger.getAttribute("aria-controls");
    if (controlledId) {
      const controlled = document.getElementById(controlledId);
      if (controlled && containers.includes(controlled)) {
        return controlled;
      }
    }

    return containers
      .map((element) => ({
        element,
        distance: getElementDistance(trigger, element),
      }))
      .sort((left, right) => left.distance - right.distance)[0]?.element || null;
  }

  function getOptionDisplayTexts(option) {
    if (!(option instanceof Element)) {
      return [];
    }

    const parts = [];
    const slotLabel = option.querySelector("[slot='label']");
    if (slotLabel) {
      parts.push(normalizeText(slotLabel.textContent || ""));
    }

    const ariaLabelledBy = String(option.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean);
    if (ariaLabelledBy.length) {
      parts.push(
        normalizeText(
          ariaLabelledBy
            .map((id) => document.getElementById(id))
            .filter(Boolean)
            .map((element) => element.textContent || "")
            .join(" ")
        )
      );
    }

    const innerText = normalizeText(option.innerText || option.textContent || "");
    if (innerText) {
      parts.push(innerText);
      const firstLine = normalizeText(String(option.innerText || "").split(/\n/)[0]);
      if (firstLine) {
        parts.push(firstLine);
      }
    }

    return uniqueValues(parts);
  }

  function getParameterFieldConfig(controlKey) {
    return PARAMETER_FIELDS.find((field) => field.key === controlKey) || null;
  }

  function getPrimaryOptionText(controlKey, option) {
    const texts = getOptionDisplayTexts(option);
    if (!texts.length) {
      return "";
    }

    if (controlKey === "model") {
      return texts[0];
    }

    if (controlKey === "duration") {
      return formatDurationDisplay(texts[1] || texts[0], texts[0]);
    }

    return texts[1] || texts[0];
  }

  function findOverlayOptionByValue(controlKey, trigger, expectedValue) {
    const normalizedExpected = normalizeControlValue(controlKey, expectedValue);
    const container = findVisibleOptionsContainerNearTrigger(controlKey, trigger);
    if (!container) {
      return null;
    }

    const options = Array.from(container.querySelectorAll("[role='option'], [role='menuitem'], [role='menuitemradio'], button"))
      .filter((option) => isElementVisible(option) && option !== trigger);

    const scored = options.map((option) => {
      const texts = getOptionDisplayTexts(option);
      const exactMatch = texts.some((text) => normalizeControlValue(controlKey, text) === normalizedExpected);

      return {
        element: option,
        score: exactMatch ? 500 : 0,
        texts,
      };
    }).filter((candidate) => candidate.score > 0);

    scored.sort((left, right) => right.score - left.score);
    return scored.length ? scored[0].element : null;
  }

  function findAssociatedNativeSelect(controlKey, trigger = null) {
    const field = getParameterFieldConfig(controlKey);
    if (!field || field.controlType !== "native-select") {
      return null;
    }

    const anchor = trigger instanceof Element
      ? trigger
      : findControlButton(controlKey, { allowDisabled: true });

    if (!(anchor instanceof Element)) {
      return null;
    }

    let scope = anchor.parentElement;
    for (let depth = 0; scope && depth < 5; depth += 1) {
      const selects = Array.from(scope.querySelectorAll("select"))
        .filter((element) => !isPanelElement(element));
      if (selects.length) {
        const scored = selects.map((element) => ({
          element,
          distance: getElementDistance(anchor, element.parentElement || element),
        })).sort((left, right) => left.distance - right.distance);
        return scored[0]?.element || null;
      }
      scope = scope.parentElement;
    }

    return null;
  }

  function readNativeSelectOptions(controlKey, trigger = null) {
    const select = findAssociatedNativeSelect(controlKey, trigger);
    if (!(select instanceof HTMLSelectElement)) {
      return [];
    }

    return Array.from(select.options)
      .map((option) => {
        const display = formatParameterOptionDisplay(controlKey, option.value, option.textContent || "");
        if (!display) {
          return null;
        }
        return {
          value: display,
          label: display,
          title: normalizeText(option.textContent || display),
        };
      })
      .filter(Boolean);
  }

  function getTriggerDisplayText(trigger) {
    return normalizeText(trigger ? trigger.textContent || "" : "");
  }

  function doesTriggerMatchValue(controlKey, trigger, value) {
    const triggerText = normalizeControlValue(controlKey, getTriggerDisplayText(trigger));
    const expected = normalizeControlValue(controlKey, value);
    return triggerText === expected || triggerText.includes(expected);
  }

  function readPageParameterValues() {
    const values = {};
    for (const field of PARAMETER_FIELDS) {
      const trigger = findControlButton(field.key, { allowDisabled: true });
      const text = normalizeText(getTriggerDisplayText(trigger));
      if (text) {
        values[field.key] = field.key === "duration"
          ? formatDurationDisplay(text, text)
          : text;
      }
    }
    return values;
  }

  function readPageParameterOptionsSnapshot() {
    return PARAMETER_FIELDS.reduce((result, field) => {
      if (field.controlType === "native-select") {
        const nativeOptions = readNativeSelectOptions(field.key);
        if (nativeOptions.length) {
          result[field.key] = nativeOptions;
        }
      }
      return result;
    }, {});
  }

  function dispatchEscapeKey(target) {
    if (!target || typeof target.dispatchEvent !== "function") {
      return;
    }

    target.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }));
    target.dispatchEvent(new KeyboardEvent("keyup", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }));
  }

  async function closeVisibleOptionsContainer(controlKey, trigger) {
    const hasVisibleContainer = () => !!findVisibleOptionsContainerNearTrigger(controlKey, trigger);
    if (!hasVisibleContainer()) {
      return true;
    }

    if (trigger instanceof Element) {
      await physicalClick(trigger).catch(() => {});
      const closedByToggle = await waitFor(() => !hasVisibleContainer(), 1200, 80)
        .then(() => true)
        .catch(() => false);
      if (closedByToggle) {
        return true;
      }
    }

    const escapeTargets = uniqueValues([
      document.activeElement,
      trigger,
      document,
      window,
    ].filter(Boolean));

    escapeTargets.forEach((target) => dispatchEscapeKey(target));

    return waitFor(() => !hasVisibleContainer(), 1200, 80)
      .then(() => true)
      .catch(() => false);
  }

  async function collectModelOptionsFromPage() {
    const modelTrigger = findControlButton("model", { allowDisabled: true }) || getStableModelTriggerElement();
    if (!(modelTrigger instanceof Element)) {
      return [];
    }

    const wasExpanded = modelTrigger.getAttribute("aria-expanded") === "true";
    if (!wasExpanded) {
      await physicalClick(modelTrigger);
      await sleepWithRhythm(180, 320);
    }

    const options = await waitFor(() => {
      const container = findVisibleOptionsContainerNearTrigger("model", modelTrigger);
      if (!container) {
        return null;
      }

      const values = Array.from(container.querySelectorAll("[role='option']"))
        .filter((option) => isElementVisible(option))
        .map((option) => {
          const display = getPrimaryOptionText("model", option);
          if (!display) {
            return null;
          }
          return createParameterOption(display, {
            title: normalizeText(option.innerText || option.textContent || display),
          });
        })
        .filter(Boolean);

      const deduped = uniqueValues(values.map((item) => `${item.value}::${item.title || ""}`))
        .map((entry) => {
          const [value, title] = entry.split("::");
          return {
            value,
            label: value,
            title,
          };
        })
        .filter(Boolean);

      return deduped.length ? deduped : null;
    }, LISTBOX_WAIT_TIMEOUT_MS, 120).catch(() => []);

    if (!wasExpanded) {
      await closeVisibleOptionsContainer("model", modelTrigger);
      await sleepWithRhythm(120, 240);
    }

    return options;
  }

  function assignFileList(input, files) {
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));

    try {
      input.files = transfer.files;
      return transfer.files;
    } catch (error) {
      try {
        Object.defineProperty(input, "files", {
          configurable: true,
          value: transfer.files,
        });
        return transfer.files;
      } catch (defineError) {
        throw new Error(TEXT.fileAssignFailed);
      }
    }
  }

  function findUploadInput() {
    const referenceTrigger = findControlButton("reference", { allowDisabled: true }) || getStableReferenceTriggerElement();
    const candidates = Array.from(document.querySelectorAll("input[type='file']"))
      .filter((element) => !isPanelElement(element));

    const scored = candidates.map((element) => {
      const accept = normalizeText(element.getAttribute("accept") || "").toLowerCase();
      let score = 0;
      if (accept.includes("image")) {
        score += 100;
      }
      if (accept.includes("video")) {
        score += 100;
      }
      if (element.hasAttribute("multiple")) {
        score += 40;
      }
      if (element.tabIndex === -1) {
        score += 20;
      }
      if (referenceTrigger) {
        const distance = getElementDistance(referenceTrigger, element.parentElement || element);
        if (Number.isFinite(distance)) {
          score += Math.max(0, 280 - Math.round(distance));
        }
      }
      return { element, score };
    }).sort((left, right) => right.score - left.score);

    return scored.length ? scored[0].element : null;
  }

  function countReferenceScopeSignals(element) {
    if (!(element instanceof Element) || isPanelElement(element)) {
      return 0;
    }

    let count = 0;
    count += element.querySelectorAll("button[aria-label^='View IMG_'], button[aria-label^='Remove IMG_'], button[aria-label^='Annotate IMG_'], img[alt^='Reference ']").length;
    count += element.querySelectorAll("button[aria-label*='Add an image reference' i], button[aria-label*='Add a video reference' i]").length;
    count += Array.from(element.querySelectorAll("button, [role='button']"))
      .filter((candidate) => {
        if (!isElementLayoutVisible(candidate)) {
          return false;
        }

        const parts = getButtonTextParts(candidate);
        return (
          parts.textContent === "reference" ||
          parts.ariaLabel === "reference" ||
          parts.ariaLabel === "references"
        );
      }).length;
    return count;
  }

  function findReferenceScopeFromPrompt() {
    const prompt = getStablePromptElement() || findPromptInput();
    if (!(prompt instanceof Element)) {
      return null;
    }

    let current = prompt.parentElement;
    for (let depth = 0; current && current !== document.body && depth < 8; depth += 1) {
      if (countReferenceScopeSignals(current) > 0) {
        return current;
      }
      current = current.parentElement;
    }

    return null;
  }

  function findReferenceScopeFromTrigger() {
    const trigger = findControlButton("reference", { allowDisabled: true }) || getStableReferenceTriggerElement();
    const input = findUploadInput();
    let scope = trigger || input || null;

    if (!(scope instanceof Element)) {
      return null;
    }

    for (let index = 0; index < 6; index += 1) {
      const parent = scope.parentElement;
      if (!parent || parent === document.body || isPanelElement(parent)) {
        break;
      }

      if (parent.querySelector("[role='textbox'][aria-label='Prompt'], textarea[placeholder*='prompt' i], textarea[aria-label*='prompt' i]")) {
        break;
      }

      if (parent.querySelector("button[aria-label='Video models'], [role='button'][aria-label='Video models'], button[aria-label='Aspect ratio'], button[aria-label='Resolution'], button[aria-label='Duration']")) {
        break;
      }

      const rect = parent.getBoundingClientRect();
      if (rect.width > 960 || rect.height > 520) {
        break;
      }

      scope = parent;
      if (parent.querySelector("input[type='file']")) {
        break;
      }
    }

    return scope instanceof Element ? scope : null;
  }

  function getReferenceScopeElement() {
    const triggerScope = findReferenceScopeFromTrigger();
    if (triggerScope) {
      return triggerScope;
    }

    const promptScope = findReferenceScopeFromPrompt();
    if (promptScope) {
      return promptScope;
    }

    return findPromptInput();
  }

  function createReferenceStateSnapshot() {
    const trigger = findControlButton("reference", { allowDisabled: true }) || getStableReferenceTriggerElement();
    const input = findUploadInput();
    const scope = getReferenceScopeElement();
    const scopeElement = scope instanceof Element ? scope : null;
    const visibleMedia = scopeElement
      ? Array.from(scopeElement.querySelectorAll("img, video, canvas")).filter((element) => isElementVisible(element))
      : [];

    const loadingNodes = scopeElement
      ? Array.from(scopeElement.querySelectorAll("*")).filter((element) => {
        if (!(element instanceof Element) || !isElementVisible(element) || isPanelElement(element)) {
          return false;
        }

        const role = normalizeText(element.getAttribute("role") || "").toLowerCase();
        const ariaBusy = normalizeText(element.getAttribute("aria-busy") || "").toLowerCase();
        const ariaLabel = normalizeText(element.getAttribute("aria-label") || "").toLowerCase();
        const title = normalizeText(element.getAttribute("title") || "").toLowerCase();
        const text = normalizeText(element.textContent || "").toLowerCase();
        return (
          role === "progressbar" ||
          role === "status" ||
          ariaBusy === "true" ||
          ariaLabel.includes("loading") ||
          ariaLabel.includes("upload") ||
          ariaLabel.includes("processing") ||
          title.includes("loading") ||
          title.includes("upload") ||
          text.includes("loading") ||
          text.includes("uploading") ||
          text.includes("processing") ||
          text.includes("generating") ||
          text.includes("处理中")
        );
      })
      : [];

    const closeCount = scopeElement
      ? collectReferenceClearCandidates(scopeElement).length
      : 0;
    const previewCount = scopeElement
      ? Array.from(scopeElement.querySelectorAll("button[aria-label^='View IMG_'], img[alt^='Reference '], video[title*='Reference' i]"))
        .filter((element) => !isPanelElement(element) && isElementLayoutVisible(element)).length
      : 0;
    const text = normalizeText(scopeElement ? scopeElement.textContent || "" : "");
    const inputCount = input && input.files ? input.files.length : 0;

    return {
      text,
      mediaCount: visibleMedia.length,
      loadingCount: loadingNodes.length,
      closeCount,
      previewCount,
      triggerText: normalizeText(trigger ? trigger.textContent || "" : ""),
      inputCount,
      empty: visibleMedia.length === 0 && closeCount === 0 && previewCount === 0,
    };
  }

  function hasReferenceStateChanged(beforeState, afterState) {
    if (!beforeState || !afterState) {
      return false;
    }

    return (
      beforeState.mediaCount !== afterState.mediaCount ||
      beforeState.loadingCount !== afterState.loadingCount ||
      beforeState.closeCount !== afterState.closeCount ||
      beforeState.previewCount !== afterState.previewCount ||
      beforeState.text !== afterState.text ||
      beforeState.triggerText !== afterState.triggerText ||
      beforeState.inputCount !== afterState.inputCount
    );
  }

  function getReferenceLabelText(element) {
    if (!(element instanceof Element)) {
      return "";
    }

    return normalizeText([
      element.getAttribute("aria-label") || "",
      element.getAttribute("title") || "",
      element.getAttribute("class") || "",
      element.closest("button, [role='button']")?.getAttribute("class") || "",
      element.textContent || "",
    ].join(" ")).toLowerCase();
  }

  function collectReferencePreviewAnchors(scopeElement) {
    if (!(scopeElement instanceof Element)) {
      return [];
    }

    const mediaNodes = Array.from(scopeElement.querySelectorAll("img, video, canvas"))
      .filter((element) => isElementVisible(element));
    if (mediaNodes.length) {
      return mediaNodes;
    }

    const pills = Array.from(scopeElement.querySelectorAll("button, [role='button'], div, span"))
      .filter((element) => !isPanelElement(element) && isElementVisible(element))
      .filter((element) => {
        const text = normalizeText(element.textContent || "");
        return text.length > 0 && text.length < 120;
      });
    return pills.slice(0, 12);
  }

  function scoreReferenceClearCandidate(candidate, anchors) {
    if (!(candidate instanceof Element) || isPanelElement(candidate) || isElementDisabled(candidate)) {
      return Number.NEGATIVE_INFINITY;
    }

    const label = getReferenceLabelText(candidate);
    const rect = candidate.getBoundingClientRect();
    const style = window.getComputedStyle(candidate);
    const ariaLabel = normalizeText(candidate.getAttribute("aria-label") || "").toLowerCase();
    const actionable = isElementActionable(candidate);
    const hasCloseSignal = (
      label.includes("close")
      || label.includes("remove")
      || label.includes("delete")
      || label === "x"
      || label === "×"
    );

    if (!hasCloseSignal || !isElementLayoutVisible(candidate) || !isRectInsideViewport(rect)) {
      return Number.NEGATIVE_INFINITY;
    }

    let score = 0;

    if (candidate.tagName === "BUTTON") {
      score += 60;
    }
    if (actionable) {
      score += 220;
    }
    if (style.pointerEvents === "none") {
      score += 40;
    }
    if (style.opacity === "0") {
      score += 20;
    }

    if (label.includes("close")) {
      score += 520;
    }
    if (label.includes("remove")) {
      score += 500;
    }
    if (label.includes("delete")) {
      score += 460;
    }
    if (label === "x" || label === "×") {
      score += 320;
    }

    if (ariaLabel.startsWith("remove img_")) {
      score += 260;
    }
    if (candidate.closest("[draggable='true']")) {
      score += 80;
    }

    if (rect.width <= 56 && rect.height <= 56) {
      score += 100;
    }

    const nearestDistance = anchors
      .map((anchor) => getElementDistance(candidate, anchor))
      .filter((distance) => Number.isFinite(distance))
      .sort((left, right) => left - right)[0];

    if (Number.isFinite(nearestDistance)) {
      score += Math.max(0, 320 - Math.round(nearestDistance));
    }

    return score;
  }

  function collectReferenceClearCandidates(scopeElement = getReferenceScopeElement()) {
    if (!(scopeElement instanceof Element)) {
      return [];
    }

    const anchors = collectReferencePreviewAnchors(scopeElement);
    const candidates = uniqueValues(
      Array.from(scopeElement.querySelectorAll("button, [role='button'], [aria-label], [title], [class*='close' i], [class*='clear' i], button svg"))
        .map((element) => element instanceof SVGElement
          ? element.closest("button, [role='button']")
          : element.closest("button, [role='button'], [aria-label], [title], [class*='close' i], [class*='clear' i]") || element)
        .filter((element) => element instanceof Element && !isPanelElement(element))
    );

    return candidates
      .map((element) => ({
        element,
        score: scoreReferenceClearCandidate(element, anchors),
      }))
      .filter((candidate) => Number.isFinite(candidate.score) && candidate.score > 0)
      .sort((left, right) => right.score - left.score);
  }

  function collectDirectReferenceRemoveButtons(scopeElement = getReferenceScopeElement()) {
    if (!(scopeElement instanceof Element)) {
      return [];
    }

    return Array.from(scopeElement.querySelectorAll("button[aria-label^='Remove IMG_'], button[aria-label*='Remove IMG_' i], button[aria-label^='Remove reference' i]"))
      .filter((element) => !isPanelElement(element) && !isElementDisabled(element) && isElementLayoutVisible(element));
  }

  function findReferenceClearButton(scopeElement = getReferenceScopeElement()) {
    const directCandidate = collectDirectReferenceRemoveButtons(scopeElement)[0];
    if (directCandidate) {
      return directCandidate;
    }
    return collectReferenceClearCandidates(scopeElement)[0]?.element || null;
  }

  async function waitForReferenceReady({
    expectedCount = 0,
    expectEmpty = false,
    timeoutMs = REFERENCE_READY_TIMEOUT_MS,
    onProgress = null,
  } = {}) {
    const startedAt = Date.now();
    let stableHits = 0;
    let lastProgressLoggedAt = 0;

    while (Date.now() - startedAt < timeoutMs) {
      const snapshot = createReferenceStateSnapshot();
      const elapsedMs = Date.now() - startedAt;
      const ready = expectEmpty
        ? snapshot.mediaCount === 0 && snapshot.loadingCount === 0
        : snapshot.mediaCount >= expectedCount && snapshot.loadingCount === 0;

      stableHits = ready ? stableHits + 1 : 0;
      if (stableHits >= 3) {
        return snapshot;
      }

      if (
        typeof onProgress === "function"
        && elapsedMs - lastProgressLoggedAt >= REFERENCE_READY_LOG_INTERVAL_MS
      ) {
        lastProgressLoggedAt = elapsedMs;
        onProgress({
          snapshot,
          elapsedMs,
          timeoutMs,
          expectedCount,
          expectEmpty,
          ready,
          stableHits,
        });
      }

      await sleepWithJitter(REFERENCE_READY_WAIT_INTERVAL_MS, REFERENCE_READY_WAIT_INTERVAL_JITTER_MS);
    }

    throw new Error(TEXT.referenceReadyTimeout);
  }

  function countVisibleResultCards() {
    const actionNodes = Array.from(document.querySelectorAll("button, a, [role='button']"))
      .filter((element) => !isPanelElement(element) && isElementVisible(element));
    const promptInput = findPromptInput();

    const promptMarkers = actionNodes.filter((element) => {
      const text = normalizeText(`${element.textContent || ""} ${element.getAttribute("aria-label") || ""}`).toLowerCase();
      return text.includes("see full prompt");
    });

    const downloadMarkers = actionNodes.filter((element) => {
      const text = normalizeText(`${element.textContent || ""} ${element.getAttribute("aria-label") || ""}`).toLowerCase();
      return text.includes("download") || text.includes("open in assets") || text.includes("download video");
    });

    const mediaNodes = Array.from(document.querySelectorAll("video, img, canvas"))
      .filter((element) => !isPanelElement(element) && isElementVisible(element))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 90) {
          return false;
        }
        if (promptInput instanceof Element && (promptInput.contains(element) || element.contains(promptInput))) {
          return false;
        }
        return true;
      });

    const cardRoots = new Set();
    const markerNodes = [...promptMarkers, ...downloadMarkers, ...mediaNodes];
    markerNodes.forEach((element) => {
      let current = element instanceof Element ? element : null;
      for (let depth = 0; current && depth < 6; depth += 1) {
        const rect = current.getBoundingClientRect();
        if (
          rect.width >= 220 &&
          rect.height >= 100 &&
          !isPanelElement(current) &&
          (!promptInput || (!current.contains(promptInput) && !promptInput.contains(current)))
        ) {
          cardRoots.add(current);
          break;
        }
        current = current.parentElement;
      }
    });

    return {
      available: !!(promptInput && findControlButton("generate", { allowDisabled: true })),
      primaryCount: promptMarkers.length,
      secondaryCount: downloadMarkers.length,
      mediaCount: mediaNodes.length,
      cardCount: cardRoots.size,
      totalCount: Math.max(promptMarkers.length, downloadMarkers.length, mediaNodes.length, cardRoots.size, 0),
    };
  }

  function findBusyIndicator() {
    const keywords = ["queued", "processing", "generating", "rendering", "in progress", "排队中", "生成中", "处理中"];
    const promptInput = findPromptInput();
    const nodes = Array.from(document.querySelectorAll("div, span, p, strong, button"))
      .filter((element) => !isPanelElement(element) && isElementVisible(element));

    return nodes.find((node) => {
      if (promptInput instanceof Element && (promptInput === node || promptInput.contains(node) || node.contains(promptInput))) {
        return false;
      }
      const text = normalizeText(`${node.textContent || ""} ${node.getAttribute("aria-label") || ""}`).toLowerCase();
      if (!text || text.length > 80) {
        return false;
      }
      return keywords.some((keyword) => text.includes(keyword));
    }) || null;
  }

  function isRunwayGenerating() {
    const generateButton = findControlButton("generate", { allowDisabled: true });
    if (generateButton && isElementDisabled(generateButton)) {
      return true;
    }

    return !!findBusyIndicator();
  }

  function buildParameterDefaults(values = {}, fallbackSources = []) {
    const normalized = {};
    for (const field of PARAMETER_FIELDS) {
      const candidates = [values[field.key]];
      fallbackSources.forEach((source) => {
        if (source && Object.prototype.hasOwnProperty.call(source, field.key)) {
          candidates.push(source[field.key]);
        }
      });
      candidates.push(field.defaultValue);

      normalized[field.key] = candidates
        .map((value) => formatParameterOptionDisplay(field.key, value, value))
        .find(Boolean) || field.defaultValue;
    }
    return normalized;
  }

  function createTask(id, draft = {}, fallbackSources = []) {
    const brokerTaskId = normalizeText(draft.brokerTaskId || draft.taskId || draft.remoteTaskId || "");
    const sourceTaskId = normalizeText(draft.sourceTaskId || draft.localTaskId || draft.originTaskId || "");
    return {
      id,
      sourceTaskId,
      brokerTaskId,
      clusterOwned: !!brokerTaskId,
      clusterAckStatus: "",
      clusterReporting: false,
      prompt: String(draft.prompt || ""),
      selectedEntryIds: Array.from(new Set((draft.selectedEntryIds || []).filter(Boolean))),
      ephemeralEntryIds: Array.from(new Set((draft.ephemeralEntryIds || []).filter(Boolean))),
      selectedParams: buildParameterDefaults(draft.selectedParams, fallbackSources),
      status: draft.status || TaskStatus.PENDING,
      repeatCount: normalizeRepeatCount(draft.repeatCount, 1),
      repeatDone: Math.max(0, Number.parseInt(String(draft.repeatDone ?? 0), 10) || 0),
      note: draft.note || TEXT.queueWaiting,
      error: draft.error || "",
      startedAt: 0,
      finishedAt: 0,
      baselineResultCount: 0,
      targetResultCount: Math.max(0, Number.parseInt(String(draft.targetResultCount ?? 0), 10) || 0),
      meta: createDefaultTaskMeta(),
    };
  }

  function decodeBase64ToUint8Array(base64) {
    const normalized = String(base64 || "").replace(/\s+/g, "");
    if (!normalized) {
      return new Uint8Array(0);
    }

    const decoded = window.atob(normalized);
    const bytes = new Uint8Array(decoded.length);
    for (let index = 0; index < decoded.length; index += 1) {
      bytes[index] = decoded.charCodeAt(index);
    }
    return bytes;
  }

  function getPreviewKind(file) {
    const type = normalizeText(file && file.type).toLowerCase();
    if (type.startsWith("image/")) {
      return "image";
    }
    if (type.startsWith("video/")) {
      return "video";
    }
    return "file";
  }

  class StagedFileStore {
    constructor() {
      this.entries = [];
      this.nextEntryId = 1;
      this.listeners = new Set();
    }

    subscribe(listener) {
      if (typeof listener === "function") {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      }
      return () => {};
    }

    emit() {
      const snapshot = this.getSnapshot();
      this.listeners.forEach((listener) => listener(snapshot));
    }

    stageFiles(fileList, options = {}) {
      const replace = !!options.replace;
      const files = Array.from(fileList || []).filter((file) => file instanceof File);
      const entries = files.map((file) => this.createEntry(file));
      if (replace) {
        this.disposeEntries(this.entries);
      }
      this.entries = replace ? entries : [...this.entries, ...entries];
      this.emit();
      return this.getSnapshot();
    }

    stagePreparedFiles(specs, options = {}) {
      const replace = !!options.replace;
      const ownerTaskId = Number.isFinite(Number(options.ownerTaskId)) ? Number(options.ownerTaskId) : 0;
      const entries = Array.from(specs || [])
        .filter((spec) => spec && spec.file instanceof File)
        .map((spec) => this.createEntry(spec.file, {
          alias: normalizeText(spec.alias),
          ephemeralOwnerTaskId: Number.isFinite(Number(spec.ephemeralOwnerTaskId))
            ? Number(spec.ephemeralOwnerTaskId)
            : ownerTaskId,
        }));
      if (replace) {
        this.disposeEntries(this.entries);
      }
      this.entries = replace ? entries : [...this.entries, ...entries];
      this.emit();
      return {
        entries: entries.map((entry) => this.serializeEntry(entry)),
        snapshot: this.getSnapshot(),
      };
    }

    stageSyntheticFiles(specs, options = {}) {
      const replace = options.replace !== false;
      const files = Array.from(specs || []).map((spec, index) => {
        const name = normalizeText(spec && spec.name) || `synthetic-${index + 1}.txt`;
        const content = spec && Object.prototype.hasOwnProperty.call(spec, "content") ? spec.content : name;
        const type = normalizeText(spec && spec.type) || "text/plain";
        return new File([content], name, { type });
      });
      return this.stageFiles(files, { replace });
    }

    stageBinaryFiles(specs, options = {}) {
      const replace = options.replace !== false;
      const entries = Array.from(specs || []).map((spec, index) => {
        const name = normalizeText(spec && spec.name) || `binary-${index + 1}.bin`;
        const type = normalizeText(spec && spec.type) || "application/octet-stream";
        const alias = normalizeText(spec && spec.alias);
        const bytes = decodeBase64ToUint8Array(spec && spec.base64);
        const entry = this.createEntry(new File([bytes], name, { type }));
        entry.alias = alias;
        return entry;
      });
      if (replace) {
        this.disposeEntries(this.entries);
      }
      this.entries = replace ? entries : [...this.entries, ...entries];
      this.emit();
      return this.getSnapshot();
    }

    clear() {
      this.disposeEntries(this.entries);
      this.entries = [];
      this.emit();
      return this.getSnapshot();
    }

    clearPersistentEntries() {
      const nextEntries = this.entries.filter((entry) => Number(entry.ephemeralOwnerTaskId || 0) > 0);
      const removedEntries = this.entries.filter((entry) => Number(entry.ephemeralOwnerTaskId || 0) <= 0);
      if (removedEntries.length === 0) {
        return this.getSnapshot();
      }
      this.disposeEntries(removedEntries);
      this.entries = nextEntries;
      this.emit();
      return this.getSnapshot();
    }

    createEntry(file, options = {}) {
      const previewKind = getPreviewKind(file);
      return {
        id: `staged-${this.nextEntryId++}`,
        file,
        alias: normalizeText(options.alias),
        ephemeralOwnerTaskId: Number.isFinite(Number(options.ephemeralOwnerTaskId))
          ? Number(options.ephemeralOwnerTaskId)
          : 0,
        previewKind,
        previewUrl: previewKind === "image" ? URL.createObjectURL(file) : "",
      };
    }

    serializeEntry(entry) {
      return {
        id: entry.id,
        name: entry.file.name,
        alias: entry.alias,
        size: entry.file.size,
        type: entry.file.type,
        lastModified: entry.file.lastModified,
        previewKind: entry.previewKind,
        previewUrl: entry.previewUrl,
        ephemeralOwnerTaskId: Number(entry.ephemeralOwnerTaskId || 0),
      };
    }

    disposeEntries(entries) {
      Array.from(entries || []).forEach((entry) => {
        if (entry && entry.previewUrl) {
          try {
            URL.revokeObjectURL(entry.previewUrl);
          } catch (error) {
            // ignore object URL cleanup failures
          }
        }
      });
    }

    updateAlias(entryId, alias) {
      const nextAlias = normalizeText(alias);
      const entry = this.entries.find((item) => item.id === entryId);
      if (!entry) {
        return this.getSnapshot();
      }

      entry.alias = nextAlias;
      this.emit();
      return this.getSnapshot();
    }

    removeEntry(entryId) {
      return this.removeEntries([entryId]);
    }

    removeEntries(entryIds) {
      const idSet = new Set((entryIds || []).filter(Boolean));
      if (!idSet.size) {
        return this.getSnapshot();
      }
      const removedEntries = this.entries.filter((entry) => idSet.has(entry.id));
      const nextEntries = this.entries.filter((entry) => !idSet.has(entry.id));
      if (nextEntries.length === this.entries.length) {
        return this.getSnapshot();
      }
      this.disposeEntries(removedEntries);
      this.entries = nextEntries;
      this.emit();
      return this.getSnapshot();
    }

    getEntryById(entryId) {
      return this.entries.find((entry) => entry.id === entryId) || null;
    }

    resolveEntryIds(entryIds) {
      const resolvedEntries = [];
      const resolvedFiles = [];
      const missingIds = [];

      Array.from(new Set(entryIds || [])).forEach((entryId) => {
        const entry = this.getEntryById(entryId);
        if (!entry) {
          missingIds.push(entryId);
          return;
        }
        resolvedEntries.push(entry);
        resolvedFiles.push(entry.file);
      });

      return {
        resolvedEntries,
        resolvedFiles,
        missingIds,
      };
    }

    getNameBuckets() {
      const buckets = new Map();
      this.entries.forEach((entry) => {
        const key = normalizeFileName(entry.file.name);
        if (!buckets.has(key)) {
          buckets.set(key, []);
        }
        buckets.get(key).push(entry);
      });
      return buckets;
    }

    getAliasBuckets() {
      const buckets = new Map();
      this.entries.forEach((entry) => {
        const key = normalizeFileName(entry.alias);
        if (!key) {
          return;
        }
        if (!buckets.has(key)) {
          buckets.set(key, []);
        }
        buckets.get(key).push(entry);
      });
      return buckets;
    }

    getSnapshot() {
      const nameBuckets = this.getNameBuckets();
      const aliasBuckets = this.getAliasBuckets();
      const duplicateNames = Array.from(nameBuckets.entries())
        .filter(([, entries]) => entries.length > 1)
        .map(([name, entries]) => ({ name, count: entries.length }));
      const duplicateAliases = Array.from(aliasBuckets.entries())
        .filter(([, entries]) => entries.length > 1)
        .map(([alias, entries]) => ({ alias, count: entries.length }));

      return {
        totalCount: this.entries.length,
        duplicateNames,
        duplicateAliases,
        files: this.entries.map((entry) => this.serializeEntry(entry)),
      };
    }
  }

  class QueueScheduler {
    constructor(panel, fileStore) {
      this.panel = panel;
      this.fileStore = fileStore;
      this.tasks = [];
      this.nextTaskId = 1;
      this.tickTimer = null;
      this.runMode = false;
      this.preparingTaskId = null;
      this.logs = [];
      this.traceLog = [];
      this.runtimeToken = 1;
      this.generationSequence = 0;
      this.expectedGlobalResultCount = -1;
      this.dispatchedCount = 0;
      this.pauseUntil = 0;
      this.smokeConfig = {
        mode: "real",
        prompt: "",
      };
      this.smokeState = createDefaultSmokeState();
      this.runtimeConfig = createDefaultRuntimeConfig();
      this.lastTaskStructureKey = "";
      this.lastFileStructureKey = "";
      this.lastRunModeKey = null;
      this.clusterModeEnabled = false;
    }

    initialize() {
      if (!this.tasks.length) {
        this.addTask();
      } else {
        this.render({ structuralTasks: true, structuralFiles: true });
      }
    }

    get runningTask() {
      return this.tasks.find((task) => task.status === TaskStatus.RUNNING) || null;
    }

    get generatingTasks() {
      return this.tasks.filter((task) => task.status === TaskStatus.GENERATING);
    }

    hasPendingTask() {
      return this.tasks.some((task) => task.status === TaskStatus.PENDING);
    }

    hasPendingLocalDraftTask() {
      return this.tasks.some((task) => task.status === TaskStatus.PENDING && isLocalDraftTask(task));
    }

    hasPendingClusterTask() {
      return this.tasks.some((task) => task.status === TaskStatus.PENDING && isClusterTask(task));
    }

    hasPendingClusterReport() {
      return this.tasks.some((task) => isClusterTask(task) && task.clusterAckStatus && !task.clusterReporting);
    }

    getNextPendingLocalDraftTask() {
      return this.tasks.find((task) => task.status === TaskStatus.PENDING && isLocalDraftTask(task)) || null;
    }

    getNextPendingClusterTask() {
      return this.tasks.find((task) => task.status === TaskStatus.PENDING && isClusterTask(task)) || null;
    }

    getPushableDraftTasks() {
      return this.tasks.filter((task) => (
        isLocalDraftTask(task)
          && task.status !== TaskStatus.RUNNING
          && task.status !== TaskStatus.GENERATING
      ));
    }

    hasActiveUiTask() {
      return !!this.runningTask || !!this.preparingTaskId;
    }

    getTask(taskId) {
      return this.tasks.find((task) => task.id === taskId) || null;
    }

    getTaskIndex(taskId) {
      return this.tasks.findIndex((task) => task.id === taskId);
    }

    getPreviousTask(task) {
      const index = this.getTaskIndex(task.id);
      if (index <= 0) {
        return null;
      }
      return this.tasks[index - 1] || null;
    }

    buildNewTaskFallbackParameters() {
      const lastTask = this.tasks[this.tasks.length - 1] || null;
      if (lastTask) {
        return lastTask.selectedParams;
      }
      return readPageParameterValues();
    }

    addTask(seed = {}) {
      const fallbackSources = [this.buildNewTaskFallbackParameters()];
      const task = createTask(this.nextTaskId++, seed, fallbackSources);
      this.tasks.push(task);
      this.trace("task-added", { taskId: task.id });
      this.log(TEXT.taskAdded, "info");
      this.render({ structuralTasks: true });
      if (this.runMode) {
        this.scheduleNextTick(40);
      }
      return task;
    }

    deleteTask(taskId) {
      const task = this.getTask(taskId);
      if (!task || !this.canDeleteTask(task)) {
        return false;
      }

      this.tasks = this.tasks.filter((item) => item.id !== taskId);
      this.trace("task-deleted", { taskId });
      this.log(`${TEXT.taskDeleted} (#${taskId})`, "warn");
      this.panel.removeTaskCard(taskId);
      this.render({ structuralTasks: true });
      return true;
    }

    clearAllTasks() {
      this.panel.openMaterialPickerTaskId = null;
      this.panel.setOpenParameterMenu(null);
      this.tasks = this.tasks.filter((task) => isClusterTask(task));
      this.trace("tasks-cleared");
      this.log(TEXT.tasksCleared, "warn");
      this.render({ structuralTasks: true });
      return true;
    }

    setClusterMode(enabled) {
      const nextValue = !!enabled;
      if (nextValue === this.clusterModeEnabled) {
        return true;
      }
      this.clusterModeEnabled = nextValue;
      this.trace("cluster-mode-changed", { enabled: nextValue });
      this.log(nextValue ? TEXT.clusterModeEnabled : TEXT.clusterModeDisabled, "info");
      this.render({ structuralTasks: true, structuralFiles: true, refreshTaskCards: true });
      if (this.runMode) {
        this.scheduleNextTick(40);
      }
      return true;
    }

    removeTaskInternal(taskId) {
      if (this.panel.openMaterialPickerTaskId === taskId) {
        this.panel.openMaterialPickerTaskId = null;
      }
      if (this.panel.openParameterMenu && this.panel.openParameterMenu.taskId === taskId) {
        this.panel.setOpenParameterMenu(null);
      }
      this.tasks = this.tasks.filter((task) => task.id !== taskId);
      this.panel.removeTaskCard(taskId);
    }

    buildClusterTaskSeed(remoteTask = {}, stagedEntries = []) {
      const selectedEntryIds = stagedEntries.map((entry) => entry.id);
      return {
        brokerTaskId: remoteTask.taskId || remoteTask.id || "",
        sourceTaskId: remoteTask.sourceTaskId || "",
        prompt: remoteTask.prompt || "",
        selectedEntryIds,
        ephemeralEntryIds: selectedEntryIds,
        selectedParams: remoteTask.selectedParams || {},
        repeatCount: normalizeRepeatCount(remoteTask.repeatCount, 1),
        repeatDone: 0,
        status: TaskStatus.PENDING,
        note: TEXT.queueWaiting,
        error: "",
      };
    }

    async rehydrateClusterReferences(referenceSpecs = [], ownerTaskId) {
      if (!Array.isArray(referenceSpecs) || !referenceSpecs.length) {
        return [];
      }

      const preparedFiles = await Promise.all(referenceSpecs.map(async (reference, index) => ({
        file: await dataUrlToFile(reference?.base64, reference?.name || `reference-${index + 1}.bin`, reference?.type),
        alias: normalizeText(reference?.alias),
        ephemeralOwnerTaskId: ownerTaskId,
      })));

      const staged = this.fileStore.stagePreparedFiles(preparedFiles, {
        replace: false,
        ownerTaskId,
      });
      return Array.isArray(staged?.entries) ? staged.entries : [];
    }

    cleanupEphemeralEntriesForTask(task) {
      const entryIds = Array.from(new Set((task?.ephemeralEntryIds || []).filter(Boolean)));
      if (!entryIds.length) {
        return false;
      }
      this.fileStore.removeEntries(entryIds);
      task.ephemeralEntryIds = [];
      task.selectedEntryIds = (task.selectedEntryIds || []).filter((entryId) => !entryIds.includes(entryId));
      return true;
    }

    async enqueueClusterTask(remoteTask = {}) {
      const brokerTaskId = normalizeText(remoteTask.taskId || remoteTask.id || "");
      if (!brokerTaskId) {
        throw new Error("Cluster task missing taskId");
      }

      const existingTask = this.tasks.find((task) => task.brokerTaskId === brokerTaskId) || null;
      if (existingTask) {
        return existingTask;
      }

      const localTaskId = this.nextTaskId;
      let stagedEntries = [];
      try {
        stagedEntries = await this.rehydrateClusterReferences(remoteTask.references || [], localTaskId);
      } catch (error) {
        if (stagedEntries.length) {
          this.fileStore.removeEntries(stagedEntries.map((entry) => entry.id));
        }
        throw error;
      }

      const fallbackSources = [this.buildNewTaskFallbackParameters()];
      const task = createTask(this.nextTaskId++, this.buildClusterTaskSeed(remoteTask, stagedEntries), fallbackSources);
      this.tasks.push(task);
      this.trace("cluster-task-pulled", {
        taskId: task.id,
        brokerTaskId,
        references: stagedEntries.length,
      });
      this.log(`${TEXT.clusterTaskPulledPrefix}${brokerTaskId}`, "info");
      this.render({ structuralTasks: true, structuralFiles: stagedEntries.length > 0 });
      return task;
    }

    async pullTaskFromBroker() {
      const payload = await fetchJson(`${CLUSTER_BROKER_URL}/pop`, {
        method: "GET",
      });
      if (!payload || payload.status === "empty") {
        return null;
      }
      const remoteTask = payload.task || payload;
      return this.enqueueClusterTask(remoteTask);
    }

    async releaseClusterTaskAfterAck(task) {
      const removedFiles = this.cleanupEphemeralEntriesForTask(task);
      this.removeTaskInternal(task.id);
      this.render({
        structuralTasks: true,
        structuralFiles: removedFiles,
      });
      return true;
    }

    async flushClusterTaskReport(task) {
      if (!task || !task.clusterOwned || !task.brokerTaskId || !task.clusterAckStatus || task.clusterReporting) {
        return false;
      }

      task.clusterReporting = true;
      try {
        await fetchJson(`${CLUSTER_BROKER_URL}/update`, {
          method: "POST",
          body: JSON.stringify({
            taskId: task.brokerTaskId,
            status: task.clusterAckStatus,
          }),
        });
        this.trace("cluster-task-reported", {
          taskId: task.id,
          brokerTaskId: task.brokerTaskId,
          status: task.clusterAckStatus,
        });
        this.log(`${TEXT.clusterTaskReportedPrefix}${task.brokerTaskId} -> ${task.clusterAckStatus}`, "success");
        await this.releaseClusterTaskAfterAck(task);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        task.clusterReporting = false;
        task.note = `${TEXT.clusterTaskReportFailedPrefix}${message}`;
        if (task.status !== TaskStatus.ERROR) {
          task.error = "";
        }
        this.trace("cluster-task-report-failed", {
          taskId: task.id,
          brokerTaskId: task.brokerTaskId,
          status: task.clusterAckStatus,
          error: message,
        });
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        this.log(`${TEXT.clusterTaskReportFailedPrefix}${message}`, "error");
        return false;
      }
    }

    buildTaskExportDraft(task) {
      return {
        sourceTaskId: task?.sourceTaskId || task?.id || "",
        prompt: String(task?.prompt || ""),
        selectedEntryIds: Array.from(new Set((task?.selectedEntryIds || []).filter(Boolean))),
        selectedParams: { ...(task?.selectedParams || {}) },
        repeatCount: normalizeRepeatCount(task?.repeatCount, 1),
        repeatDone: 0,
        progress: 0,
        status: TaskStatus.PENDING,
        note: TEXT.queueWaiting,
        error: "",
      };
    }

    exportTasksAsTemplate() {
      return this.tasks
        .filter((task) => isLocalDraftTask(task))
        .map((task) => this.buildTaskExportDraft(task));
    }

    async serializeTaskReferencesForPool(task) {
      const resolution = this.fileStore.resolveEntryIds(task?.selectedEntryIds || []);
      if (resolution.missingIds.length) {
        this.log(`${TEXT.missingFilesLogPrefix}${resolution.missingIds.join(", ")}`, "warn");
      }
      return Promise.all(resolution.resolvedEntries.map(async (entry) => ({
        name: entry.file.name,
        type: entry.file.type || "application/octet-stream",
        alias: normalizeText(entry.alias),
        base64: await readFileAsDataUrl(entry.file),
      })));
    }

    async buildBrokerPushTaskDraft(task) {
      return {
        sourceTaskId: String(task?.sourceTaskId || task?.id || ""),
        prompt: String(task?.prompt || ""),
        selectedParams: { ...(task?.selectedParams || {}) },
        repeatCount: normalizeRepeatCount(task?.repeatCount, 1),
        references: await this.serializeTaskReferencesForPool(task),
        status: TaskStatus.PENDING,
        repeatDone: 0,
        error: "",
        note: "",
        baselineResultCount: 0,
        targetResultCount: 0,
        meta: null,
        clusterAckStatus: "",
        clusterReporting: false,
      };
    }

    async pushDraftTasksToPool() {
      const draftTasks = this.getPushableDraftTasks();
      if (!draftTasks.length) {
        this.panel.setBanner(TEXT.pushToPoolEmpty, "warn");
        return { count: 0, pushedTaskIds: [] };
      }

      const payload = [];
      for (const task of draftTasks) {
        payload.push(await this.buildBrokerPushTaskDraft(task));
      }

      await fetchJson(`${CLUSTER_BROKER_URL}/push`, {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const pushedTaskIds = new Set(draftTasks.map((task) => task.id));
      this.tasks = this.tasks.filter((task) => !pushedTaskIds.has(task.id));
      this.panel.openMaterialPickerTaskId = null;
      this.panel.setOpenParameterMenu(null);
      this.trace("cluster-tasks-pushed", {
        count: payload.length,
      });
      this.log(`${TEXT.pushToPoolDonePrefix}${payload.length}${TEXT.pushToPoolDoneSuffix}`, "success");
      this.render({ structuralTasks: true });
      if (this.runMode) {
        this.scheduleNextTick(40);
      }
      return {
        count: payload.length,
        pushedTaskIds: Array.from(pushedTaskIds),
      };
    }

    importTaskDrafts(taskDrafts = []) {
      if (!Array.isArray(taskDrafts)) {
        throw new Error(TEXT.importTasksInvalid);
      }

      const importedTasks = [];
      taskDrafts.forEach((draft) => {
        const fallbackSources = [
          importedTasks.length
            ? importedTasks[importedTasks.length - 1].selectedParams
            : this.buildNewTaskFallbackParameters(),
        ];
        const importedTask = createTask(this.nextTaskId++, {
          ...draft,
          brokerTaskId: "",
          status: TaskStatus.PENDING,
          repeatDone: 0,
          ephemeralEntryIds: [],
          note: TEXT.queueWaiting,
          error: "",
        }, fallbackSources);
        importedTasks.push(importedTask);
      });

      if (!importedTasks.length) {
        return [];
      }

      this.tasks.push(...importedTasks);
      this.trace("tasks-imported", { count: importedTasks.length });
      this.log(`${TEXT.importTasksDonePrefix}${importedTasks.length}${TEXT.importTasksDoneSuffix}`, "info");
      this.render({ structuralTasks: true });
      if (this.runMode) {
        this.scheduleNextTick(40);
      }
      return importedTasks;
    }

    canEditTaskCore(task) {
      return !!task && !isClusterTask(task) && !isTaskLockedStatus(task.status) && (task.repeatDone || 0) === 0;
    }

    canEditTaskRepeat(task) {
      return !!task && !isClusterTask(task) && !isTaskLockedStatus(task.status);
    }

    canCloneTask(task) {
      return !!task && !isClusterTask(task);
    }

    canDeleteTask(task) {
      return !!task && !isClusterTask(task) && !isTaskLockedStatus(task.status) && task.status !== TaskStatus.COMPLETED;
    }

    configureSmokeMode({ mode = "real", prompt = "" } = {}) {
      this.smokeConfig = {
        mode: mode === "dry-run" ? "dry-run" : "real",
        prompt: String(prompt || ""),
      };
      this.smokeState = createDefaultSmokeState(this.smokeConfig.mode, this.smokeConfig.prompt);
      return this.getSmokeState();
    }

    configureRuntime(config = {}) {
      const nextRuntime = {
        ...createDefaultRuntimeConfig(),
      };

      [
        "busyStartTimeoutMs",
        "resultSettleTimeoutMs",
        "generateReadyTimeoutMs",
        "referenceReadyTimeoutMs",
        "uiActionDelayMinMs",
        "uiActionDelayMaxMs",
        "generateHesitationMinMs",
        "generateHesitationMaxMs",
        "typingDelayMinMs",
        "typingDelayMaxMs",
      ].forEach((key) => {
        const candidate = Number(config[key]);
        if (Number.isFinite(candidate) && candidate > 0) {
          nextRuntime[key] = candidate;
        }
      });

      this.runtimeConfig = nextRuntime;
      syncRuntimeDelayState(nextRuntime);
      return { ...this.runtimeConfig };
    }

    getRuntimeConfig() {
      return { ...this.runtimeConfig };
    }

    traceTask(event, task, details = {}) {
      if (!task) {
        this.trace(event, details);
        return;
      }
      this.trace(event, {
        taskId: task.id,
        attemptNo: getTaskAttemptNo(task),
        ...details,
      });
    }

    traceCompletedAttempt(event, task, details = {}) {
      if (!task) {
        this.trace(event, details);
        return;
      }
      this.trace(event, {
        taskId: task.id,
        attemptNo: getCompletedAttemptNo(task),
        ...details,
      });
    }

    getSmokeState() {
      return {
        ...this.smokeState,
        generateDescriptor: this.smokeState.generateDescriptor
          ? { ...this.smokeState.generateDescriptor }
          : null,
      };
    }

    isTaskEditable(task) {
      return this.canEditTaskCore(task);
    }

    resetTaskRuntimeMarkers(task) {
      task.startedAt = 0;
      task.finishedAt = 0;
      task.baselineResultCount = 0;
      task.targetResultCount = 0;
      task.clusterAckStatus = "";
      task.clusterReporting = false;
      task.meta = createDefaultTaskMeta();
    }

    healTaskIfNeeded(task) {
      if (!task || task.status !== TaskStatus.ERROR) {
        return false;
      }

      task.status = TaskStatus.PENDING;
      task.note = TEXT.queueWaiting;
      task.error = "";
      this.resetTaskRuntimeMarkers(task);
      this.trace("task-revived", { taskId: task.id });
      this.log(`任务 #${task.id} ${TEXT.taskRevived}`, "info");
      if (this.runMode) {
        this.scheduleNextTick(60);
      }
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      return true;
    }

    updateTaskPrompt(taskId, value) {
      const task = this.getTask(taskId);
      if (!task || !this.canEditTaskCore(task)) {
        return null;
      }
      task.prompt = String(value || "");
      this.healTaskIfNeeded(task);
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      return task;
    }

    updateTaskParam(taskId, key, value) {
      const task = this.getTask(taskId);
      if (!task || !this.canEditTaskCore(task)) {
        return null;
      }
      if (!Object.prototype.hasOwnProperty.call(task.selectedParams, key)) {
        return null;
      }
      task.selectedParams[key] = formatParameterOptionDisplay(key, value, value);
      this.healTaskIfNeeded(task);
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      return task;
    }

    toggleTaskEntry(taskId, entryId, nextChecked) {
      const task = this.getTask(taskId);
      if (!task || !this.canEditTaskCore(task)) {
        return null;
      }

      const nextSet = new Set(task.selectedEntryIds || []);
      if (nextChecked) {
        nextSet.add(entryId);
      } else {
        nextSet.delete(entryId);
      }
      task.selectedEntryIds = Array.from(nextSet);
      this.healTaskIfNeeded(task);
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      return task;
    }

    updateTaskRepeat(taskId, value) {
      const task = this.getTask(taskId);
      if (!task || !this.canEditTaskRepeat(task)) {
        return null;
      }

      task.repeatCount = normalizeRepeatCount(value, task.repeatCount || 1);

      if (task.repeatDone >= task.repeatCount) {
        task.status = TaskStatus.COMPLETED;
        task.note = TEXT.queueCompleted;
        task.error = "";
        if (!task.finishedAt) {
          task.finishedAt = Date.now();
        }
      } else {
        task.status = TaskStatus.PENDING;
        task.note = buildRepeatPendingNote(task);
        task.error = "";
        this.resetTaskRuntimeMarkers(task);
        if (this.runMode) {
          this.scheduleNextTick(40);
        }
      }

      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      return task;
    }

    cloneTask(taskId) {
      const task = this.getTask(taskId);
      if (!task || !this.canCloneTask(task)) {
        return null;
      }

      return this.addTask({
        prompt: task.prompt,
        selectedEntryIds: [...task.selectedEntryIds],
        selectedParams: { ...task.selectedParams },
        repeatCount: 1,
        repeatDone: 0,
      });
    }

    createTaskRenderContext() {
      return {
        fileSnapshot: this.fileStore.getSnapshot(),
        runMode: this.runMode,
        clusterMode: this.clusterModeEnabled,
        openMaterialPickerTaskId: this.panel.openMaterialPickerTaskId,
        parameterOptions: this.panel.parameterOptionState,
      };
    }

    buildTaskStructureKey(tasks = this.tasks) {
      return Array.from(tasks || [])
        .map((task) => `${task.id}`)
        .join("|");
    }

    buildFileStructureKey(snapshot = this.fileStore.getSnapshot()) {
      const files = Array.isArray(snapshot?.files) ? snapshot.files : [];
      const duplicateNames = Array.isArray(snapshot?.duplicateNames) ? snapshot.duplicateNames : [];
      const fileKey = files
        .map((file) => [
          file.id,
          file.name,
          file.alias || "",
          file.size,
          file.previewKind || "",
          file.previewUrl || "",
        ].join("::"))
        .join("|");
      const duplicateKey = duplicateNames
        .map((item) => `${item.name}:${item.count}`)
        .join("|");
      return `${snapshot?.totalCount || 0}__${fileKey}__${duplicateKey}`;
    }

    createSnapshot() {
      return {
        runMode: this.runMode,
        clusterMode: this.clusterModeEnabled,
        preparingTaskId: this.preparingTaskId,
        dispatchedCount: this.dispatchedCount,
        pauseUntil: this.pauseUntil,
        tasks: this.tasks.map((task) => ({
          id: task.id,
          sourceTaskId: task.sourceTaskId,
          brokerTaskId: task.brokerTaskId,
          clusterOwned: task.clusterOwned,
          clusterAckStatus: task.clusterAckStatus,
          clusterReporting: task.clusterReporting,
          prompt: task.prompt,
          selectedEntryIds: [...task.selectedEntryIds],
          ephemeralEntryIds: [...task.ephemeralEntryIds],
          selectedParams: { ...task.selectedParams },
          status: task.status,
          repeatCount: task.repeatCount,
          repeatDone: task.repeatDone,
          note: task.note,
          error: task.error,
          startedAt: task.startedAt,
          finishedAt: task.finishedAt,
          baselineResultCount: task.baselineResultCount,
          targetResultCount: task.targetResultCount,
          meta: { ...task.meta },
        })),
        logs: [...this.logs],
        trace: [...this.traceLog],
      };
    }

    render({ structuralTasks = false, structuralFiles = false, refreshTaskCards = false } = {}) {
      const fileSnapshot = this.fileStore.getSnapshot();
      const context = {
        fileSnapshot,
        runMode: this.runMode,
        clusterMode: this.clusterModeEnabled,
        openMaterialPickerTaskId: this.panel.openMaterialPickerTaskId,
      };
      const nextTaskStructureKey = this.buildTaskStructureKey(this.tasks);
      const nextFileStructureKey = this.buildFileStructureKey(fileSnapshot);
      const shouldRenderFiles = structuralFiles
        || this.lastFileStructureKey !== nextFileStructureKey;
      const shouldSyncTaskStructure = structuralTasks
        || this.lastTaskStructureKey !== nextTaskStructureKey;
      const shouldRefreshTaskCards = refreshTaskCards || shouldRenderFiles;

      if (shouldRenderFiles) {
        this.panel.renderStagedFiles(fileSnapshot, { allowRemoval: !this.runMode });
      }

      if (shouldSyncTaskStructure) {
        this.panel.syncTaskList(this.tasks, context);
      } else if (shouldRefreshTaskCards) {
        this.panel.refreshTaskCards(this.tasks, context);
      } else {
        this.panel.updateTaskStatuses(this.tasks, context);
      }

      this.panel.renderLogs(this.logs);
      this.panel.syncButtons({
        canStart: !this.runMode,
        canStop: this.runMode || !!this.runningTask || !!this.preparingTaskId || this.generatingTasks.length > 0,
        allowFileRemoval: !this.runMode,
      });
      this.lastTaskStructureKey = nextTaskStructureKey;
      this.lastFileStructureKey = nextFileStructureKey;
      this.lastRunModeKey = this.runMode;
    }

    log(message, tone = "info") {
      const entry = {
        id: `log-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        tone,
        time: new Date().toLocaleTimeString(),
        message,
      };
      this.logs.push(entry);
      if (this.logs.length > MAX_LOG_ENTRIES) {
        this.logs.splice(0, this.logs.length - MAX_LOG_ENTRIES);
      }
      this.panel.setBanner(message, tone);
      this.panel.renderLogs(this.logs);
    }

    trace(event, details = {}) {
      this.traceLog.push({
        time: Date.now(),
        event,
        ...details,
      });
      if (this.traceLog.length > 400) {
        this.traceLog.splice(0, this.traceLog.length - 400);
      }
    }

    clearTrace() {
      this.traceLog = [];
    }

    clearScheduledTick() {
      if (this.tickTimer !== null) {
        window.clearTimeout(this.tickTimer);
        this.tickTimer = null;
      }
    }

    createAbortError() {
      const error = new Error("__RCQ_ABORTED__");
      error.code = "RCQ_ABORTED";
      return error;
    }

    resetRuntimeState({ abortActive = false, clearLogs = false, clearTrace = false } = {}) {
      this.runMode = false;
      this.preparingTaskId = null;
      this.clearScheduledTick();
      this.expectedGlobalResultCount = -1;
      this.dispatchedCount = 0;
      this.pauseUntil = 0;
      if (abortActive) {
        this.runtimeToken += 1;
      }
      if (clearLogs) {
        this.logs = [];
      }
      if (clearTrace) {
        this.traceLog = [];
      }
    }

    assertRuntimeToken(token) {
      if (token !== this.runtimeToken) {
        throw this.createAbortError();
      }
    }

    assertActiveRun(runtimeToken) {
      this.assertRuntimeToken(runtimeToken);
      if (!this.runMode) {
        throw this.createAbortError();
      }
    }

    start() {
      if (this.runMode) {
        this.panel.setBanner(TEXT.bannerAlreadyRunning, "warn");
        return;
      }
      const allowEmptyClusterStart = !!this.clusterModeEnabled;
      if (!allowEmptyClusterStart && !this.hasPendingLocalDraftTask()) {
        this.panel.setBanner(TEXT.bannerNoTasks, "warn");
        return;
      }

      this.runMode = true;
      this.expectedGlobalResultCount = -1;
      this.smokeState = createDefaultSmokeState(this.smokeConfig.mode, this.smokeConfig.prompt);
      this.trace("queue-start");
      this.log(TEXT.bannerRunning, "info");
      this.render();
      this.scheduleNextTick(30);
    }

    stop() {
      this.runMode = false;
      this.trace("queue-stop");
      this.log(TEXT.bannerStopped, "warn");
      this.render();
      if (!this.runningTask && !this.preparingTaskId) {
        this.panel.setBanner(TEXT.bannerStopped, "warn");
      }
    }

    scheduleNextTick(delayMs) {
      if (this.tickTimer !== null) {
        return;
      }

      this.tickTimer = window.setTimeout(async () => {
        this.tickTimer = null;
        await this.tick();
      }, delayMs);
    }

    shouldKeepTicking() {
      return this.runMode
        && (
          this.clusterModeEnabled
          || this.hasPendingLocalDraftTask()
          || this.hasActiveUiTask()
          || this.generatingTasks.length > 0
          || this.hasPendingClusterReport()
        );
    }

    async tick() {
      let clusterBackoffDelay = 0;
      if (this.runMode) {
        const pendingClusterReportTask = this.tasks.find((task) => isClusterTask(task) && task.clusterAckStatus && !task.clusterReporting) || null;
        if (pendingClusterReportTask) {
          await this.flushClusterTaskReport(pendingClusterReportTask);
        }

        const generatingCount = this.generatingTasks.length;
        const isUIBusy = this.hasActiveUiTask();

        if (this.dispatchedCount >= POMODORO_DISPATCH_THRESHOLD) {
          this.pauseUntil = Date.now() + POMODORO_PAUSE_MS;
          this.dispatchedCount = 0;
          this.trace("pomodoro-break-start", { pauseUntil: this.pauseUntil });
          this.log(POMODORO_BREAK_LOG_MESSAGE, "warn");
        }

        const isPomodoroPaused = this.pauseUntil > Date.now();
        if (!isPomodoroPaused && this.pauseUntil) {
          this.pauseUntil = 0;
          this.trace("pomodoro-break-end");
          this.log("\u2615 \u8d5b\u535a\u8336\u6b47\u7ed3\u675f\uff0c\u6062\u590d\u6293\u53d6\u65b0\u4efb\u52a1\u3002", "info");
        }

        if (!isPomodoroPaused && !isUIBusy && generatingCount < MAX_CONCURRENT) {
          if (this.clusterModeEnabled) {
            const nextClusterTask = this.getNextPendingClusterTask();
            if (nextClusterTask) {
              this.dispatchTaskAsync(nextClusterTask);
            } else {
              try {
                const pulledTask = await this.pullTaskFromBroker();
                if (pulledTask) {
                  this.dispatchTaskAsync(pulledTask);
                } else {
                  clusterBackoffDelay = CLUSTER_EMPTY_WAIT_MS;
                  this.panel.setBanner(TEXT.clusterTaskBrokerEmpty, "info");
                }
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                clusterBackoffDelay = CLUSTER_EMPTY_WAIT_MS;
                this.log(`${TEXT.clusterTaskPullFailedPrefix}${message}`, "error");
              }
            }
          } else {
            const nextLocalTask = this.getNextPendingLocalDraftTask();
            if (nextLocalTask) {
              this.dispatchTaskAsync(nextLocalTask);
            }
          }
        }
      }

      this.render();

      if (this.runMode) {
        const generatingCount = this.generatingTasks.length;
        const isUIBusy = this.hasActiveUiTask();
        const nextLocalTask = this.getNextPendingLocalDraftTask();
        if (!this.clusterModeEnabled && !nextLocalTask && !isUIBusy && generatingCount === 0 && !this.hasPendingClusterReport()) {
          this.runMode = false;
          this.panel.setBanner(TEXT.bannerAllDone, "success");
          this.log(TEXT.bannerAllDone, "success");
          this.render();
          return;
        }
      }

      if (this.shouldKeepTicking()) {
        const isBusy = this.hasActiveUiTask() || this.generatingTasks.length > 0;
        const isPomodoroPaused = this.pauseUntil > Date.now();
        const nextDelay = clusterBackoffDelay > 0
          ? clusterBackoffDelay
          : (isPomodoroPaused ? POMODORO_HEARTBEAT_MS : (isBusy ? HEARTBEAT_RUNNING_MS : HEARTBEAT_IDLE_MS));
        this.scheduleNextTick(nextDelay);
      }
    }

    resolveTaskFiles(task) {
      const resolution = this.fileStore.resolveEntryIds(task.selectedEntryIds);
      if (resolution.missingIds.length) {
        this.log(
          `${TEXT.missingFilesLogPrefix}${resolution.missingIds.join(", ")}`,
          "warn"
        );
      }
      return resolution;
    }

    isFatalEmptyTask(task, resolution) {
      return normalizeText(task.prompt) === "" && resolution.resolvedFiles.length === 0;
    }

    getParameterCandidates(task, key) {
      const field = PARAMETER_FIELDS.find((item) => item.key === key);
      const previousTask = this.getPreviousTask(task);
      const currentPage = readPageParameterValues();
      return uniqueValues([
        normalizeText(task.selectedParams[key]),
        normalizeText(previousTask ? previousTask.selectedParams[key] : ""),
        normalizeText(currentPage[key]),
        field ? field.defaultValue : "",
      ]);
    }

    async applyControlValue(controlKey, expectedValue) {
      this.trace("param-apply-start", { controlKey, expectedValue });
      const trigger = await waitFor(() => findControlButton(controlKey, { allowDisabled: false }), LISTBOX_WAIT_TIMEOUT_MS, 120);
      if (doesTriggerMatchValue(controlKey, trigger, expectedValue)) {
        this.trace("param-apply-skip-match", {
          controlKey,
          expectedValue,
          trigger: serializeElement(trigger),
        });
        return trigger;
      }

      await physicalClick(trigger);
      this.trace("param-trigger-clicked", {
        controlKey,
        expectedValue,
        trigger: serializeElement(trigger),
      });
      await sleepWithRhythm(200, 360);

      const option = await waitFor(() => findOverlayOptionByValue(controlKey, trigger, expectedValue), LISTBOX_WAIT_TIMEOUT_MS, 120)
        .catch(() => {
          throw new Error(`${TEXT.missingOptionPrefix}${controlKey} = ${expectedValue}`);
        });

      await physicalClick(option);
      this.trace("param-option-clicked", {
        controlKey,
        expectedValue,
        option: serializeElement(option),
      });
      await sleepWithRhythm(200, 420);

      await waitFor(() => doesTriggerMatchValue(controlKey, trigger, expectedValue), LISTBOX_WAIT_TIMEOUT_MS, 120)
        .catch(() => {
          throw new Error(`${TEXT.triggerVerifyPrefix}${controlKey} = ${expectedValue}`);
        });

      this.trace("param-apply-finished", {
        controlKey,
        expectedValue,
        trigger: serializeElement(trigger),
      });
      return trigger;
    }

    async applyParameterWithFallback(task, key) {
      const field = PARAMETER_FIELDS.find((item) => item.key === key);
      const candidates = this.getParameterCandidates(task, key);
      let lastError = null;

      for (const candidate of candidates) {
        if (!candidate) {
          continue;
        }
        try {
          await this.applyControlValue(key, candidate);
          if (normalizeText(task.selectedParams[key]) !== normalizeText(candidate)) {
            task.selectedParams[key] = candidate;
            this.log(`${TEXT.fallbackParamPrefix}${field.label} -> ${candidate}`, "warn");
            this.panel.patchTaskCard(task, this.createTaskRenderContext());
          }
          this.trace("param-applied", { taskId: task.id, key, value: candidate });
          return candidate;
        } catch (error) {
          lastError = error;
        }
      }

      throw lastError || new Error(`${TEXT.missingControlPrefix}${field.label}`);
    }

    async clearExistingReferences(task) {
      task.note = TEXT.clearingReferences;
      this.traceTask("references-clear-start", task);
      this.panel.patchTaskCard(task, this.createTaskRenderContext());

      const startedAt = Date.now();

      while (Date.now() - startedAt < REFERENCE_CLEAR_TIMEOUT_MS) {
        const snapshot = createReferenceStateSnapshot();
        if (snapshot.empty) {
          await waitForReferenceReady({ expectedCount: 0, expectEmpty: true, timeoutMs: 2400 }).catch(() => {});
          this.traceTask("references-cleared", task);
          return snapshot;
        }

        const scope = getReferenceScopeElement();
        const closeButton = findReferenceClearButton(scope);
        if (!closeButton) {
          await sleepWithJitter(REFERENCE_CLEAR_STEP_BASE_MS, FIXED_WAIT_JITTER_MS);
          continue;
        }

        await physicalClick(closeButton);
        this.traceTask("reference-close-click", task, {
          label: normalizeText(closeButton.getAttribute("aria-label") || closeButton.textContent || ""),
        });
        await sleepWithJitter(REFERENCE_CLEAR_STEP_BASE_MS, FIXED_WAIT_JITTER_MS);
      }

      const finalSnapshot = createReferenceStateSnapshot();
      if (finalSnapshot.empty) {
        this.traceTask("references-cleared", task);
        return finalSnapshot;
      }

      throw new Error(TEXT.referenceClearFailed);
    }

    async clearPromptInput(task) {
      const promptInput = await waitFor(() => findPromptInput(), 10000, 120);
      task.note = "Clearing previous prompt";
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      clearPromptInjectionLocks(promptInput);
      setReactInputValue(promptInput, "");
      await waitFor(() => readPromptInputValue(promptInput) === "", 4000, 120).catch(() => {
        throw new Error("Failed to clear previous prompt");
      });
      this.traceTask("prompt-cleared", task);
      return promptInput;
    }

    async waitForGenerateReady(task, runtimeToken) {
      const startedAt = Date.now();
      let retryCount = 0;
      const runtimeConfig = this.getRuntimeConfig();
      while (this.runMode) {
        this.assertActiveRun(runtimeToken);
        retryCount += 1;
        const generateButton = findControlButton("generate", { allowDisabled: true });
        if (!generateButton) {
          const elapsedMs = Date.now() - startedAt;
          if (elapsedMs >= (runtimeConfig.generateReadyTimeoutMs || GENERATE_READY_TIMEOUT_MS)) {
            return {
              ok: false,
              message: `Generate 按钮长时间未出现（${Math.round(elapsedMs / 1000)}s，重试 ${retryCount} 次）。`,
            };
          }
          task.note = GENERATE_WAIT_HUMAN_LOG_MESSAGE;
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
          this.log(GENERATE_WAIT_HUMAN_LOG_MESSAGE, "warn");
          console.log(GENERATE_WAIT_HUMAN_LOG_MESSAGE);
          await sleepWithJitter(GENERATE_WAIT_INTERVAL_MS, GENERATE_WAIT_INTERVAL_JITTER_MS);
          continue;
        }

        if (!isElementDisabled(generateButton)) {
          return {
            ok: true,
            button: generateButton,
          };
        }

        const elapsedMs = Date.now() - startedAt;
        if (elapsedMs >= (runtimeConfig.generateReadyTimeoutMs || GENERATE_READY_TIMEOUT_MS)) {
          return {
            ok: false,
            message: `Generate 按钮长时间不可点击（${Math.round(elapsedMs / 1000)}s，重试 ${retryCount} 次），页面状态已判定异常。`,
          };
        }

        task.note = GENERATE_WAIT_HUMAN_LOG_MESSAGE;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        this.log(GENERATE_WAIT_HUMAN_LOG_MESSAGE, "warn");
        console.log(GENERATE_WAIT_HUMAN_LOG_MESSAGE);

        await sleepWithJitter(GENERATE_WAIT_INTERVAL_MS, GENERATE_WAIT_INTERVAL_JITTER_MS);
      }

      throw this.createAbortError();
    }

    async uploadReferences(task, resolvedFiles) {
      const uploadInput = findUploadInput();
      if (!uploadInput) {
        throw new Error(TEXT.uploadInputMissing);
      }

      if (!resolvedFiles.length) {
        task.note = TEXT.waitingReferenceClear;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        this.traceTask("references-upload-skipped", task);
        return;
      }

      task.note = TEXT.uploadingReferences;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      this.traceTask("references-upload-start", task, { count: resolvedFiles.length });

      const beforeState = createReferenceStateSnapshot();
      const assignedFiles = assignFileList(uploadInput, resolvedFiles);
      uploadInput.dispatchEvent(new Event("input", { bubbles: true }));
      uploadInput.dispatchEvent(new Event("change", { bubbles: true }));

      await waitFor(() => {
        const afterState = createReferenceStateSnapshot();
        return hasReferenceStateChanged(beforeState, afterState)
          || (assignedFiles && assignedFiles.length === resolvedFiles.length && afterState.inputCount === resolvedFiles.length);
      }, REFERENCE_CHANGE_TIMEOUT_MS, 160).catch(() => {
        throw new Error(TEXT.referenceStateTimeout);
      });

      this.traceTask("references-uploaded", task, { count: resolvedFiles.length });
    }

    async waitForReferenceReadyForTask(task, expectedCount) {
      task.note = expectedCount > 0 ? TEXT.waitingReferenceReady : TEXT.waitingReferenceClear;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      const runtimeConfig = this.getRuntimeConfig();
      const snapshot = await waitForReferenceReady({
        expectedCount,
        expectEmpty: expectedCount === 0,
        timeoutMs: runtimeConfig.referenceReadyTimeoutMs || REFERENCE_READY_TIMEOUT_MS,
        onProgress: ({ snapshot: nextSnapshot, stableHits }) => {
          task.note = REFERENCE_WAIT_HUMAN_LOG_MESSAGE;
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
          this.log(
            `${REFERENCE_WAIT_HUMAN_LOG_MESSAGE} (${nextSnapshot.mediaCount}/${Math.max(expectedCount, nextSnapshot.inputCount || 0)} media, loading=${nextSnapshot.loadingCount}, stable=${stableHits}/3)`,
            "info"
          );
        },
      });
      this.traceTask("references-ready", task, {
        expectedCount,
        mediaCount: snapshot.mediaCount,
        inputCount: snapshot.inputCount,
      });
      return snapshot;
    }

    reflowGeneratingTargetsAfterMissedResult(failedTask) {
      const failedSequence = Number(failedTask?.meta?.generationSequence || 0);
      if (!failedSequence) {
        return;
      }

      this.generatingTasks
        .filter((task) => Number(task?.meta?.generationSequence || 0) > failedSequence)
        .forEach((task) => {
          const minimumTarget = Math.max(1, Number(task.baselineResultCount || 0) + 1);
          task.targetResultCount = Math.max(
            minimumTarget,
            Number(task?.targetResultCount || minimumTarget) - 1
          );
          this.traceTask("generation-target-shifted", task, {
            failedTaskId: failedTask.id,
            targetResultCount: task.targetResultCount,
          });
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
        });
    }

    markTaskError(task, error) {
      const previousStatus = task.status;
      const previousMeta = { ...task.meta };
      task.status = TaskStatus.ERROR;
      task.note = TEXT.queueError;
      task.error = error instanceof Error ? error.message : String(error);
      task.finishedAt = Date.now();
      task.meta = createDefaultTaskMeta();
      this.preparingTaskId = null;
      if (previousStatus === TaskStatus.GENERATING && !previousMeta.sawResultIncrease) {
        this.reflowGeneratingTargetsAfterMissedResult({
          id: task.id,
          meta: previousMeta,
        });
      }
      this.traceTask("task-error", task, { error: task.error });
      this.log(`${TEXT.bannerTaskFailedPrefix}${task.id}${TEXT.bannerTaskFailedMiddle}${task.error}`, "error");
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      if (task.clusterOwned && task.brokerTaskId) {
        task.clusterAckStatus = "ERROR";
        void this.flushClusterTaskReport(task);
      }
      if (this.runMode) {
        this.scheduleNextTick(40);
      }
    }

    finalizeSuccessfulRun(task) {
      task.repeatDone += 1;
      task.error = "";
      task.finishedAt = Date.now();
      task.meta = createDefaultTaskMeta();

      if (task.repeatDone < task.repeatCount) {
        task.status = TaskStatus.PENDING;
        task.note = buildRepeatPendingNote(task);
        this.resetTaskRuntimeMarkers(task);
        this.traceCompletedAttempt("task-repeat-progress", task, {
          repeatDone: task.repeatDone,
          repeatCount: task.repeatCount,
        });
        this.log(`任务 #${task.id} 已完成 ${buildRepeatProgressLabel(task)}，继续排队。`, "info");
      } else {
        task.status = TaskStatus.COMPLETED;
        task.note = TEXT.queueCompleted;
        this.traceCompletedAttempt("task-completed", task, {
          repeatDone: task.repeatDone,
          repeatCount: task.repeatCount,
        });
        this.log(`${TEXT.bannerTaskDonePrefix}${task.id}${TEXT.bannerTaskDoneSuffix}`, "success");
        if (task.clusterOwned && task.brokerTaskId) {
          task.clusterAckStatus = "COMPLETED";
          void this.flushClusterTaskReport(task);
        }
      }

      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      if (this.runMode) {
        this.scheduleNextTick(40);
      }
    }

    finalizeDryRunIntercept(task, button) {
      const completedAt = Date.now();
      task.status = TaskStatus.COMPLETED;
      task.repeatDone = Math.min(task.repeatCount, Math.max(task.repeatDone + 1, 1));
      task.startedAt = task.startedAt || completedAt;
      task.finishedAt = completedAt;
      task.error = "";
      task.note = DRY_RUN_GENERATE_INTERCEPT_MESSAGE;
      task.meta = createDefaultTaskMeta();
      this.smokeState = {
        mode: "dry-run",
        prompt: this.smokeConfig.prompt,
        interceptedBeforeGenerate: true,
        generateClickable: true,
        generateDescriptor: serializeElement(button),
        taskId: task.id,
        completedAt,
        message: DRY_RUN_GENERATE_INTERCEPT_MESSAGE,
      };
      this.traceTask("dry-run-intercepted", task, {
        generate: serializeElement(button),
      });
      this.log(DRY_RUN_GENERATE_INTERCEPT_MESSAGE, "success");
      console.log(DRY_RUN_GENERATE_INTERCEPT_MESSAGE);
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      this.smokeConfig.mode = "real";
      return this.getSmokeState();
    }

    async dispatchTaskAsync(task) {
      const runtimeToken = this.runtimeToken;
      this.preparingTaskId = task.id;
      task.status = TaskStatus.RUNNING;
      task.error = "";
      task.note = TEXT.preparingTask;
      this.resetTaskRuntimeMarkers(task);
      this.traceTask("task-picked", task);
      this.traceTask("task-running", task, { phase: "ui-submit" });
      this.panel.patchTaskCard(task, this.createTaskRenderContext());

      try {
        const submitResult = await this.submitTaskToUI(task, runtimeToken);
        if (submitResult?.intercepted) {
          return submitResult.payload || null;
        }

        this.assertRuntimeToken(runtimeToken);
        task.status = TaskStatus.GENERATING;
        task.startedAt = submitResult?.startedAt || Date.now();
        task.finishedAt = 0;
        task.error = "";
        task.note = getTaskStatusDisplay(TaskStatus.GENERATING);
        task.meta.sawBusyState = true;
        task.meta.sawResultIncrease = false;
        this.dispatchedCount += 1;
        this.traceTask("task-generating", task, {
          targetResultCount: task.targetResultCount,
          generationSequence: task.meta.generationSequence,
          dispatchedCount: this.dispatchedCount,
        });
        this.panel.patchTaskCard(task, this.createTaskRenderContext());

        if (runtimeToken === this.runtimeToken && this.preparingTaskId === task.id) {
          this.preparingTaskId = null;
        }
        if (this.runMode) {
          this.scheduleNextTick(40);
        }

        await this.monitorGeneration(task, runtimeToken);
        return null;
      } catch (error) {
        if (error && error.code === "RCQ_ABORTED") {
          return null;
        }
        if (task.status !== TaskStatus.ERROR) {
          this.markTaskError(task, error);
        }
        return null;
      } finally {
        if (runtimeToken === this.runtimeToken && this.preparingTaskId === task.id) {
          this.preparingTaskId = null;
        }
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
      }
    }

    async submitTaskToUI(task, runtimeToken) {
      this.assertActiveRun(runtimeToken);
      const resolution = this.resolveTaskFiles(task);
      if (this.isFatalEmptyTask(task, resolution)) {
        this.markTaskError(task, new Error(TEXT.fatalEmptyTask));
        return { intercepted: true, payload: null };
      }

      await this.clearPromptInput(task);
      this.assertActiveRun(runtimeToken);
      await pauseForUiNoise();
      this.assertActiveRun(runtimeToken);

      await this.clearExistingReferences(task);
      this.assertActiveRun(runtimeToken);
      await pauseForUiNoise();
      this.assertActiveRun(runtimeToken);

      task.note = TEXT.applyingModel;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      await this.applyParameterWithFallback(task, "model");
      this.assertActiveRun(runtimeToken);
      await pauseForUiNoise();
      this.assertActiveRun(runtimeToken);

      await this.uploadReferences(task, resolution.resolvedFiles);
      this.assertActiveRun(runtimeToken);
      await this.waitForReferenceReadyForTask(task, resolution.resolvedFiles.length);
      this.traceTask("stage-after-reference-ready", task);
      this.assertActiveRun(runtimeToken);
      await pauseForUiNoise();
      this.traceTask("stage-after-reference-cooldown", task);
      this.assertActiveRun(runtimeToken);

      task.note = TEXT.applyingParams;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      for (const key of ["aspect", "resolution", "duration"]) {
        this.trace("param-loop-enter", { taskId: task.id, key, requested: task.selectedParams[key] });
        await this.applyParameterWithFallback(task, key);
        this.trace("param-loop-finished", { taskId: task.id, key, resolved: task.selectedParams[key] });
        this.assertActiveRun(runtimeToken);
        await pauseForUiNoise();
        this.assertActiveRun(runtimeToken);
      }

      const promptInput = await waitFor(() => findPromptInput(), 10000, 120);
      this.assertActiveRun(runtimeToken);
      task.note = TEXT.writingPrompt;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      await writePromptHumanized(promptInput, task.prompt, task);
      this.traceTask("prompt-written", task, { prompt: task.prompt });
      await pauseForUiNoise();
      this.assertActiveRun(runtimeToken);

      task.note = TEXT.takingBaseline;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      const baseline = countVisibleResultCards();
      if (!baseline.available) {
        throw new Error(TEXT.resultCountMissing);
      }
      task.baselineResultCount = baseline.totalCount;
      task.meta.generationSequence = ++this.generationSequence;
      this.traceTask("baseline-captured", task, {
        baseline: task.baselineResultCount,
        generationSequence: task.meta.generationSequence,
      });

      task.note = TEXT.findingGenerate;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      const generateState = await this.waitForGenerateReady(task, runtimeToken);
      this.assertActiveRun(runtimeToken);
      if (!generateState || !generateState.ok) {
        throw new Error(generateState?.message || TEXT.waitElementTimeout);
      }

      task.note = TEXT.triggeringGenerate;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());
      await pauseBeforeGenerateIntent();
      this.assertActiveRun(runtimeToken);
      if (this.smokeConfig.mode === "dry-run") {
        return {
          intercepted: true,
          payload: this.finalizeDryRunIntercept(task, generateState.button),
        };
      }

      await physicalClick(generateState.button);
      this.traceTask("generate-clicked", task);
      const busyState = await this.waitForTaskBusyState(task, runtimeToken);
      const busyCount = Number(busyState?.currentCount);
      const currentCount = Number.isFinite(busyCount)
        ? busyCount
        : Number(countVisibleResultCards().totalCount || 0);
      if (this.expectedGlobalResultCount < currentCount) {
        this.expectedGlobalResultCount = currentCount + 1;
      } else {
        this.expectedGlobalResultCount += 1;
      }
      task.targetResultCount = this.expectedGlobalResultCount;
      this.traceTask("target-result-assigned", task, {
        currentCount,
        targetResultCount: task.targetResultCount,
      });
      return {
        intercepted: false,
        startedAt: busyState.startedAt,
      };
    }

    async waitForTaskBusyState(task, runtimeToken) {
      while (true) {
        this.assertActiveRun(runtimeToken);
        await throwIfRunwayRequestBlocked();
        if (isRunwayGenerating()) {
          if (!task.meta.sawBusyState) {
            this.traceTask("busy-seen", task);
          }
          task.meta.sawBusyState = true;
          task.note = TEXT.waitingBusy;
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
          return {
            startedAt: Date.now(),
            currentCount: Number(countVisibleResultCards().totalCount || 0),
          };
        }

        task.note = TEXT.waitingBusyStart;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        await sleepWithJitter(HEARTBEAT_RUNNING_MS, FIXED_WAIT_JITTER_MS);
      }
    }

    async monitorGeneration(task, runtimeToken) {
      try {
        while (this.runMode && task.status === TaskStatus.GENERATING) {
          this.assertRuntimeToken(runtimeToken);
          await throwIfRunwayRequestBlocked();

          const resultCounter = countVisibleResultCards();
          const resultTargetCount = Math.max(
            Number(task.baselineResultCount || 0) + 1,
            Number(task.targetResultCount || 0)
          );

          if (resultCounter.totalCount >= resultTargetCount) {
            if (!task.meta.sawResultIncrease) {
              task.meta.sawResultIncrease = true;
              this.traceTask("result-increase", task, {
                totalCount: resultCounter.totalCount,
                resultTargetCount,
              });
            }
            this.finalizeSuccessfulRun(task);
            return;
          }

          task.note = getTaskStatusDisplay(TaskStatus.GENERATING);
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
          await sleepWithJitter(5000, FIXED_WAIT_JITTER_MS);
        }
      } catch (error) {
        if (error && error.code === "RCQ_ABORTED") {
          return;
        }
        this.markTaskError(task, error);
      }
    }

    async executePendingTaskLegacy(task) {
      const runtimeToken = this.runtimeToken;
      this.preparingTaskId = task.id;
      this.traceTask("task-picked", task);
      task.note = TEXT.preparingTask;
      this.panel.patchTaskCard(task, this.createTaskRenderContext());

      try {
        this.assertActiveRun(runtimeToken);
        const resolution = this.resolveTaskFiles(task);
        if (this.isFatalEmptyTask(task, resolution)) {
          this.markTaskError(task, new Error(TEXT.fatalEmptyTask));
          this.log(`⚠️ [跳过] 任务ID: ${task.id} 既无提示词也无素材，已标记为异常。`, "warn");
          return;
        }

        await this.clearPromptInput(task);
        this.assertActiveRun(runtimeToken);
        await pauseForUiNoise();
        this.assertActiveRun(runtimeToken);

        await this.clearExistingReferences(task);
        this.assertActiveRun(runtimeToken);
        await pauseForUiNoise();
        this.assertActiveRun(runtimeToken);

        task.note = TEXT.applyingModel;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        await this.applyParameterWithFallback(task, "model");
        this.assertActiveRun(runtimeToken);
        await pauseForUiNoise();
        this.assertActiveRun(runtimeToken);
        await this.uploadReferences(task, resolution.resolvedFiles);
        this.assertActiveRun(runtimeToken);
        await this.waitForReferenceReadyForTask(task, resolution.resolvedFiles.length);
        this.traceTask("stage-after-reference-ready", task);
        this.assertActiveRun(runtimeToken);
        await pauseForUiNoise();
        this.traceTask("stage-after-reference-cooldown", task);
        this.assertActiveRun(runtimeToken);

        task.note = TEXT.applyingParams;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        for (const key of ["aspect", "resolution", "duration"]) {
          this.trace("param-loop-enter", { taskId: task.id, key, requested: task.selectedParams[key] });
          await this.applyParameterWithFallback(task, key);
          this.trace("param-loop-finished", { taskId: task.id, key, resolved: task.selectedParams[key] });
          this.assertActiveRun(runtimeToken);
          await pauseForUiNoise();
          this.assertActiveRun(runtimeToken);
        }

        const promptInput = await waitFor(() => findPromptInput(), 10000, 120);
        this.assertActiveRun(runtimeToken);
        task.note = TEXT.writingPrompt;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        await writePromptHumanized(promptInput, task.prompt, task);
        this.traceTask("prompt-written", task, { prompt: task.prompt });
        await pauseForUiNoise();
        this.assertActiveRun(runtimeToken);

        task.note = TEXT.takingBaseline;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        const baseline = countVisibleResultCards();
        if (!baseline.available) {
          throw new Error(TEXT.resultCountMissing);
        }
        task.baselineResultCount = baseline.totalCount;
        this.traceTask("baseline-captured", task, { baseline: task.baselineResultCount });

        task.note = TEXT.findingGenerate;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        const generateState = await this.waitForGenerateReady(task, runtimeToken);
        this.assertActiveRun(runtimeToken);
        if (!generateState || !generateState.ok) {
          this.markTaskError(task, new Error(generateState?.message || TEXT.waitElementTimeout));
          return;
        }

        task.note = TEXT.triggeringGenerate;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
        await pauseBeforeGenerateIntent();
        this.assertActiveRun(runtimeToken);
        if (this.smokeConfig.mode === "dry-run") {
          this.finalizeDryRunIntercept(task, generateState.button);
          return;
        }
        await physicalClick(generateState.button);
        this.traceTask("generate-clicked", task);

        task.status = TaskStatus.RUNNING;
        task.startedAt = Date.now();
        task.finishedAt = 0;
        task.error = "";
        task.note = TEXT.waitingBusy;
        task.meta = createDefaultTaskMeta();
        this.traceTask("task-running", task);
        this.panel.patchTaskCard(task, this.createTaskRenderContext());
      } catch (error) {
        if (error && error.code === "RCQ_ABORTED") {
          return;
        }
        if (task.status !== TaskStatus.ERROR) {
          this.markTaskError(task, error);
        }
      } finally {
        if (runtimeToken === this.runtimeToken) {
          this.preparingTaskId = null;
        }
      }
    }

    async monitorRunningTaskLegacy(task) {
      const runtimeToken = this.runtimeToken;
      const runtimeConfig = this.getRuntimeConfig();
      try {
        this.assertRuntimeToken(runtimeToken);
        const resultCounter = countVisibleResultCards();
        if (resultCounter.totalCount > task.baselineResultCount && !task.meta.sawResultIncrease) {
          task.meta.sawResultIncrease = true;
          this.traceTask("result-increase", task, { totalCount: resultCounter.totalCount });
        }

        const isBusy = isRunwayGenerating();
        if (isBusy) {
          if (!task.meta.sawBusyState) {
            this.traceTask("busy-seen", task);
          }
          task.meta.sawBusyState = true;
          task.meta.readyStableTicks = 0;
          task.note = task.meta.sawResultIncrease ? TEXT.waitingReadyConfirm : TEXT.waitingResultIncrease;
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
          return;
        }

        if (!task.meta.sawBusyState) {
          if (Date.now() - task.startedAt > runtimeConfig.busyStartTimeoutMs) {
            throw new Error(TEXT.noBusyStateSeen);
          }
          task.note = TEXT.waitingBusyStart;
          this.panel.patchTaskCard(task, this.createTaskRenderContext());
          return;
        }

        task.meta.readyStableTicks += 1;
        task.note = task.meta.sawResultIncrease ? TEXT.waitingReadyConfirm : TEXT.waitingResultIncrease;
        this.panel.patchTaskCard(task, this.createTaskRenderContext());

        if (task.meta.sawResultIncrease && task.meta.readyStableTicks >= 2) {
          this.finalizeSuccessfulRun(task);
          return;
        }

        if (Date.now() - task.startedAt > runtimeConfig.resultSettleTimeoutMs && !task.meta.sawResultIncrease) {
          throw new Error(TEXT.noResultIncreaseSeen);
        }
      } catch (error) {
        if (error && error.code === "RCQ_ABORTED") {
          return;
        }
        this.markTaskError(task, error);
      }
    }
  }

  class FloatingPanel {
    constructor(fileStore) {
      this.fileStore = fileStore;
      this.root = null;
      this.refs = {};
      this.state = {
        isMinimized: false,
      };
      if (!this.state.ui) {
        this.state.ui = {
          isMaterialCollapsed: false,
          isLogsCollapsed: true,
        };
      }
      this.dragState = null;
      this.parameterOptionState = createFallbackParameterOptions();
      this.parameterSyncPromise = null;
      this.taskElements = new Map();
      this.currentTasks = [];
      this.renderedLogIds = [];
      this.currentContext = {
        fileSnapshot: fileStore.getSnapshot(),
        runMode: false,
        clusterMode: false,
        isMinimized: false,
        openMaterialPickerTaskId: null,
        openParameterMenu: null,
        parameterOptions: createFallbackParameterOptions(),
      };
      this.openMaterialPickerTaskId = null;
      this.openParameterMenu = null;

      this.handleViewportResize = this.handleViewportResize.bind(this);
      this.handleDragMove = this.handleDragMove.bind(this);
      this.handleDragEnd = this.handleDragEnd.bind(this);
      this.handleDocumentPointerDown = this.handleDocumentPointerDown.bind(this);
      this.handleTaskListInput = this.handleTaskListInput.bind(this);
      this.handleTaskListChange = this.handleTaskListChange.bind(this);
      this.handleTaskListMouseDown = this.handleTaskListMouseDown.bind(this);
      this.handleTaskListClick = this.handleTaskListClick.bind(this);
      this.handleFileListChange = this.handleFileListChange.bind(this);
      this.handleFileListClick = this.handleFileListClick.bind(this);
      this.restoreTaskScroll = this.restoreTaskScroll.bind(this);
    }

    bindController(controller) {
      this.controller = controller;
    }

    toggleMinimized(forceValue) {
      const nextValue = typeof forceValue === "boolean"
        ? forceValue
        : !this.state.isMinimized;
      if (nextValue === this.state.isMinimized) {
        return;
      }
      this.state.isMinimized = nextValue;
      this.currentContext = {
        ...this.currentContext,
        isMinimized: this.state.isMinimized,
      };
      this.syncPanelChrome();
      if (this.root && this.root.getAttribute("data-dragged") === "true") {
        window.requestAnimationFrame(() => {
          if (!this.root) {
            return;
          }
          const rect = this.root.getBoundingClientRect();
          this.applyPanelPosition({ left: rect.left, top: rect.top });
        });
      }
    }

    buildMiniStatusText(tasks = this.currentTasks, context = this.currentContext) {
      const safeTasks = Array.isArray(tasks) ? tasks : [];
      const runningCount = safeTasks.filter((task) => task.status === TaskStatus.RUNNING).length;
      const generatingCount = safeTasks.filter((task) => task.status === TaskStatus.GENERATING).length;
      const pendingCount = safeTasks.filter((task) => task.status === TaskStatus.PENDING).length;
      const errorCount = safeTasks.filter((task) => task.status === TaskStatus.ERROR).length;
      const isRunning = !!context?.runMode;

      if (!isRunning && !runningCount && !generatingCount && !pendingCount && !errorCount) {
        return TEXT.miniIdle;
      }

      const parts = [];
      if (runningCount > 0) {
        parts.push(`${TEXT.miniSubmittingLabel}: ${runningCount}`);
      }
      parts.push(`${TEXT.miniCloudLabel}: ${generatingCount}`);
      parts.push(`${TEXT.miniPendingLabel}: ${pendingCount}`);
      if (errorCount > 0) {
        parts.push(`${TEXT.miniErrorLabel}: ${errorCount}`);
      }

      return `${isRunning ? TEXT.miniRunningPrefix : TEXT.miniPausedPrefix} (${parts.join(" | ")})`;
    }

    syncPanelChrome() {
      if (!this.root) {
        return;
      }

      this.root.classList.toggle("runway-panel-minimized", this.state.isMinimized);

      if (this.refs.subtitle) {
        this.refs.subtitle.hidden = this.state.isMinimized;
      }
      if (this.refs.miniStatus) {
        this.refs.miniStatus.hidden = !this.state.isMinimized;
        this.refs.miniStatus.textContent = this.buildMiniStatusText(this.currentTasks, this.currentContext);
      }
      if (this.refs.minimizeButton) {
        this.refs.minimizeButton.textContent = this.state.isMinimized ? "🗖" : "➖";
        this.refs.minimizeButton.setAttribute("aria-label", this.state.isMinimized ? TEXT.panelExpand : TEXT.panelMinimize);
        this.refs.minimizeButton.setAttribute("title", this.state.isMinimized ? TEXT.panelExpandTitle : TEXT.panelMinimizeTitle);
      }
      if (this.refs.clusterModeToggle instanceof HTMLInputElement) {
        this.refs.clusterModeToggle.checked = !!this.currentContext.clusterMode;
      }
      this.syncCollapsibleSections();
    }

    getCollapseToggleText(isCollapsed) {
      return isCollapsed ? TEXT.collapseClosedLabel : TEXT.collapseOpenLabel;
    }

    syncCollapsibleSections() {
      const isMaterialCollapsed = !!this.state.ui?.isMaterialCollapsed;
      const isLogsCollapsed = !!this.state.ui?.isLogsCollapsed;

      if (this.refs.materialSectionBody instanceof HTMLElement) {
        this.refs.materialSectionBody.classList.toggle("hidden-section", isMaterialCollapsed);
      }
      if (this.refs.logSectionBody instanceof HTMLElement) {
        this.refs.logSectionBody.classList.toggle("hidden-section", isLogsCollapsed);
      }
      if (this.refs.materialCollapseToggle instanceof HTMLElement) {
        this.refs.materialCollapseToggle.textContent = this.getCollapseToggleText(isMaterialCollapsed);
      }
      if (this.refs.logCollapseToggle instanceof HTMLElement) {
        this.refs.logCollapseToggle.textContent = this.getCollapseToggleText(isLogsCollapsed);
      }
    }

    toggleCollapsibleSection(sectionKey) {
      if (!this.state.ui) {
        this.state.ui = {
          isMaterialCollapsed: false,
          isLogsCollapsed: true,
        };
      }
      if (sectionKey === "materials") {
        this.state.ui.isMaterialCollapsed = !this.state.ui.isMaterialCollapsed;
      } else if (sectionKey === "logs") {
        this.state.ui.isLogsCollapsed = !this.state.ui.isLogsCollapsed;
      } else {
        return;
      }
      this.syncCollapsibleSections();
    }

    isParameterMenuOpen(taskId, key) {
      return !!this.openParameterMenu
        && this.openParameterMenu.taskId === Number(taskId)
        && this.openParameterMenu.key === key;
    }

    setOpenParameterMenu(nextMenu) {
      if (nextMenu && Number.isFinite(Number(nextMenu.taskId)) && nextMenu.key) {
        this.openParameterMenu = {
          taskId: Number(nextMenu.taskId),
          key: String(nextMenu.key),
        };
      } else {
        this.openParameterMenu = null;
      }
    }

    applyParameterMenuState(card, key, isOpen) {
      if (!(card instanceof Element) || !key) {
        return;
      }

      const field = card.querySelector(`.rcq-param-field[data-param-key='${key}']`);
      if (!(field instanceof Element)) {
        return;
      }

      const trigger = field.querySelector(`[data-action='toggle-param-menu'][data-param-key='${key}']`);
      const menu = field.querySelector(`[data-role='param-menu'][data-param-key='${key}']`);

      field.setAttribute("data-open", isOpen ? "true" : "false");
      if (trigger instanceof HTMLButtonElement) {
        trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
      }
      if (menu instanceof HTMLElement) {
        menu.hidden = !isOpen;
        menu.setAttribute("data-open", isOpen ? "true" : "false");
      }
    }

    mount() {
      if (this.root) {
        return this.root;
      }

      const root = document.createElement("section");
      root.id = PANEL_ROOT_ID;
      root.className = "rcq-panel runway-batch-panel";

      root.innerHTML = `
        <div class="rcq-header" data-role="drag-handle" title="按住这里拖动面板">
          <div class="rcq-header-main">
            <h2 class="rcq-title">${TEXT.panelTitle}</h2>
            <p class="rcq-subtitle" data-role="panel-subtitle">${TEXT.panelSubtitle}</p>
            <div class="rcq-mini-status" data-role="mini-status" hidden>${TEXT.miniIdle}</div>
          </div>
          <div class="rcq-header-actions">
            <span class="rcq-badge">V4</span>
            <button type="button" class="rcq-minimize-toggle-btn" data-action="toggle-minimize" aria-label="${TEXT.panelMinimize}" title="${TEXT.panelMinimizeTitle}">➖</button>
          </div>
        </div>
        <div class="rcq-body" data-role="panel-body">
          <section class="rcq-section">
            <button type="button" class="collapsible-header" data-action="toggle-material-section">
              <span class="collapsible-header-main">
                <span class="rcq-label">${TEXT.stagedLabel}</span>
                <span class="rcq-meta" data-role="file-count">0</span>
              </span>
              <span class="toggle-icon" data-role="material-collapse-toggle">${TEXT.collapseOpenLabel}</span>
            </button>
            <div class="rcq-collapsible-body" data-role="material-section-body">
              <div class="rcq-help">${TEXT.stagedHint}</div>
              <div class="rcq-file-drop" data-role="file-drop">
                <strong>${TEXT.stagedDropTitle}</strong>
                <span>${TEXT.stagedDropSubtitle}</span>
              </div>
              <div class="rcq-file-actions">
                <button type="button" class="rcq-btn rcq-btn-secondary rcq-btn-small" data-action="pick-files">${TEXT.stagedPickButton}</button>
                <button type="button" class="rcq-btn rcq-btn-secondary rcq-btn-small" data-action="clear-files">${TEXT.stagedClearButton}</button>
              </div>
              <input type="file" id="rcq-file-input" class="rcq-hidden-file" multiple>
              <ul class="rcq-file-list" data-role="file-list"></ul>
            </div>
          </section>
          <section class="rcq-section rcq-task-queue-section">
            <div class="rcq-section-head rcq-task-toolbar">
              <div class="rcq-task-toolbar-meta">
                <span class="rcq-label">${TEXT.taskSectionTitle}</span>
                <div class="rcq-help rcq-inline-help">${TEXT.taskSectionHint}</div>
              </div>
              <div class="rcq-task-head-actions task-controls-wrapper">
                <button type="button" id="export-tasks-btn" class="tool-btn" data-action="export-tasks">${TEXT.exportTasksButton}</button>
                <button type="button" id="import-tasks-btn" class="tool-btn" data-action="import-tasks">${TEXT.importTasksButton}</button>
                <button type="button" id="push-to-pool-btn" class="tool-btn" data-action="push-to-pool">${TEXT.pushToPoolButton}</button>
                <button type="button" id="clear-all-tasks-btn" class="danger-btn" data-action="clear-all-tasks">${TEXT.clearTasksButton}</button>
                <button type="button" class="rcq-btn rcq-btn-secondary rcq-btn-inline" data-action="add-task">${TEXT.addTaskButton}</button>
                <label class="rcq-cluster-inline-toggle">
                  <input type="checkbox" data-action="toggle-cluster-mode">
                  <span>${TEXT.clusterToggleLabel}</span>
                </label>
              </div>
            </div>
            <ul class="rcq-task-list tasks-container" data-role="task-list"></ul>
            <input type="file" id="import-file-input" accept=".json" class="rcq-hidden-file">
          </section>
          <div class="rcq-actions">
            <button type="button" class="rcq-btn rcq-btn-primary" data-action="start">${TEXT.startButton}</button>
            <button type="button" class="rcq-btn rcq-btn-secondary" data-action="stop">${TEXT.stopButton}</button>
          </div>
          <div class="rcq-banner" data-tone="info">${TEXT.bannerWaiting}</div>
          <section class="rcq-section">
            <button type="button" class="collapsible-header" data-action="toggle-log-section">
              <span class="collapsible-header-main">
                <span class="rcq-label">${TEXT.logSectionTitle}</span>
              </span>
              <span class="toggle-icon" data-role="log-collapse-toggle">${TEXT.collapseClosedLabel}</span>
            </button>
            <div class="rcq-collapsible-body hidden-section" data-role="log-section-body">
              <ul class="rcq-log-list" data-role="log-list"></ul>
            </div>
          </section>
        </div>
      `;

      document.body.appendChild(root);
      this.root = root;
      this.refs.dragHandle = root.querySelector("[data-role='drag-handle']");
      this.refs.panelBody = root.querySelector("[data-role='panel-body']");
      this.refs.banner = root.querySelector(".rcq-banner");
      this.refs.subtitle = root.querySelector("[data-role='panel-subtitle']");
      this.refs.clusterModeToggle = root.querySelector("[data-action='toggle-cluster-mode']");
      this.refs.miniStatus = root.querySelector("[data-role='mini-status']");
      this.refs.minimizeButton = root.querySelector("[data-action='toggle-minimize']");
      this.refs.materialSectionBody = root.querySelector("[data-role='material-section-body']");
      this.refs.logSectionBody = root.querySelector("[data-role='log-section-body']");
      this.refs.materialCollapseToggle = root.querySelector("[data-role='material-collapse-toggle']");
      this.refs.logCollapseToggle = root.querySelector("[data-role='log-collapse-toggle']");
      this.refs.materialSectionToggle = root.querySelector("[data-action='toggle-material-section']");
      this.refs.logSectionToggle = root.querySelector("[data-action='toggle-log-section']");
      this.refs.fileDrop = root.querySelector("[data-role='file-drop']");
      this.refs.fileInput = root.querySelector("#rcq-file-input");
      this.refs.fileList = root.querySelector("[data-role='file-list']");
      this.refs.fileCount = root.querySelector("[data-role='file-count']");
      this.refs.taskList = root.querySelector("[data-role='task-list']");
      this.refs.logList = root.querySelector("[data-role='log-list']");
      this.refs.startButton = root.querySelector("[data-action='start']");
      this.refs.stopButton = root.querySelector("[data-action='stop']");
      this.refs.exportTasksButton = root.querySelector("[data-action='export-tasks']");
      this.refs.importTasksButton = root.querySelector("[data-action='import-tasks']");
      this.refs.pushToPoolButton = root.querySelector("[data-action='push-to-pool']");
      this.refs.addTaskButton = root.querySelector("[data-action='add-task']");
      this.refs.clearAllTasksButton = root.querySelector("[data-action='clear-all-tasks']");
      this.refs.importFileInput = root.querySelector("#import-file-input");
      this.refs.pickFilesButton = root.querySelector("[data-action='pick-files']");
      this.refs.clearFilesButton = root.querySelector("[data-action='clear-files']");

      this.refs.startButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.controller && typeof this.controller.start === "function") {
          this.controller.start();
        }
      });
      this.refs.stopButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.controller && typeof this.controller.stop === "function") {
          this.controller.stop();
        }
      });
      this.refs.clusterModeToggle.addEventListener("change", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!(event.target instanceof HTMLInputElement)) {
          return;
        }
        if (this.controller && typeof this.controller.setClusterMode === "function") {
          this.controller.setClusterMode(event.target.checked);
        }
      });
      this.refs.addTaskButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.controller && typeof this.controller.addTask === "function") {
          this.controller.addTask();
        }
      });
      this.refs.exportTasksButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!this.controller || typeof this.controller.exportTasks !== "function") {
          return;
        }
        const payload = this.controller.exportTasks();
        if (!payload.length) {
          this.setBanner(TEXT.exportTasksEmpty, "warn");
          return;
        }
        const json = JSON.stringify(payload, null, 2);
        downloadTextFile(`runway-tasks-${buildExportTimestamp()}.json`, json);
        this.setBanner(TEXT.exportTasksDone, "success");
      });
      this.refs.importTasksButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.refs.importFileInput instanceof HTMLInputElement) {
          this.refs.importFileInput.click();
        }
      });
      this.refs.pushToPoolButton.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!this.controller || typeof this.controller.pushDraftTasksToPool !== "function") {
          return;
        }
        try {
          const result = await this.controller.pushDraftTasksToPool();
          if (result && result.count > 0) {
            this.setBanner(`${TEXT.pushToPoolDonePrefix}${result.count}${TEXT.pushToPoolDoneSuffix}`, "success");
          } else {
            this.setBanner(TEXT.pushToPoolEmpty, "warn");
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (isBrokerUnavailableErrorMessage(message)) {
            window.alert(BROKER_UNAVAILABLE_ALERT_MESSAGE);
          }
          this.setBanner(`${TEXT.pushToPoolFailedPrefix}${message}`, "error");
        }
      });
      this.refs.clearAllTasksButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.currentContext.runMode) {
          window.alert(CLEAR_TASKS_RUNNING_ALERT_MESSAGE);
          return;
        }
        if (!window.confirm(CLEAR_TASKS_CONFIRM_MESSAGE)) {
          return;
        }
        if (this.controller && typeof this.controller.clearAllTasks === "function") {
          this.controller.clearAllTasks();
        }
      });
      this.refs.pickFilesButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.refs.fileInput.click();
      });
      this.refs.clearFilesButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.controller && typeof this.controller.clearFiles === "function") {
          this.controller.clearFiles();
        }
      });
      this.refs.minimizeButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.toggleMinimized();
      });
      this.refs.materialSectionToggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.toggleCollapsibleSection("materials");
      });
      this.refs.logSectionToggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.toggleCollapsibleSection("logs");
      });

      this.refs.fileInput.addEventListener("change", () => {
        const snapshot = this.fileStore.stageFiles(this.refs.fileInput.files, { replace: false });
        this.refs.fileInput.value = "";
        this.setBanner(`${TEXT.bannerStagedFilesPrefix}${snapshot.totalCount}${TEXT.bannerStagedFilesSuffix}`, "info");
      });
      this.refs.importFileInput.addEventListener("change", async () => {
        const file = this.refs.importFileInput.files && this.refs.importFileInput.files[0];
        this.refs.importFileInput.value = "";
        if (!file) {
          return;
        }
        try {
          const text = await readFileAsText(file);
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch (error) {
            throw new Error(TEXT.importTasksParseFailed);
          }
          if (!Array.isArray(parsed)) {
            throw new Error(TEXT.importTasksInvalid);
          }
          if (!this.controller || typeof this.controller.importTasks !== "function") {
            return;
          }
          const importedTasks = this.controller.importTasks(parsed);
          if (importedTasks.length) {
            this.setBanner(`${TEXT.importTasksDonePrefix}${importedTasks.length}${TEXT.importTasksDoneSuffix}`, "success");
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : TEXT.importTasksReadFailed;
          this.setBanner(message, "error");
        }
      });

      this.refs.fileDrop.addEventListener("dragover", (event) => {
        event.preventDefault();
        this.refs.fileDrop.setAttribute("data-hover", "true");
      });
      this.refs.fileDrop.addEventListener("dragleave", () => {
        this.refs.fileDrop.removeAttribute("data-hover");
      });
      this.refs.fileDrop.addEventListener("drop", (event) => {
        event.preventDefault();
        this.refs.fileDrop.removeAttribute("data-hover");
        const files = event.dataTransfer ? event.dataTransfer.files : [];
        const snapshot = this.fileStore.stageFiles(files, { replace: false });
        this.setBanner(`${TEXT.bannerStagedFilesPrefix}${snapshot.totalCount}${TEXT.bannerStagedFilesSuffix}`, "info");
      });

      this.refs.fileList.addEventListener("change", this.handleFileListChange);
      this.refs.fileList.addEventListener("click", this.handleFileListClick);
      this.refs.taskList.addEventListener("input", this.handleTaskListInput);
      this.refs.taskList.addEventListener("change", this.handleTaskListChange);
      this.refs.taskList.addEventListener("mousedown", this.handleTaskListMouseDown);
      this.refs.taskList.addEventListener("click", this.handleTaskListClick);

      document.addEventListener("pointerdown", this.handleDocumentPointerDown);
      window.addEventListener("resize", this.handleViewportResize);

      this.enableDragging();
      this.restorePanelPosition();
      this.syncPanelChrome();
      return root;
    }

    destroy() {
      document.removeEventListener("pointerdown", this.handleDocumentPointerDown);
      window.removeEventListener("resize", this.handleViewportResize);
    }

    handleFileListChange(event) {
      const target = event.target;
      if (!(target instanceof HTMLInputElement)) {
        return;
      }
      const entryId = target.getAttribute("data-file-id");
      if (!entryId) {
        return;
      }
      if (this.controller && typeof this.controller.updateFileAlias === "function") {
        this.controller.updateFileAlias(entryId, target.value);
      }
    }

    handleFileListClick(event) {
      const trigger = event.target instanceof Element ? event.target.closest("[data-action='remove-file']") : null;
      if (!trigger) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const entryId = trigger.getAttribute("data-file-id");
      if (entryId && this.controller && typeof this.controller.removeFile === "function") {
        this.controller.removeFile(entryId);
      }
    }

    getTaskIdFromEventTarget(target) {
      const card = target instanceof Element ? target.closest("[data-task-id]") : null;
      const rawId = card ? card.getAttribute("data-task-id") : "";
      return rawId ? Number(rawId) : null;
    }

    handleTaskListInput(event) {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const taskId = this.getTaskIdFromEventTarget(target);
      if (!taskId || !this.controller) {
        return;
      }

      if (target instanceof HTMLTextAreaElement && target.getAttribute("data-field") === "prompt") {
        this.controller.updateTaskPrompt(taskId, target.value);
        return;
      }

      if (target instanceof HTMLInputElement && target.getAttribute("data-field") === "repeat-count") {
        this.controller.updateTaskRepeat(taskId, target.value);
        return;
      }

      if ((target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && target.hasAttribute("data-param-key")) {
        this.controller.updateTaskParam(taskId, target.getAttribute("data-param-key"), target.value);
      }
    }

    handleTaskListChange(event) {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const taskId = this.getTaskIdFromEventTarget(target);
      if (!taskId || !this.controller) {
        return;
      }

      if (target instanceof HTMLTextAreaElement && target.getAttribute("data-field") === "prompt") {
        this.controller.updateTaskPrompt(taskId, target.value);
        return;
      }

      if (target instanceof HTMLInputElement && target.getAttribute("data-field") === "repeat-count") {
        this.controller.updateTaskRepeat(taskId, target.value);
        return;
      }

      if ((target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && target.hasAttribute("data-param-key")) {
        this.controller.updateTaskParam(taskId, target.getAttribute("data-param-key"), target.value);
        return;
      }

      if (target instanceof HTMLInputElement && target.getAttribute("data-action") === "toggle-material-entry") {
        this.controller.toggleTaskEntry(taskId, target.getAttribute("data-entry-id"), target.checked);
      }
    }

    handleTaskListClick(event) {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !this.controller) {
        return;
      }

      const deleteButton = target.closest("[data-action='delete-task']");
      if (deleteButton) {
        event.preventDefault();
        event.stopPropagation();
        const taskId = this.getTaskIdFromEventTarget(deleteButton);
        if (taskId) {
          this.controller.deleteTask(taskId);
        }
        return;
      }

      const cloneButton = target.closest("[data-action='clone-task']");
      if (cloneButton) {
        event.preventDefault();
        event.stopPropagation();
        const taskId = this.getTaskIdFromEventTarget(cloneButton);
        if (taskId) {
          this.controller.cloneTask(taskId);
        }
        return;
      }

      const toggleButton = target.closest("[data-action='toggle-material-picker']");
      if (toggleButton) {
        event.preventDefault();
        event.stopPropagation();
        const taskId = this.getTaskIdFromEventTarget(toggleButton);
        if (taskId) {
          this.setOpenParameterMenu(null);
          this.openMaterialPickerTaskId = this.openMaterialPickerTaskId === taskId ? null : taskId;
          this.refreshTaskCards(this.currentTasks, this.currentContext);
        }
        return;
      }

      const paramTrigger = target.closest("[data-action='toggle-param-menu']");
      if (paramTrigger) {
        event.preventDefault();
        event.stopPropagation();
        const taskId = this.getTaskIdFromEventTarget(paramTrigger);
        const key = paramTrigger.getAttribute("data-param-key");
        const task = taskId ? this.currentTasks.find((item) => item.id === taskId) : null;
        if (taskId && key && task && this.canEditTaskCore(task)) {
          this.openMaterialPickerTaskId = null;
          this.setOpenParameterMenu(this.isParameterMenuOpen(taskId, key) ? null : { taskId, key });
          this.refreshTaskCards(this.currentTasks, this.currentContext);
        }
        return;
      }

      const optionRow = target.closest("[data-action='toggle-material-row']");
      if (optionRow) {
        event.preventDefault();
        event.stopPropagation();
        const checkbox = optionRow.querySelector("input[data-action='toggle-material-entry']");
        if (checkbox instanceof HTMLInputElement && !checkbox.disabled) {
          checkbox.checked = !checkbox.checked;
          checkbox.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    }

    handleTaskListMouseDown(event) {
      const target = event.target instanceof Element ? event.target : null;
      const option = target ? target.closest("[data-action='select-param-option']") : null;
      if (!option || !this.controller) {
        return;
      }

      event.stopPropagation();
      event.preventDefault();

      const taskId = this.getTaskIdFromEventTarget(option);
      const key = option.getAttribute("data-param-key");
      const value = option.getAttribute("data-param-value");
      if (!taskId || !key || !value) {
        return;
      }

      const task = this.currentTasks.find((item) => item.id === taskId);
      if (!task || !this.canEditTaskCore(task)) {
        return;
      }

      const card = option.closest("[data-task-id]");
      this.setOpenParameterMenu(null);
      if (card instanceof Element) {
        this.applyParameterMenuState(card, key, false);
      }

      this.controller.updateTaskParam(taskId, key, value);
    }

    handleDocumentPointerDown(event) {
      if ((!this.openMaterialPickerTaskId && !this.openParameterMenu) || !this.root) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (!target) {
        return;
      }
      const currentMaterialField = this.openMaterialPickerTaskId
        ? this.root.querySelector(`.rcq-task-card[data-task-id="${this.openMaterialPickerTaskId}"] .rcq-task-material-field`)
        : null;
      const clickedMaterialField = target.closest(".rcq-task-material-field");
      if (clickedMaterialField && currentMaterialField && clickedMaterialField === currentMaterialField) {
        return;
      }

      const currentParamField = this.openParameterMenu
        ? this.root.querySelector(`.rcq-task-card[data-task-id="${this.openParameterMenu.taskId}"] .rcq-param-field[data-param-key="${this.openParameterMenu.key}"]`)
        : null;
      const clickedParamField = target.closest(".rcq-param-field[data-param-key]");
      if (clickedParamField && currentParamField && clickedParamField === currentParamField) {
        return;
      }

      if (this.root.contains(target)) {
        let changed = false;
        if (this.openMaterialPickerTaskId) {
          this.openMaterialPickerTaskId = null;
          changed = true;
        }
        if (this.openParameterMenu) {
          this.setOpenParameterMenu(null);
          changed = true;
        }
        if (changed) {
          this.refreshTaskCards(this.currentTasks, this.currentContext);
        }
        return;
      }

      let changed = false;
      if (this.openMaterialPickerTaskId) {
        this.openMaterialPickerTaskId = null;
        changed = true;
      }
      if (this.openParameterMenu) {
        this.setOpenParameterMenu(null);
        changed = true;
      }
      if (changed) {
        this.refreshTaskCards(this.currentTasks, this.currentContext);
      }
    }

    getViewportPadding() {
      return Math.max(PANEL_DRAG_EDGE_PADDING, window.innerWidth <= 768 ? 12 : 24);
    }

    readStoredPosition() {
      try {
        const rawValue = window.localStorage.getItem(PANEL_POSITION_STORAGE_KEY);
        if (!rawValue) {
          return null;
        }
        const parsed = JSON.parse(rawValue);
        if (!parsed || !Number.isFinite(parsed.left) || !Number.isFinite(parsed.top)) {
          return null;
        }
        return parsed;
      } catch (error) {
        return null;
      }
    }

    persistPanelPosition(position) {
      if (!position || !Number.isFinite(position.left) || !Number.isFinite(position.top)) {
        return;
      }

      try {
        window.localStorage.setItem(PANEL_POSITION_STORAGE_KEY, JSON.stringify({
          left: Math.round(position.left),
          top: Math.round(position.top),
        }));
      } catch (error) {
        // ignore storage failures
      }
    }

    getClampedPanelPosition(left, top) {
      if (!this.root) {
        return { left, top };
      }
      const padding = this.getViewportPadding();
      const rect = this.root.getBoundingClientRect();
      const maxLeft = Math.max(padding, window.innerWidth - rect.width - padding);
      const maxTop = Math.max(padding, window.innerHeight - rect.height - padding);
      return {
        left: Math.min(maxLeft, Math.max(padding, left)),
        top: Math.min(maxTop, Math.max(padding, top)),
      };
    }

    applyPanelPosition(position, { persist = true } = {}) {
      if (!this.root || !position) {
        return null;
      }
      const next = this.getClampedPanelPosition(position.left, position.top);
      this.root.style.left = `${Math.round(next.left)}px`;
      this.root.style.top = `${Math.round(next.top)}px`;
      this.root.style.right = "auto";
      this.root.style.bottom = "auto";
      this.root.setAttribute("data-dragged", "true");
      if (persist) {
        this.persistPanelPosition(next);
      }
      return next;
    }

    restorePanelPosition() {
      const stored = this.readStoredPosition();
      if (!stored) {
        return;
      }
      this.applyPanelPosition(stored, { persist: false });
    }

    handleViewportResize() {
      if (!this.root || this.root.getAttribute("data-dragged") !== "true") {
        return;
      }
      const rect = this.root.getBoundingClientRect();
      this.applyPanelPosition({ left: rect.left, top: rect.top });
    }

    handleDragMove(event) {
      if (!this.dragState || event.pointerId !== this.dragState.pointerId) {
        return;
      }
      event.preventDefault();
      this.applyPanelPosition({
        left: event.clientX - this.dragState.offsetX,
        top: event.clientY - this.dragState.offsetY,
      }, { persist: false });
    }

    handleDragEnd(event) {
      if (!this.dragState) {
        return;
      }
      if (typeof event.pointerId === "number" && event.pointerId !== this.dragState.pointerId) {
        return;
      }

      if (this.refs.dragHandle && typeof this.refs.dragHandle.releasePointerCapture === "function") {
        try {
          this.refs.dragHandle.releasePointerCapture(this.dragState.pointerId);
        } catch (error) {
          // ignore capture failures
        }
      }

      this.dragState = null;
      this.root.removeAttribute("data-dragging");
      window.removeEventListener("pointermove", this.handleDragMove);
      window.removeEventListener("pointerup", this.handleDragEnd);
      window.removeEventListener("pointercancel", this.handleDragEnd);

      const rect = this.root.getBoundingClientRect();
      this.persistPanelPosition({ left: rect.left, top: rect.top });
    }

    enableDragging() {
      if (!this.root || !this.refs.dragHandle) {
        return;
      }
      this.refs.dragHandle.addEventListener("pointerdown", (event) => {
        if (event.target instanceof Element && event.target.closest("[data-action='toggle-minimize']")) {
          return;
        }
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();

        const rect = this.root.getBoundingClientRect();
        this.applyPanelPosition({ left: rect.left, top: rect.top }, { persist: false });
        this.dragState = {
          pointerId: event.pointerId,
          offsetX: event.clientX - rect.left,
          offsetY: event.clientY - rect.top,
        };
        this.root.setAttribute("data-dragging", "true");

        if (typeof this.refs.dragHandle.setPointerCapture === "function") {
          try {
            this.refs.dragHandle.setPointerCapture(event.pointerId);
          } catch (error) {
            // ignore capture failures
          }
        }

        window.addEventListener("pointermove", this.handleDragMove);
        window.addEventListener("pointerup", this.handleDragEnd);
        window.addEventListener("pointercancel", this.handleDragEnd);
      });
    }

    setBanner(message, tone = "info") {
      if (!this.refs.banner) {
        return;
      }
      this.refs.banner.textContent = message;
      this.refs.banner.setAttribute("data-tone", tone);
    }

    getParameterOptionSnapshot() {
      return PARAMETER_FIELDS.reduce((result, field) => {
        const options = this.parameterOptionState[field.key] || [];
        result[field.key] = options.map((option) => option.value);
        return result;
      }, {});
    }

    renderParameterOptions(optionState = {}) {
      this.parameterOptionState = {
        ...this.parameterOptionState,
        ...optionState,
      };
      this.currentContext = {
        ...this.currentContext,
        parameterOptions: this.parameterOptionState,
      };
      this.syncPanelChrome();

      if (this.currentTasks.length) {
        this.refreshTaskCards(this.currentTasks, this.currentContext);
      }
    }

    async syncParameterOptionsFromPage({ includeModelOptions = true } = {}) {
      const nativeOptions = readPageParameterOptionsSnapshot();
      const nextOptionState = { ...nativeOptions };

      if (includeModelOptions) {
        const modelOptions = await collectModelOptionsFromPage();
        if (modelOptions.length) {
          nextOptionState.model = modelOptions;
        }
      }

      if (Object.keys(nextOptionState).length) {
        this.renderParameterOptions(nextOptionState);
      }

      return {
        pageValues: readPageParameterValues(),
        options: this.getParameterOptionSnapshot(),
      };
    }

    syncButtons({ canStart, canStop, allowFileRemoval }) {
      if (this.refs.startButton) {
        this.refs.startButton.disabled = !canStart;
      }
      if (this.refs.stopButton) {
        this.refs.stopButton.disabled = !canStop;
      }
      if (this.refs.clearFilesButton) {
        this.refs.clearFilesButton.disabled = !allowFileRemoval;
      }
      const removeButtons = this.root
        ? Array.from(this.root.querySelectorAll("[data-action='remove-file']"))
        : [];
      removeButtons.forEach((button) => {
        button.disabled = !allowFileRemoval;
      });
      this.syncPanelChrome();
    }

    createMaterialThumbNode(file, altText) {
      if (file && file.previewKind === "image" && file.previewUrl) {
        const image = document.createElement("img");
        image.src = file.previewUrl;
        image.alt = altText || file.name || "material";
        image.className = "material-thumb rcq-material-thumb";
        image.loading = "lazy";
        return image;
      }

      const fallback = document.createElement("span");
      fallback.className = "material-thumb rcq-material-thumb rcq-material-thumb-icon";
      fallback.setAttribute("aria-hidden", "true");
      fallback.textContent = file && file.previewKind === "video" ? "🎬" : "📄";
      return fallback;
    }

    renderStagedFiles(snapshot, { allowRemoval }) {
      this.currentContext.fileSnapshot = snapshot;
      if (!this.refs.fileList || !this.refs.fileCount) {
        return;
      }

      this.refs.fileCount.textContent = `${snapshot.totalCount}`;
      this.refs.fileList.innerHTML = "";

      if (!snapshot.files.length) {
        const emptyState = document.createElement("li");
        emptyState.className = "rcq-file-empty";
        emptyState.textContent = TEXT.stagedEmpty;
        this.refs.fileList.appendChild(emptyState);
        return;
      }

      const duplicateNameSet = new Set(snapshot.duplicateNames.map((item) => item.name));
      snapshot.files.forEach((file) => {
        const isEphemeral = Number(file.ephemeralOwnerTaskId || 0) > 0;
        const item = document.createElement("li");
        item.className = "rcq-file-item";

        const topRow = document.createElement("div");
        topRow.className = "rcq-file-top";

        const nameWrap = document.createElement("div");
        nameWrap.className = "rcq-file-name-wrap";

        nameWrap.appendChild(this.createMaterialThumbNode(file, file.alias || file.name));

        const name = document.createElement("span");
        name.className = "rcq-file-name";
        name.textContent = file.name;
        nameWrap.appendChild(name);

        if (duplicateNameSet.has(normalizeFileName(file.name))) {
          const badge = document.createElement("span");
          badge.className = "rcq-file-badge";
          badge.textContent = TEXT.duplicateBadge;
          nameWrap.appendChild(badge);
        }

        const actions = document.createElement("div");
        actions.className = "rcq-file-actions-inline";

        const meta = document.createElement("span");
        meta.className = "rcq-file-meta";
        meta.textContent = `${Math.max(1, Math.round(file.size / 1024))} KB`;
        actions.appendChild(meta);

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "rcq-icon-btn";
        removeButton.textContent = "删除";
        removeButton.setAttribute("data-action", "remove-file");
        removeButton.setAttribute("data-file-id", file.id);
        removeButton.disabled = !allowRemoval || isEphemeral;
        actions.appendChild(removeButton);

        topRow.appendChild(nameWrap);
        topRow.appendChild(actions);
        item.appendChild(topRow);

        const aliasRow = document.createElement("div");
        aliasRow.className = "rcq-file-alias-row";

        const aliasLabel = document.createElement("span");
        aliasLabel.className = "rcq-file-alias-label";
        aliasLabel.textContent = TEXT.aliasLabel;

        const aliasInput = document.createElement("input");
        aliasInput.type = "text";
        aliasInput.className = "rcq-input rcq-file-alias-input";
        aliasInput.value = file.alias || "";
        aliasInput.placeholder = TEXT.aliasPlaceholder;
        aliasInput.setAttribute("data-file-id", file.id);
        aliasInput.disabled = isEphemeral;

        aliasRow.appendChild(aliasLabel);
        aliasRow.appendChild(aliasInput);
        item.appendChild(aliasRow);
        this.refs.fileList.appendChild(item);
      });
    }

    removeTaskCard(taskId) {
      const element = this.taskElements.get(taskId);
      if (element) {
        element.remove();
      }
      this.taskElements.delete(taskId);
    }

    createTaskCard(task) {
      const item = document.createElement("li");
      item.className = "rcq-task-card";
      item.setAttribute("data-task-id", String(task.id));
      item.innerHTML = `
        <div class="rcq-task-card-top">
          <div class="rcq-task-card-idrow">
            <span class="rcq-status" data-role="task-status" id="status-badge-${task.id}"></span>
            <span class="rcq-task-id">${TEXT.taskLabelPrefix}${task.id}</span>
          </div>
          <div class="rcq-task-card-actions">
            <button type="button" class="rcq-icon-btn" data-action="clone-task">${CLONE_TASK_BUTTON_TEXT}</button>
            <button type="button" class="rcq-icon-btn" data-action="delete-task">${TEXT.deleteTaskButton}</button>
          </div>
        </div>
        <div class="rcq-task-field">
          <div class="rcq-task-field-head">
            <label class="rcq-label">${TEXT.promptLabel}</label>
            <span class="rcq-meta">${TEXT.panelPromptMeta}</span>
          </div>
          <textarea class="rcq-textarea rcq-task-prompt-input" data-field="prompt" placeholder="${TEXT.promptPlaceholder}"></textarea>
        </div>
        <div class="rcq-task-field rcq-task-material-field">
          <div class="rcq-task-field-head">
            <label class="rcq-label">${TEXT.materialLabel}</label>
            <span class="rcq-meta">${TEXT.panelMaterialMeta}</span>
          </div>
          <button type="button" class="rcq-material-trigger" data-action="toggle-material-picker">
            <span class="rcq-material-trigger-label">${TEXT.materialTrigger}</span>
            <span class="rcq-material-trigger-count" data-role="material-count">0</span>
          </button>
          <div class="rcq-chip-row" data-role="material-summary"></div>
          <div class="rcq-material-menu" data-role="material-menu" hidden></div>
        </div>
        <div class="rcq-param-grid"></div>
        <div class="rcq-repeat-row">
          <div class="rcq-repeat-field">
            <label class="rcq-label">${REPEAT_LABEL_TEXT}</label>
            <input type="number" min="1" max="99" step="1" class="rcq-input rcq-repeat-input" data-field="repeat-count" value="1">
          </div>
          <div class="rcq-repeat-progress" data-role="repeat-progress" id="repeat-progress-${task.id}"></div>
        </div>
        <div class="rcq-task-note" data-role="task-note" id="task-note-${task.id}"></div>
      `;

      const paramGrid = item.querySelector(".rcq-param-grid");
      PARAMETER_FIELDS.forEach((field) => {
        const wrapper = document.createElement("div");
        wrapper.className = "rcq-param-field";
        wrapper.setAttribute("data-param-key", field.key);
        wrapper.innerHTML = `
          <label class="rcq-label">${field.label}</label>
          <button
            type="button"
            class="rcq-param-trigger"
            data-action="toggle-param-menu"
            data-param-key="${field.key}"
            aria-haspopup="listbox"
            aria-expanded="false"
          >
            <span class="rcq-param-trigger-text" data-role="param-value">${field.defaultValue}</span>
            <span class="rcq-param-caret" aria-hidden="true"></span>
          </button>
          <div
            class="rcq-param-menu"
            data-role="param-menu"
            data-param-key="${field.key}"
            role="listbox"
            hidden
          ></div>
        `;
        paramGrid.appendChild(wrapper);
      });

      return item;
    }

    updateTaskStatusDOM(task, context = this.currentContext) {
      const card = this.taskElements.get(task.id);
      if (!(card instanceof Element)) {
        return;
      }

      const canEditCore = this.canEditTaskCore(task);
      const canEditRepeat = this.canEditTaskRepeat(task);
      const canDelete = this.canDeleteTask(task);
      const canClone = this.canCloneTask(task);
      card.setAttribute("data-status", task.status);

      const status = document.getElementById(`status-badge-${task.id}`);
      if (status) {
        status.textContent = getTaskStatusDisplay(task.status);
        status.setAttribute("data-status", task.status);
      }

      const repeatProgress = document.getElementById(`repeat-progress-${task.id}`);
      if (repeatProgress) {
        repeatProgress.textContent = `${REPEAT_PROGRESS_LABEL_TEXT} ${buildRepeatProgressLabel(task)}`;
      }

      const note = document.getElementById(`task-note-${task.id}`);
      if (note) {
        note.textContent = task.error || task.note || TEXT.ready;
        note.setAttribute("data-tone", task.error ? "error" : task.status === TaskStatus.COMPLETED ? "success" : "info");
      }

      const cloneButton = card.querySelector("[data-action='clone-task']");
      if (cloneButton instanceof HTMLButtonElement) {
        cloneButton.disabled = !canClone;
      }

      const deleteButton = card.querySelector("[data-action='delete-task']");
      if (deleteButton instanceof HTMLButtonElement) {
        deleteButton.disabled = !canDelete;
      }

      const promptInput = card.querySelector("textarea[data-field='prompt']");
      if (promptInput instanceof HTMLTextAreaElement) {
        promptInput.disabled = !canEditCore;
      }

      const repeatInput = card.querySelector("input[data-field='repeat-count']");
      if (repeatInput instanceof HTMLInputElement) {
        repeatInput.disabled = !canEditRepeat;
      }

      const materialTrigger = card.querySelector("[data-action='toggle-material-picker']");
      if (materialTrigger instanceof HTMLButtonElement) {
        materialTrigger.disabled = !canEditCore;
      }

      Array.from(card.querySelectorAll("input[data-action='toggle-material-entry']")).forEach((checkbox) => {
        if (checkbox instanceof HTMLInputElement) {
          checkbox.disabled = !canEditCore;
        }
      });

      PARAMETER_FIELDS.forEach((field) => {
        const fieldRoot = card.querySelector(`.rcq-param-field[data-param-key='${field.key}']`);
        if (!(fieldRoot instanceof Element)) {
          return;
        }
        const trigger = fieldRoot.querySelector(`[data-action='toggle-param-menu'][data-param-key='${field.key}']`);
        if (trigger instanceof HTMLButtonElement) {
          trigger.disabled = !canEditCore;
        }
        const isOpen = this.isParameterMenuOpen(task.id, field.key) && this.canEditTaskCore(task);
        this.applyParameterMenuState(card, field.key, isOpen);
      });
    }

    syncTaskParameterField(card, task, field, context = this.currentContext) {
      const fieldRoot = card.querySelector(`.rcq-param-field[data-param-key='${field.key}']`);
      if (!(fieldRoot instanceof Element)) {
        return;
      }

      const trigger = fieldRoot.querySelector(`[data-action='toggle-param-menu'][data-param-key='${field.key}']`);
      const valueNode = fieldRoot.querySelector("[data-role='param-value']");
      const menu = fieldRoot.querySelector(`[data-role='param-menu'][data-param-key='${field.key}']`);
      const currentValue = formatParameterOptionDisplay(field.key, task.selectedParams[field.key], task.selectedParams[field.key]);
      const options = ((context.parameterOptions && context.parameterOptions[field.key]) || this.parameterOptionState[field.key] || [])
        .map((option) => createParameterOption(option.value || option.label, option));

      if (valueNode) {
        valueNode.textContent = currentValue || field.defaultValue;
      }

      if (!(menu instanceof HTMLElement)) {
        return;
      }

      menu.innerHTML = "";
      options.forEach((option) => {
        const node = document.createElement("button");
        node.type = "button";
        node.className = "rcq-param-option";
        node.setAttribute("data-action", "select-param-option");
        node.setAttribute("data-param-key", field.key);
        node.setAttribute("data-param-value", option.value);
        node.setAttribute("role", "option");
        node.setAttribute("aria-selected", normalizeText(option.value) === normalizeText(currentValue) ? "true" : "false");
        node.textContent = option.label;
        if (option.title) {
          node.title = option.title;
        }
        if (normalizeText(option.value) === normalizeText(currentValue)) {
          node.setAttribute("data-selected", "true");
        }
        menu.appendChild(node);
      });

      const hasCurrent = options.some((option) => normalizeText(option.value) === normalizeText(currentValue));
      if (currentValue && !hasCurrent) {
        const fallback = document.createElement("button");
        fallback.type = "button";
        fallback.className = "rcq-param-option";
        fallback.setAttribute("data-action", "select-param-option");
        fallback.setAttribute("data-param-key", field.key);
        fallback.setAttribute("data-param-value", currentValue);
        fallback.setAttribute("data-selected", "true");
        fallback.setAttribute("role", "option");
        fallback.setAttribute("aria-selected", "true");
        fallback.textContent = currentValue;
        menu.appendChild(fallback);
      }

      const isOpen = this.isParameterMenuOpen(task.id, field.key) && this.canEditTaskCore(task);
      this.applyParameterMenuState(card, field.key, isOpen);

      if (trigger instanceof HTMLButtonElement) {
        trigger.disabled = !this.canEditTaskCore(task);
        trigger.setAttribute("data-value", currentValue || field.defaultValue);
      }
    }

    buildMaterialSummary(task, fileSnapshot) {
      const entries = (task.selectedEntryIds || []).map((entryId) => {
        const match = fileSnapshot.files.find((file) => file.id === entryId) || null;
        return {
          id: entryId,
          label: match ? (match.alias || match.name) : `${TEXT.missingBadge}:${entryId}`,
          missing: !match,
        };
      });

      if (!entries.length) {
        return `<span class="rcq-chip rcq-chip-muted">${TEXT.materialNone}</span>`;
      }

      const visible = entries.slice(0, MAX_VISIBLE_CHIPS).map((entry) => `
        <span class="rcq-chip ${entry.missing ? "rcq-chip-missing" : ""}" title="${entry.label}">
          ${entry.label}
        </span>
      `).join("");

      const hasOverflow = entries.length > MAX_VISIBLE_CHIPS;
      return visible + (hasOverflow ? '<span class="rcq-chip rcq-chip-muted">...</span>' : "");
    }

    buildMaterialMenu(task, context) {
      const fileSnapshot = context.fileSnapshot;
      if (!fileSnapshot.files.length) {
        return `<div class="rcq-material-empty">${TEXT.materialMenuEmpty}</div>`;
      }

      const selectedSet = new Set(task.selectedEntryIds || []);
      return fileSnapshot.files.map((file) => `
        <label class="rcq-material-option" data-action="toggle-material-row">
          <input
            type="checkbox"
            data-action="toggle-material-entry"
            data-entry-id="${file.id}"
            ${selectedSet.has(file.id) ? "checked" : ""}
            ${this.canEditTaskCore(task) ? "" : "disabled"}
          >
          ${file.previewKind === "image" && file.previewUrl ? `<img src="${file.previewUrl}" alt="${file.alias || file.name}" class="material-thumb rcq-material-thumb">` : `<span class="material-thumb rcq-material-thumb rcq-material-thumb-icon" aria-hidden="true">${file.previewKind === "video" ? "🎬" : "📄"}</span>`}
          <span class="rcq-material-option-main">
            <span class="rcq-material-option-title">${file.alias || file.name}</span>
            <span class="rcq-material-option-meta">${file.alias ? file.name : `${Math.max(1, Math.round(file.size / 1024))} KB`}</span>
          </span>
        </label>
      `).join("");
    }

    canEditTaskCore(task) {
      return !!task && !isClusterTask(task) && !isTaskLockedStatus(task.status) && (task.repeatDone || 0) === 0;
    }

    canEditTaskRepeat(task) {
      return !!task && !isClusterTask(task) && !isTaskLockedStatus(task.status);
    }

    canDeleteTask(task) {
      return !!task && !isClusterTask(task) && !isTaskLockedStatus(task.status) && task.status !== TaskStatus.COMPLETED;
    }

    canCloneTask(task) {
      return !!task && !isClusterTask(task);
    }

    patchTaskCard(task, context = this.currentContext) {
      const card = this.taskElements.get(task.id);
      if (!card) {
        return;
      }

      const canEditCore = this.canEditTaskCore(task);
      const canEditRepeat = this.canEditTaskRepeat(task);
      this.updateTaskStatusDOM(task, context);

      const promptInput = card.querySelector("textarea[data-field='prompt']");
      if (promptInput instanceof HTMLTextAreaElement) {
        if (document.activeElement !== promptInput) {
          promptInput.value = task.prompt;
        }
      }

      PARAMETER_FIELDS.forEach((field) => {
        this.syncTaskParameterField(card, task, field, context);
      });

      const summary = card.querySelector("[data-role='material-summary']");
      if (summary) {
        summary.innerHTML = this.buildMaterialSummary(task, context.fileSnapshot);
      }

      const countNode = card.querySelector("[data-role='material-count']");
      if (countNode) {
        countNode.textContent = `${(task.selectedEntryIds || []).length}${TEXT.materialSelectedSuffix}`;
      }

      const materialTrigger = card.querySelector("[data-action='toggle-material-picker']");
      if (materialTrigger instanceof HTMLButtonElement) {
        materialTrigger.disabled = !canEditCore;
      }

      const materialMenu = card.querySelector("[data-role='material-menu']");
      if (materialMenu) {
        materialMenu.innerHTML = this.buildMaterialMenu(task, context);
        const isOpen = context.openMaterialPickerTaskId === task.id;
        materialMenu.hidden = !isOpen;
        materialMenu.setAttribute("data-open", isOpen ? "true" : "false");
      }

      const repeatInput = card.querySelector("input[data-field='repeat-count']");
      if (repeatInput instanceof HTMLInputElement) {
        repeatInput.value = String(normalizeRepeatCount(task.repeatCount, 1));
        repeatInput.disabled = !canEditRepeat;
      }
    }

    updateTaskStatuses(tasks, context = this.currentContext) {
      this.currentTasks = tasks.slice();
      this.currentContext = {
        ...context,
        isMinimized: this.state.isMinimized,
        openMaterialPickerTaskId: this.openMaterialPickerTaskId,
        openParameterMenu: this.openParameterMenu ? { ...this.openParameterMenu } : null,
      };
      this.syncPanelChrome();
      tasks.forEach((task) => this.updateTaskStatusDOM(task, this.currentContext));
    }

    refreshTaskCards(tasks, context = this.currentContext) {
      this.currentTasks = tasks.slice();
      this.currentContext = {
        ...context,
        isMinimized: this.state.isMinimized,
        openMaterialPickerTaskId: this.openMaterialPickerTaskId,
        openParameterMenu: this.openParameterMenu ? { ...this.openParameterMenu } : null,
      };
      this.syncPanelChrome();
      tasks.forEach((task) => this.patchTaskCard(task, this.currentContext));
    }

    syncTaskList(tasks, context) {
      this.currentTasks = tasks.slice();
      this.currentContext = {
        ...context,
        isMinimized: this.state.isMinimized,
        openMaterialPickerTaskId: this.openMaterialPickerTaskId,
        openParameterMenu: this.openParameterMenu ? { ...this.openParameterMenu } : null,
      };
      this.syncPanelChrome();

      if (!this.refs.taskList) {
        return;
      }

      const panelScrollTop = this.refs.panelBody ? this.refs.panelBody.scrollTop : 0;
      const taskListScrollTop = this.refs.taskList.scrollTop;

      if (!tasks.length) {
        this.refs.taskList.innerHTML = `<li class="rcq-task-empty">${TEXT.taskEmpty}</li>`;
        this.taskElements.clear();
        this.restoreTaskScroll(panelScrollTop, taskListScrollTop);
        return;
      }

      const nextIds = new Set(tasks.map((task) => task.id));
      Array.from(this.taskElements.keys()).forEach((taskId) => {
        if (!nextIds.has(taskId)) {
          this.removeTaskCard(taskId);
        }
      });

      tasks.forEach((task) => {
        let card = this.taskElements.get(task.id);
        if (!card) {
          card = this.createTaskCard(task);
          this.taskElements.set(task.id, card);
        }
        this.refs.taskList.appendChild(card);
        this.patchTaskCard(task, this.currentContext);
      });

      this.restoreTaskScroll(panelScrollTop, taskListScrollTop);
    }

    restoreTaskScroll(panelScrollTop, taskListScrollTop) {
      if (this.refs.panelBody) {
        this.refs.panelBody.scrollTop = panelScrollTop;
      }
      if (this.refs.taskList) {
        this.refs.taskList.scrollTop = taskListScrollTop;
      }

      window.requestAnimationFrame(() => {
        if (this.refs.panelBody) {
          this.refs.panelBody.scrollTop = panelScrollTop;
        }
        if (this.refs.taskList) {
          this.refs.taskList.scrollTop = taskListScrollTop;
        }
      });
    }

    renderLogs(entries) {
      if (!this.refs.logList) {
        return;
      }
      if (!entries.length) {
        this.refs.logList.replaceChildren();
        const emptyState = document.createElement("li");
        emptyState.className = "rcq-log-empty";
        emptyState.textContent = TEXT.logEmpty;
        this.refs.logList.appendChild(emptyState);
        this.renderedLogIds = [];
        this.syncPanelChrome();
        return;
      }

      const nextIds = entries.map((entry) => entry.id);
      const canAppendOnly = this.renderedLogIds.length <= nextIds.length
        && this.renderedLogIds.every((id, index) => id === nextIds[index]);

      if (!canAppendOnly) {
        this.refs.logList.replaceChildren();
        this.renderedLogIds = [];
      } else if (this.renderedLogIds.length === 0 && this.refs.logList.firstElementChild?.classList.contains("rcq-log-empty")) {
        this.refs.logList.replaceChildren();
      }

      for (let index = this.renderedLogIds.length; index < entries.length; index += 1) {
        const entry = entries[index];
        const item = document.createElement("li");
        item.className = "rcq-log-item";
        item.setAttribute("data-tone", entry.tone);

        const time = document.createElement("span");
        time.className = "rcq-log-time";
        time.textContent = entry.time;

        const message = document.createElement("span");
        message.className = "rcq-log-message";
        message.textContent = entry.message;

        item.appendChild(time);
        item.appendChild(message);
        this.refs.logList.appendChild(item);
      }

      this.renderedLogIds = nextIds;
      this.refs.logList.scrollTop = this.refs.logList.scrollHeight;
      this.syncPanelChrome();
    }
  }

  function isSupportedPage() {
    return window.__RCQ_FORCE_BOOTSTRAP === true
      || (location.hostname === "app.runwayml.com" && location.pathname.includes("/video-tools/"));
  }

  function bootstrap() {
    if (!isSupportedPage() || getPanelRoot()) {
      return;
    }

    const fileStore = new StagedFileStore();
    const panel = new FloatingPanel(fileStore);
    panel.mount();

    const scheduler = new QueueScheduler(panel, fileStore);
    panel.bindController({
      start: () => scheduler.start(),
      stop: () => scheduler.stop(),
      setClusterMode: (enabled) => scheduler.setClusterMode(enabled),
      addTask: () => scheduler.addTask(),
      exportTasks: () => scheduler.exportTasksAsTemplate(),
      importTasks: (taskDrafts) => scheduler.importTaskDrafts(taskDrafts),
      pushDraftTasksToPool: () => scheduler.pushDraftTasksToPool(),
      clearAllTasks: () => scheduler.clearAllTasks(),
      cloneTask: (taskId) => scheduler.cloneTask(taskId),
      deleteTask: (taskId) => scheduler.deleteTask(taskId),
      updateTaskPrompt: (taskId, value) => scheduler.updateTaskPrompt(taskId, value),
      updateTaskParam: (taskId, key, value) => scheduler.updateTaskParam(taskId, key, value),
      updateTaskRepeat: (taskId, value) => scheduler.updateTaskRepeat(taskId, value),
      toggleTaskEntry: (taskId, entryId, nextChecked) => scheduler.toggleTaskEntry(taskId, entryId, nextChecked),
      updateFileAlias: (entryId, alias) => {
        fileStore.updateAlias(entryId, alias);
        const normalizedAlias = normalizeText(alias);
        if (normalizedAlias) {
          panel.setBanner(`${TEXT.bannerAliasSavedPrefix}${normalizedAlias}`, "info");
        }
      },
      removeFile: (entryId) => fileStore.removeEntry(entryId),
      clearFiles: () => {
        if (scheduler.runMode) {
          panel.setBanner(TEXT.bannerStopped, "warn");
          return;
        }
        const snapshot = fileStore.clearPersistentEntries();
        const keptEphemeral = Array.isArray(snapshot?.files)
          && snapshot.files.some((file) => Number(file.ephemeralOwnerTaskId || 0) > 0);
        panel.setBanner(keptEphemeral ? TEXT.bannerClearedFilesKeepEphemeral : TEXT.bannerClearedFiles, "warn");
      },
    });

    fileStore.subscribe((snapshot) => {
      void snapshot;
      scheduler.render({ structuralFiles: true, refreshTaskCards: true });
    });

    scheduler.initialize();

    window.RunwayBatchQueueExtension = {
      panel,
      scheduler,
      fileStore,
      TaskStatus,
      findButtonByText,
      setReactInputValue,
      writePromptHumanized,
      findPromptInput,
      findBusyIndicator,
      countVisibleResultCards,
      physicalClick,
      randomSleep,
      readPageParameterValues,
      createReferenceStateSnapshot,
      debugCollectControlCandidates(controlKey, options = {}) {
        return collectControlButtonCandidates(controlKey, options).map((candidate) => ({
          id: candidate.element.id || null,
          score: candidate.score,
          text: candidate.text,
          ariaLabel: candidate.ariaLabel,
          dataTestId: candidate.dataTestId,
          softDisabled: candidate.softDisabled,
          disabled: candidate.disabled,
          rect: candidate.rect,
          center: candidate.center,
          actionable: candidate.actionable,
        }));
      },
      debugFindControl(controlKey, options = {}) {
        return serializeElement(findControlButton(controlKey, options));
      },
      debugControlMatchesSelector(controlKey, selector, options = {}) {
        const element = findControlButton(controlKey, options);
        return !!(element && typeof selector === "string" && element.matches(selector));
      },
      debugFindUploadInput() {
        return serializeElement(findUploadInput());
      },
      debugCaptureReferenceState() {
        return createReferenceStateSnapshot();
      },
      debugFindReferenceClearButton() {
        return serializeElement(findReferenceClearButton());
      },
      async debugWaitForReferenceReady(expectedCount = 0, options = {}) {
        return waitForReferenceReady({
          expectedCount,
          expectEmpty: !!options.expectEmpty,
          timeoutMs: options.timeoutMs || REFERENCE_READY_TIMEOUT_MS,
        });
      },
      async debugClearExistingReferences(taskId) {
        const task = scheduler.getTask(taskId) || createTask(-1, { prompt: "", selectedEntryIds: [] });
        await scheduler.clearExistingReferences(task);
        return createReferenceStateSnapshot();
      },
      debugStageSyntheticFiles(specs, options = {}) {
        return fileStore.stageSyntheticFiles(specs, options);
      },
      debugStageBinaryFiles(specs, options = {}) {
        return fileStore.stageBinaryFiles(specs, options);
      },
      debugClearStagedFiles() {
        return fileStore.clear();
      },
      debugGetStagedFiles() {
        return fileStore.getSnapshot();
      },
      debugUpdateStagedFileAlias(entryId, alias) {
        return fileStore.updateAlias(entryId, alias);
      },
      debugRemoveStagedFile(entryId) {
        return fileStore.removeEntry(entryId);
      },
      debugCreateTask(seed = {}) {
        const task = scheduler.addTask(seed);
        return scheduler.createSnapshot().tasks.find((item) => item.id === task.id) || null;
      },
      debugCloneTask(taskId) {
        const task = scheduler.cloneTask(taskId);
        return task ? scheduler.createSnapshot().tasks.find((item) => item.id === task.id) || null : null;
      },
      debugDeleteTask(taskId) {
        return scheduler.deleteTask(taskId);
      },
      debugUpdateTask(taskId, patch = {}) {
        const task = scheduler.getTask(taskId);
        if (!task) {
          return null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "prompt")) {
          scheduler.updateTaskPrompt(taskId, patch.prompt);
        }
        if (patch.selectedParams) {
          Object.keys(patch.selectedParams).forEach((key) => {
            scheduler.updateTaskParam(taskId, key, patch.selectedParams[key]);
          });
        }
        if (Object.prototype.hasOwnProperty.call(patch, "repeatCount")) {
          scheduler.updateTaskRepeat(taskId, patch.repeatCount);
        }
        if (Object.prototype.hasOwnProperty.call(patch, "repeatDone")) {
          task.repeatDone = Math.max(0, Number.parseInt(String(patch.repeatDone ?? 0), 10) || 0);
        }
        if (Object.prototype.hasOwnProperty.call(patch, "status") && patch.status) {
          task.status = patch.status;
        }
        if (Array.isArray(patch.selectedEntryIds) && scheduler.canEditTaskCore(task)) {
          task.selectedEntryIds = Array.from(new Set(patch.selectedEntryIds.filter(Boolean)));
          scheduler.healTaskIfNeeded(task);
          panel.patchTaskCard(task, scheduler.createTaskRenderContext());
        }
        panel.patchTaskCard(task, scheduler.createTaskRenderContext());
        return scheduler.createSnapshot().tasks.find((item) => item.id === taskId) || null;
      },
      debugToggleTaskEntry(taskId, entryId, nextChecked) {
        const task = scheduler.toggleTaskEntry(taskId, entryId, nextChecked);
        return task ? scheduler.createSnapshot().tasks.find((item) => item.id === task.id) : null;
      },
      debugGetTasks() {
        return scheduler.createSnapshot().tasks;
      },
      debugReplaceTasks(taskDrafts = []) {
        scheduler.resetRuntimeState({ abortActive: true });
        scheduler.tasks = [];
        scheduler.nextTaskId = 1;
        taskDrafts.forEach((draft) => {
          const fallback = scheduler.tasks.length
            ? [scheduler.tasks[scheduler.tasks.length - 1].selectedParams]
            : [readPageParameterValues()];
          scheduler.tasks.push(createTask(scheduler.nextTaskId++, draft, fallback));
        });
        if (!scheduler.tasks.length) {
          scheduler.initialize();
        } else {
          scheduler.render({ structuralTasks: true, structuralFiles: true });
        }
        return scheduler.createSnapshot().tasks;
      },
      debugClearTrace() {
        scheduler.clearTrace();
      },
      debugGetTrace() {
        return [...scheduler.traceLog];
      },
      debugSetRandomSequence(values = []) {
        debugRandomState.queue = Array.isArray(values) ? values.slice() : [];
        return debugRandomState.queue.length;
      },
      debugClearRandomSequence() {
        debugRandomState.queue = [];
      },
      debugConfigureSmokeMode(config = {}) {
        return scheduler.configureSmokeMode(config);
      },
      debugConfigureRuntime(config = {}) {
        return scheduler.configureRuntime(config);
      },
      debugGetRuntimeConfig() {
        return scheduler.getRuntimeConfig();
      },
      debugGetSmokeState() {
        return scheduler.getSmokeState();
      },
      async debugSyncParameterOptions(options = {}) {
        return panel.syncParameterOptionsFromPage({
          includeModelOptions: options.includeModelOptions !== false,
        });
      },
      debugGetPanelParameterOptions() {
        return panel.getParameterOptionSnapshot();
      },
      inspect() {
        return {
          promptInput: serializeElement(findPromptInput()),
          controls: {
            reference: serializeElement(findControlButton("reference", { allowDisabled: true })),
            model: serializeElement(findControlButton("model", { allowDisabled: true })),
            aspect: serializeElement(findControlButton("aspect", { allowDisabled: true })),
            resolution: serializeElement(findControlButton("resolution", { allowDisabled: true })),
            duration: serializeElement(findControlButton("duration", { allowDisabled: true })),
            generate: serializeElement(findControlButton("generate", { allowDisabled: true })),
          },
          resultSignals: countVisibleResultCards(),
          pageParameters: readPageParameterValues(),
          panelParameterOptions: panel.getParameterOptionSnapshot(),
          referenceState: createReferenceStateSnapshot(),
          stagedFiles: fileStore.getSnapshot(),
          runtimeConfig: scheduler.getRuntimeConfig(),
          runMode: scheduler.runMode,
          clusterMode: scheduler.clusterModeEnabled,
          preparingTaskId: scheduler.preparingTaskId,
          dispatchedCount: scheduler.dispatchedCount,
          pauseUntil: scheduler.pauseUntil,
          smokeState: scheduler.getSmokeState(),
          tasks: scheduler.createSnapshot().tasks,
          trace: [...scheduler.traceLog],
        };
      },
    };

    // Boot-time sync only reads native select-backed controls to avoid flashing the real page model menu.
    panel.syncParameterOptionsFromPage({ includeModelOptions: false }).catch(() => {});
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
