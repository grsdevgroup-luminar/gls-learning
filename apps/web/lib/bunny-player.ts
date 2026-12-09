/**
 * Minimal client for the player.js postMessage protocol spoken by Bunny
 * Stream's embed player (https://github.com/embedly/player.js — SPEC).
 *
 * Talking to the iframe directly instead of loading Bunny's playerjs script
 * keeps third-party JavaScript off our origin and removes a network fetch from
 * the player's startup path. Only the events the app needs are subscribed.
 */

export const BUNNY_PLAYER_ORIGIN = 'https://player.mediadelivery.net';

const CONTEXT = 'player.js';
const VERSION = '0.0.11';
const EVENTS = ['play', 'pause', 'seeked', 'ended', 'timeupdate'] as const;
/** If `ready` was missed (listener attached late), subscribe after this. */
const READY_FALLBACK_MS = 1_500;

export interface BunnyPlayerHandlers {
  onPlay?: () => void;
  onPause?: () => void;
  onSeeked?: () => void;
  onEnded?: () => void;
  onTimeUpdate?: (seconds: number, duration: number) => void;
}

interface PlayerMessage {
  context?: string;
  event?: string;
  value?: unknown;
}

function parseMessage(data: unknown): PlayerMessage | null {
  try {
    const msg = (typeof data === 'string' ? JSON.parse(data) : data) as PlayerMessage | null;
    return msg && typeof msg === 'object' && msg.context === CONTEXT ? msg : null;
  } catch {
    return null; // not ours
  }
}

/**
 * Subscribes to the embed's playback events. Returns a disconnect function.
 * Messages are accepted only from this iframe's window at Bunny's origin, and
 * commands are posted only to that origin.
 */
export function connectBunnyPlayer(
  iframe: HTMLIFrameElement,
  handlers: BunnyPlayerHandlers,
): () => void {
  let subscribed = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const subscribe = () => {
    if (subscribed || !iframe.contentWindow) return;
    subscribed = true;
    for (const event of EVENTS) {
      iframe.contentWindow.postMessage(
        JSON.stringify({ context: CONTEXT, version: VERSION, method: 'addEventListener', value: event, listener: event }),
        BUNNY_PLAYER_ORIGIN,
      );
    }
  };

  const onMessage = (e: MessageEvent) => {
    if (e.origin !== BUNNY_PLAYER_ORIGIN || e.source !== iframe.contentWindow) return;
    const msg = parseMessage(e.data);
    if (!msg?.event) return;

    switch (msg.event) {
      case 'ready':
        subscribe();
        return;
      case 'timeupdate': {
        const v = msg.value as { seconds?: number; duration?: number } | undefined;
        if (typeof v?.seconds === 'number') {
          handlers.onTimeUpdate?.(v.seconds, typeof v.duration === 'number' ? v.duration : 0);
        }
        return;
      }
      case 'play':
        handlers.onPlay?.();
        return;
      case 'pause':
        handlers.onPause?.();
        return;
      case 'seeked':
        handlers.onSeeked?.();
        return;
      case 'ended':
        handlers.onEnded?.();
        return;
    }
  };

  // Subscribing twice would deliver every event twice, so `subscribed` is
  // never reset within one connection. A new src means a new connection: the
  // caller's effect re-runs and tears this one down.
  const onLoad = () => {
    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(subscribe, READY_FALLBACK_MS);
  };

  window.addEventListener('message', onMessage);
  iframe.addEventListener('load', onLoad);

  return () => {
    window.removeEventListener('message', onMessage);
    iframe.removeEventListener('load', onLoad);
    if (fallbackTimer) clearTimeout(fallbackTimer);
  };
}
