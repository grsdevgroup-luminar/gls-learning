'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/endpoints';
import { getApiErrorMessage } from '@/lib/api/errors';
import { gradientFor } from '@/lib/format';
import { AlertTriangle, Clock, Loader2, VideoOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { clearPosition, readPosition, writePosition } from '@/lib/playback-position';
import { connectBunnyPlayer } from '@/lib/bunny-player';

const SAVE_INTERVAL_MS = 10_000;

// How often accumulated watch time is flushed to the server, and the most
// wall-clock time a single `timeupdate` gap is allowed to contribute. The cap
// is what keeps a paused/backgrounded/buffering gap between ticks from being
// counted as watched — `timeupdate` only fires while actually playing, so a
// gap bigger than this means something other than continuous playback
// happened in between.
const WATCH_HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_TICK_GAP_SEC = 2;
// Matches the server's recordWatchTimeSchema cap — never send more than one
// heartbeat interval's worth even if flush timing lands unusually late.
const MAX_HEARTBEAT_SEC = 30;
// Signed embed URLs live for 2h server-side. Reusing one for an hour means a
// network blip or remount never swaps the iframe src (which would restart the
// video) while the token is still comfortably valid.
const PLAYBACK_STALE_MS = 60 * 60 * 1000;
// While a video is still processing, check again on this cadence so it starts
// playing here on its own once it's ready — no refresh needed.
const PROCESSING_RECHECK_MS = 20_000;

// Renders whatever the lesson actually is (video / article / not-yet-uploaded)
// against the real, enrollment-gated `/lessons/:id/playback` endpoint. Video
// plays through Bunny Stream's token-signed iframe embed, so we don't own any
// transcoding, HLS, or DRM logic here — just the enrollment-gated URL.
export function ProtectedPlayer({
  courseId,
  lessonId,
  title,
  watermark,
  seed = title,
  onComplete,
  resume = true,
}: {
  /** Omitted for logged-out/pre-enrollment course previews — there's no
   *  enrollment yet to attribute watch time to, so the heartbeat is skipped. */
  courseId?: string;
  lessonId: string;
  title: string;
  watermark: string;
  seed?: string;
  onComplete?: () => void;
  /** Set false to always start from the beginning. */
  resume?: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // Latest callback without re-subscribing the player bridge when it changes.
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['playback', lessonId],
    queryFn: () => api.playback(lessonId),
    staleTime: PLAYBACK_STALE_MS,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.data?.videoState === 'processing' ? PROCESSING_RECHECK_MS : false,
  });

  // Nothing prefetches the playback query, so `ready` is only ever true after a
  // client-side fetch — which keeps this localStorage read out of SSR and out of
  // the first hydrating render, and keys it to the lesson actually on screen.
  const startAt = useMemo(
    () => (data?.ready && resume ? readPosition(lessonId) : 0),
    [data?.ready, resume, lessonId],
  );

  // One bridge to the embed drives the resume point, the watch-time
  // heartbeat, and completion. Position saves are throttled — `timeupdate`
  // fires several times a second.
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !data?.iframeUrl) return;

    let position = { seconds: 0, duration: 0 };
    let lastSavedAt = 0;
    let completed = false;

    // Watch-time heartbeat state. `lastTickAt` is the wall-clock time of the
    // previous `timeupdate`; resetting it on `play` (and after any pause/seek)
    // stops the gap since playback last stopped from being credited as watched.
    let lastTickAt: number | null = null;
    let lastFlushedAt = Date.now();
    let pendingWatchedSec = 0;

    const save = () => {
      if (position.seconds <= 0) return;
      lastSavedAt = Date.now();
      writePosition(lessonId, position.seconds, position.duration);
    };

    const flushWatchTime = (keepalive = false) => {
      if (!courseId) return; // preview playback — no enrollment to attribute to
      const sec = Math.min(MAX_HEARTBEAT_SEC, Math.floor(pendingWatchedSec));
      if (sec < 1) return;
      pendingWatchedSec -= sec;
      lastFlushedAt = Date.now();
      void api.recordWatchTime(courseId, lessonId, sec, keepalive).catch(() => {
        /* Best-effort — a dropped heartbeat just under-counts slightly. */
      });
    };

    const onPauseOrSeek = () => {
      save();
      flushWatchTime();
      lastTickAt = null;
    };
    const onPageHide = () => {
      save();
      flushWatchTime(true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onPageHide();
    };

    const disconnect = connectBunnyPlayer(iframe, {
      onPlay: () => {
        lastTickAt = null;
      },
      onTimeUpdate: (seconds, duration) => {
        position = { seconds, duration };
        const now = Date.now();
        if (lastTickAt !== null) {
          const deltaSec = (now - lastTickAt) / 1000;
          // A gap bigger than this means paused/buffering/backgrounded in
          // between, not continuous playback — don't credit it.
          if (deltaSec > 0 && deltaSec <= MAX_TICK_GAP_SEC) pendingWatchedSec += deltaSec;
        }
        lastTickAt = now;
        if (now - lastFlushedAt >= WATCH_HEARTBEAT_INTERVAL_MS) flushWatchTime();
        if (now - lastSavedAt >= SAVE_INTERVAL_MS) save();
      },
      onPause: onPauseOrSeek,
      onSeeked: onPauseOrSeek,
      onEnded: () => {
        clearPosition(lessonId);
        position = { seconds: 0, duration: position.duration };
        flushWatchTime();
        lastTickAt = null;
        if (!completed) {
          completed = true;
          onCompleteRef.current?.();
        }
      },
    });

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      save();
      flushWatchTime(true);
      disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [courseId, lessonId, data?.iframeUrl]);

  if (isLoading) {
    return (
      <Frame seed={seed}>
        <div className="h-8 w-8 animate-pulse rounded-full bg-white/30" />
        <div className="mt-3 h-3 w-32 animate-pulse rounded bg-white/25" />
      </Frame>
    );
  }

  if (error) {
    return (
      <Frame seed={seed}>
        <AlertTriangle className="h-8 w-8 text-white/70" />
        <p className="mt-2 max-w-xs text-center text-sm text-white/80">
          {getApiErrorMessage(error)}
        </p>
      </Frame>
    );
  }

  if (data?.type === 'ARTICLE') {
    return (
      <div className="rounded-xl border bg-card p-6">
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
          {data.articleContent?.trim() || 'This article has no text. Check the lesson resources below.'}
        </p>
      </div>
    );
  }

  if (!data?.ready || !data.iframeUrl) {
    return <VideoUnavailable seed={seed} state={data?.videoState} failureReason={data?.failureReason} />;
  }

  // The signed URL always carries a query string, so `&` is safe here.
  // No play overlay of our own: the click must land inside Bunny's player.
  // A click on our button would only *mount* the player and ask it to
  // autoplay — which browsers (always Safari/iOS, sometimes Chrome/Brave)
  // refuse for a cross-origin video with sound. The player's accent colour
  // is set once in the Bunny library's Player settings.
  const src = data.iframeUrl + (startAt > 0 ? `&t=${Math.floor(startAt)}` : '');

  return (
    <div className="group relative w-full overflow-hidden rounded-xl bg-black">
      <div className="aspect-video">
        <iframe
          key={lessonId}
          ref={iframeRef}
          src={src}
          title={title}
          className="h-full w-full border-0"
          allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      </div>

      <Watermark text={watermark} />
    </div>
  );
}

