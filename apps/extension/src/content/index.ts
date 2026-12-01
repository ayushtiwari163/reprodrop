import type { ContentCommand, ContentRequest, HelloResponse } from "../lib/messages";
import { createPageCapture, pageInfo, type PageCapture } from "./capture";
import { createRecordingPill, type RecordingPill } from "./pill";

/*
 * Content script (isolated world). Injected by the background only while a recording
 * is active; it asks the background whether to capture before doing anything.
 */

interface ContentInstance {
  capture: PageCapture;
  pill: RecordingPill | null;
  teardown: () => void;
}

const KEY = "__reprodropContent__";
type WindowWithInstance = Window & { [KEY]?: ContentInstance };
const w = window as WindowWithInstance;

function send(message: ContentRequest): Promise<unknown> {
  try {
    return chrome.runtime.sendMessage(message).catch(() => undefined);
  } catch {
    // The extension was reloaded or removed: stop quietly.
    w[KEY]?.teardown();
    return Promise.resolve(undefined);
  }
}

async function init(): Promise<void> {
  let pill: RecordingPill | null = null;
  const capture = createPageCapture({
    win: window,
    doc: document,
    send: (events) => void send({ type: "rd/events", events }),
    sendPage: (page) => void send({ type: "rd/page", page }),
    isOwnNode: (node) => node === pill?.host,
  });

  const onCommand = (
    message: ContentCommand,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (r?: unknown) => void,
  ) => {
    switch (message?.type) {
      case "rd/status":
        capture.setStatus(message.status, message.startedAt, message.options);
        pill?.setStatus(message.status, message.startedAt);
        sendResponse({ ok: true });
        return false;
      case "rd/hide-pill":
        pill?.hide();
        // Wait for two frames so the pill is gone from the captured pixels.
        requestAnimationFrame(() => requestAnimationFrame(() => sendResponse({ ok: true })));
        return true;
      case "rd/show-pill":
        pill?.show();
        sendResponse({ ok: true });
        return false;
      case "rd/teardown":
        instance.teardown();
        sendResponse({ ok: true });
        return false;
      default:
        return false;
    }
  };

  const instance: ContentInstance = {
    capture,
    get pill() {
      return pill;
    },
    teardown() {
      capture.stop();
      pill?.destroy();
      pill = null;
      chrome.runtime.onMessage.removeListener(onCommand);
      delete w[KEY];
    },
  };
  w[KEY] = instance;
  chrome.runtime.onMessage.addListener(onCommand);

  const hello = (await send({
    type: "rd/hello",
    page: pageInfo(window, document),
    url: location.href,
  })) as HelloResponse | undefined;
  if (!hello?.active || !hello.status || hello.startedAt === undefined || !hello.options) {
    instance.teardown();
    return;
  }
  pill = createRecordingPill(document, (action) => void send({ type: "rd/pill", action }));
  pill.setStatus(hello.status, hello.startedAt);
  capture.setStatus(hello.status, hello.startedAt, hello.options);
}

// Injected twice into the same document (e.g. after re-granting access)? Keep the first instance.
if (!w[KEY]) void init();
