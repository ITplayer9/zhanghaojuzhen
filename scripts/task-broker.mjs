import http from "node:http";

const HOST = "127.0.0.1";
const PORT = 3000;
const MAX_BODY_BYTES = 500 * 1024 * 1024;
const POISON_PILL_RETRY_LIMIT = 3;
const ZOMBIE_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const ZOMBIE_DISPATCH_TIMEOUT_MS = 45 * 60 * 1000;
const ALLOWED_UPDATE_STATUSES = new Set(["COMPLETED", "ERROR"]);
const TASK_STATUSES = new Set(["PENDING", "DISPATCHED", "COMPLETED", "DEAD"]);

let globalTasks = [];
let brokerSequence = 0;

function nowIso() {
  return new Date().toISOString();
}

function buildCorsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json; charset=utf-8",
  };
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, buildCorsHeaders());
  response.end(JSON.stringify(payload, null, 2));
}

function normalizeText(value) {
  return String(value || "").trim();
}

function normalizeStatus(value, fallback = "PENDING") {
  const nextValue = normalizeText(value).toUpperCase();
  return TASK_STATUSES.has(nextValue) ? nextValue : fallback;
}

function createBrokerTaskId() {
  brokerSequence += 1;
  return `pool-${Date.now()}-${brokerSequence}-${Math.random().toString(16).slice(2, 8)}`;
}

function normalizeReference(reference, index) {
  return {
    name: normalizeText(reference?.name) || `reference-${index + 1}.bin`,
    type: normalizeText(reference?.type) || "application/octet-stream",
    alias: normalizeText(reference?.alias),
    base64: normalizeText(reference?.base64),
  };
}

function normalizeTaskPushRecord(rawTask, index) {
  return {
    taskId: createBrokerTaskId(),
    sourceTaskId: normalizeText(rawTask?.sourceTaskId ?? rawTask?.id ?? rawTask?.taskId) || `local-${Date.now()}-${index + 1}`,
    prompt: String(rawTask?.prompt || ""),
    selectedParams: rawTask && typeof rawTask.selectedParams === "object" && rawTask.selectedParams
      ? { ...rawTask.selectedParams }
      : {},
    repeatCount: Math.max(1, Number.parseInt(String(rawTask?.repeatCount ?? 1), 10) || 1),
    references: Array.isArray(rawTask?.references)
      ? rawTask.references.map((reference, referenceIndex) => normalizeReference(reference, referenceIndex))
      : [],
    status: "PENDING",
    retryCount: 0,
    dispatchedAt: 0,
    updatedAt: nowIso(),
  };
}

function serializeTaskForWorker(task) {
  return {
    taskId: task.taskId,
    sourceTaskId: task.sourceTaskId,
    prompt: task.prompt,
    selectedParams: { ...task.selectedParams },
    repeatCount: task.repeatCount,
    references: task.references.map((reference) => ({ ...reference })),
    status: task.status,
    retryCount: task.retryCount,
    dispatchedAt: task.dispatchedAt,
    updatedAt: task.updatedAt,
  };
}

function collectPoolStats() {
  return globalTasks.reduce((stats, task) => {
    const key = normalizeStatus(task.status, "PENDING").toLowerCase();
    stats[key] = (stats[key] || 0) + 1;
    return stats;
  }, {
    total: globalTasks.length,
    pending: 0,
    dispatched: 0,
    completed: 0,
    dead: 0,
  });
}

async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maxBytes) {
      const error = new Error(`Request body exceeds ${maxBytes} bytes.`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }

  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) {
    return {};
  }

  return JSON.parse(text);
}

function findTaskById(taskId) {
  const normalizedTaskId = normalizeText(taskId);
  return globalTasks.find((task) => task.taskId === normalizedTaskId) || null;
}

function reclaimZombieTasks() {
  const now = Date.now();
  let reclaimed = 0;

  globalTasks.forEach((task) => {
    if (task.status !== "DISPATCHED" || !task.dispatchedAt) {
      return;
    }
    if (now - task.dispatchedAt < ZOMBIE_DISPATCH_TIMEOUT_MS) {
      return;
    }

    task.status = "PENDING";
    task.dispatchedAt = 0;
    task.updatedAt = nowIso();
    reclaimed += 1;
  });

  if (reclaimed > 0) {
    console.log(`[task-broker] reclaimed ${reclaimed} zombie task(s)`);
  }
}

function pickPendingTask() {
  const task = globalTasks.find((entry) => entry.status === "PENDING") || null;
  if (!task) {
    return null;
  }

  task.status = "DISPATCHED";
  task.dispatchedAt = Date.now();
  task.updatedAt = nowIso();
  return task;
}

