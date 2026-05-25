chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || request.action !== "PROXY_FETCH") {
    return undefined;
  }

  const url = typeof request.url === "string" ? request.url : "";
  const options = request.options && typeof request.options === "object"
    ? { ...request.options }
    : {};

  fetch(url, options)
    .then(async (response) => {
      const text = await response.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (error) {
        data = text;
      }
      sendResponse({
        ok: response.ok,
        status: response.status,
        data,
      });
    })
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    });

  return true;
});