/** Why the video can't play, in words a learner can act on. */
function VideoUnavailable({
  seed,
  state,
  failureReason,
}: {
  seed: string;
  state?: 'ready' | 'processing' | 'failed' | 'missing';
  failureReason?: string | null;
}) {
  const content =
    state === 'processing'
      ? {
          icon: <Loader2 className="h-8 w-8 animate-spin text-white/80" />,
          title: 'This video is being prepared',
          body: 'It will start here automatically when it\'s ready, usually within a few minutes.',
        }
      : state === 'failed'
        ? {
            icon: <AlertTriangle className="h-8 w-8 text-white/80" />,
            title: 'This video isn\'t available',
            body: failureReason
              ? `Processing failed: ${failureReason}. Upload the video again in the course editor.`
              : 'The course team has to upload it again. Please check back later.',
          }
        : state === 'missing'
          ? {
              icon: <VideoOff className="h-8 w-8 text-white/80" />,
              title: 'No video yet',
              body: 'A video hasn\'t been added to this lesson yet.',
            }
          : {
              icon: <Clock className="h-8 w-8 text-white/70" />,
              title: 'This video isn\'t available yet',
              body: 'Please check back shortly.',
            };
  return (
    <Frame seed={seed}>
      <div className="flex max-w-sm flex-col items-center rounded-xl bg-black/35 px-6 py-5 text-center backdrop-blur-sm" role="status" aria-live="polite">
        {content.icon}
        <p className="mt-3 text-sm font-semibold text-white">{content.title}</p>
        <p className="mt-1 text-xs leading-relaxed text-white/80">{content.body}</p>
      </div>
    </Frame>
  );
}

function Frame({ seed, children }: { seed: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'flex aspect-video w-full flex-col items-center justify-center rounded-xl bg-black text-white',
      )}
      style={{ backgroundImage: gradientFor(seed) }}
    >
      <div className="relative z-10 flex flex-col items-center">{children}</div>
    </div>
  );
}

function Watermark({ text }: { text: string }) {
  const [pos, setPos] = useState({ x: 12, y: 60 });
  const nodeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setPos({ x: 8 + Math.random() * 70, y: 25 + Math.random() * 55 });
    }, 4000);
    return () => clearInterval(id);
  }, []);

  // Self-healing overlay: this is a DOM node next to the iframe, not pixels
  // burned into the video, so the naive bypass is one devtools line removing
  // or hiding it before a screen recording starts. Watching for that and
  // reinstating within a frame raises the bar from "one line" to "a script
  // that fights the observer" — it does not make this a real forensic
  // watermark. See the content-protection report, Gap 4, for the actual fix.
  useEffect(() => {
    const node = nodeRef.current;
    const parent = node?.parentElement;
    if (!node || !parent) return;

    const reinstate = () => {
      if (!node.isConnected) parent.appendChild(node);
      node.hidden = false;
      node.style.setProperty('display', 'block', 'important');
      node.style.setProperty('visibility', 'visible', 'important');
      node.style.setProperty('opacity', '1', 'important');
      node.style.setProperty('pointer-events', 'none', 'important');
    };

    const observer = new MutationObserver(reinstate);
    observer.observe(parent, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });
    return () => observer.disconnect();
  }, []);

  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

  return (
    <div
      ref={nodeRef}
      className="pointer-events-none absolute z-20 text-[11px] font-medium text-white/35 transition-all duration-3000 ease-in-out"
      style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
    >
      {text} · {stamp} · GRS Learning
    </div>
  );
}