async function handlePush(request, response) {
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    sendJson(response, error?.statusCode === 413 ? 413 : 400, {
      status: "error",
      error: error?.statusCode === 413 ? "Payload too large." : "Invalid JSON body.",
    });
    return;
  }

  const taskDrafts = Array.isArray(body) ? body : (Array.isArray(body?.tasks) ? body.tasks : null);
  if (!taskDrafts) {
    sendJson(response, 400, {
      status: "error",
      error: "Request body must be a task array or an object with a tasks array.",
    });
    return;
  }

  const normalizedTasks = taskDrafts.map((task, index) => normalizeTaskPushRecord(task, index));
  globalTasks.push(...normalizedTasks);

  sendJson(response, 200, {
    status: "ok",
    acceptedCount: normalizedTasks.length,
    tasks: normalizedTasks.map((task) => ({
      taskId: task.taskId,
      sourceTaskId: task.sourceTaskId,
      status: task.status,
    })),
    stats: collectPoolStats(),
  });
}

async function handlePop(response) {
  reclaimZombieTasks();
  const task = pickPendingTask();
  if (!task) {
    sendJson(response, 200, { status: "empty", stats: collectPoolStats() });
    return;
  }

  sendJson(response, 200, {
    status: "ok",
    task: serializeTaskForWorker(task),
    stats: collectPoolStats(),
  });
}

async function handleUpdate(request, response) {
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    sendJson(response, error?.statusCode === 413 ? 413 : 400, {
      status: "error",
      error: error?.statusCode === 413 ? "Payload too large." : "Invalid JSON body.",
    });
    return;
  }

  const taskId = normalizeText(body?.taskId);
  const reportedStatus = normalizeText(body?.status).toUpperCase();
  if (!taskId || !ALLOWED_UPDATE_STATUSES.has(reportedStatus)) {
    sendJson(response, 400, {
      status: "error",
      error: "taskId and status (COMPLETED or ERROR) are required.",
    });
    return;
  }

  const task = findTaskById(taskId);
  if (!task) {
    sendJson(response, 404, {
      status: "error",
      error: `Task not found: ${taskId}`,
    });
    return;
  }

  if (reportedStatus === "COMPLETED") {
    task.status = "COMPLETED";
    task.dispatchedAt = 0;
  } else {
    task.retryCount = Math.max(0, Number(task.retryCount || 0)) + 1;
    task.dispatchedAt = 0;
    task.status = task.retryCount >= POISON_PILL_RETRY_LIMIT ? "DEAD" : "PENDING";
  }
  task.updatedAt = nowIso();

  sendJson(response, 200, {
    status: "ok",
    taskId: task.taskId,
    nextStatus: task.status,
    retryCount: task.retryCount,
    stats: collectPoolStats(),
  });
}

async function requestHandler(request, response) {
  if (!request.url) {
    sendJson(response, 404, { status: "error", error: "Missing request URL." });
    return;
  }

  if (request.method === "OPTIONS") {
    response.writeHead(204, buildCorsHeaders());
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${HOST}:${PORT}`);

  if (request.method === "POST" && url.pathname === "/push") {
    await handlePush(request, response);
    return;
  }

  if (request.method === "GET" && url.pathname === "/pop") {
    await handlePop(response);
    return;
  }

  if (request.method === "POST" && url.pathname === "/update") {
    await handleUpdate(request, response);
    return;
  }

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, {
      status: "ok",
      host: HOST,
      port: PORT,
      poisonPillRetryLimit: POISON_PILL_RETRY_LIMIT,
      zombieSweepIntervalMs: ZOMBIE_SWEEP_INTERVAL_MS,
      zombieDispatchTimeoutMs: ZOMBIE_DISPATCH_TIMEOUT_MS,
      stats: collectPoolStats(),
    });
    return;
  }

  sendJson(response, 404, { status: "error", error: "Route not found." });
}

function main() {
  const server = http.createServer((request, response) => {
    requestHandler(request, response).catch((error) => {
      sendJson(response, error?.statusCode === 413 ? 413 : 500, {
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    });
  });

  const sweepTimer = setInterval(() => {
    reclaimZombieTasks();
  }, ZOMBIE_SWEEP_INTERVAL_MS);
  if (typeof sweepTimer.unref === "function") {
    sweepTimer.unref();
  }

  server.listen(PORT, HOST, () => {
    console.log(`[task-broker] listening on http://${HOST}:${PORT}`);
    console.log(`[task-broker] in-memory shared pool is ready`);
  });
}

main();
