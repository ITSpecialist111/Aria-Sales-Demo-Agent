import { CallClient, LocalVideoStream, type Call, type CallAgent } from '@azure/communication-calling';
import { AzureCommunicationTokenCredential } from '@azure/communication-common';

interface PresenterRuntimeState {
  agentReady: boolean;
  callState: string;
  role: string;
  isScreenSharingOn: boolean;
  framesDrawn: number;
  lastError: string | null;
}

declare global {
  interface Window {
    __ariaPresenterState: PresenterRuntimeState;
    __ariaRenderStageJpeg: (base64Jpeg: string, expectedRevokeEpoch: number) => Promise<boolean>;
    __ariaClearStage: (message?: string) => void;
    __ariaSyncRevokeEpoch: (epoch: number) => number;
    __ariaEmergencyRevokeForRestriction: (targetEpoch: number) => Promise<{ ok: boolean; revokeEpoch: number }>;
    __ariaInitAgent: (token: string, displayName: string) => Promise<{ ok: boolean; error?: string }>;
    __ariaStartPresenting: (meetingLink: string, expectedRevokeEpoch: number) => Promise<{
      ok: boolean;
      state: string;
      role: string;
      sharing: boolean;
      revokeEpoch: number;
      error?: string;
    }>;
    __ariaStopPresenting: (hangUpCall?: boolean) => Promise<{ ok: boolean }>;
    __ariaDisposePresenter: () => Promise<void>;
  }
}

const STAGE_WIDTH = 1280;
const STAGE_HEIGHT = 720;

const state: PresenterRuntimeState = {
  agentReady: false,
  callState: 'None',
  role: 'Unknown',
  isScreenSharingOn: false,
  framesDrawn: 0,
  lastError: null,
};

window.__ariaPresenterState = state;

function ensureStageCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  let canvas = document.getElementById('aria-acs-stage') as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'aria-acs-stage';
    canvas.width = STAGE_WIDTH;
    canvas.height = STAGE_HEIGHT;
    document.body.appendChild(canvas);
  }
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D canvas context unavailable.');
  }
  return { canvas, ctx };
}

const { canvas: stageCanvas, ctx: stageCtx } = ensureStageCanvas();

function paintNeutralStage(message?: string): void {
  stageCtx.fillStyle = '#09090B';
  stageCtx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
  if (message) {
    stageCtx.fillStyle = '#A1A1AA';
    stageCtx.font = '600 18px "Segoe UI", sans-serif';
    stageCtx.fillText(message, 48, 64);
  }
}

paintNeutralStage();

let heartbeatTick = 0;
setInterval(() => {
  stageCtx.fillStyle = (heartbeatTick++ & 1) === 0 ? '#09090B' : '#0A0A0C';
  stageCtx.fillRect(0, 0, 1, 1);
}, 250);

if (navigator.mediaDevices) {
  navigator.mediaDevices.getDisplayMedia = async (): Promise<MediaStream> => stageCanvas.captureStream(12);
}

let renderSeq = 0;
let appliedSeq = 0;
let revokeEpoch = 0;
let shareCancelEpoch = 0;

window.__ariaClearStage = (message?: string): void => {
  const seq = ++renderSeq;
  appliedSeq = seq;
  paintNeutralStage(message);
};

window.__ariaRenderStageJpeg = async (base64Jpeg: string, expectedRevokeEpoch: number): Promise<boolean> => {
  if (!base64Jpeg || typeof expectedRevokeEpoch !== 'number' || !Number.isFinite(expectedRevokeEpoch)) {
    return false;
  }
  const capturedEpoch = revokeEpoch;
  if (expectedRevokeEpoch !== capturedEpoch) {
    return false;
  }
  const seq = ++renderSeq;
  try {
    const raw = atob(base64Jpeg);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    if (seq < appliedSeq || expectedRevokeEpoch !== revokeEpoch || capturedEpoch !== revokeEpoch) {
      bmp.close();
      return false;
    }
    appliedSeq = seq;
    stageCtx.drawImage(bmp, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    bmp.close();
    state.framesDrawn++;
    return true;
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    return false;
  }
};

let callClient: CallClient | null = null;
let callAgent: CallAgent | null = null;
let activeCall: Call | null = null;
let activeMeetingLink: string | null = null;
let localScreenStream: LocalVideoStream | null = null;
const trackedCalls = new Set<Call>();
let opChain: Promise<unknown> = Promise.resolve();

function serializeOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = opChain.then(fn, fn);
  opChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function wireCallEvents(call: Call): void {
  const sync = (): void => {
    if (activeCall !== call) {
      return;
    }
    state.callState = call.state;
    state.role = call.role;
    state.isScreenSharingOn = call.isScreenSharingOn;
  };
  sync();
  call.on('stateChanged', sync);
  call.on('roleChanged', sync);
  call.on('isScreenSharingOnChanged', sync);
}

async function waitForConnected(call: Call, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (call.state === 'Connected') {
      return;
    }
    if (call.state === 'Disconnected') {
      const code = call.callEndReason?.code ?? 0;
      const sub = call.callEndReason?.subCode ?? 0;
      throw new Error(`ACS call disconnected (${code}/${sub}) before connecting.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`ACS call remained in state '${call.state}' after ${timeoutMs}ms.`);
}

window.__ariaInitAgent = (token: string, displayName: string) =>
  serializeOp(async () => {
    try {
      if (activeCall) {
        try {
          await activeCall.hangUp();
        } catch {
          // Best-effort cleanup.
        }
        activeCall = null;
      }
      if (callAgent) {
        try {
          await callAgent.dispose();
        } catch {
          // Best-effort cleanup.
        }
        callAgent = null;
      }
      if (callClient) {
        try {
          await callClient.dispose();
        } catch {
          // Best-effort cleanup.
        }
        callClient = null;
      }

      callClient = new CallClient();
      const credential = new AzureCommunicationTokenCredential(token);
      callAgent = await callClient.createCallAgent(credential, {
        displayName: displayName || 'Aria — Live Demo Stage',
      });
      state.agentReady = true;
      state.lastError = null;
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      state.agentReady = false;
      state.lastError = msg;
      return { ok: false, error: msg };
    }
  });

function withSdkTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms.`)), ms);
    }),
  ]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
    }
  });
}

async function teardownSingleCall(target: Call): Promise<boolean> {
  if (activeCall === target) {
    activeCall = null;
    activeMeetingLink = null;
    localScreenStream = null;
    state.isScreenSharingOn = false;
    state.callState = 'Disconnected';
  }
  let stoppedCleanly = true;
  try {
    if (target.isScreenSharingOn) {
      await withSdkTimeout(target.stopScreenSharing(), 4000, 'stopScreenSharing');
    }
  } catch {
    if (target.isScreenSharingOn) {
      stoppedCleanly = false;
    }
  }
  try {
    if (target.state !== 'Disconnected') {
      await withSdkTimeout(target.hangUp(), 4000, 'hangUp');
    }
  } catch {
    if (target.state !== 'Disconnected') {
      stoppedCleanly = false;
    }
  }
  if (target.isScreenSharingOn || target.state !== 'Disconnected') {
    stoppedCleanly = false;
  } else {
    trackedCalls.delete(target);
  }
  if (activeCall === null) {
    state.isScreenSharingOn = false;
    state.callState = 'Disconnected';
  }
  return stoppedCleanly;
}

async function teardownTargetCall(target: Call | null): Promise<boolean> {
  if (target) {
    trackedCalls.add(target);
  }
  let allStopped = true;
  for (const candidate of [...trackedCalls]) {
    if (target === null || candidate === target || candidate !== activeCall) {
      const ok = await teardownSingleCall(candidate);
      if (!ok) {
        allStopped = false;
      }
    }
  }
  return allStopped && (target === null ? trackedCalls.size === 0 : !trackedCalls.has(target));
}

async function teardownActiveCall(): Promise<boolean> {
  if (activeCall) {
    trackedCalls.add(activeCall);
  }
  return teardownTargetCall(null);
}

// Idempotent epoch synchronization used when warming/reconnecting the presenter page.
window.__ariaSyncRevokeEpoch = (epoch: number): number => {
  if (typeof epoch === 'number' && Number.isFinite(epoch) && epoch > revokeEpoch) {
    revokeEpoch = epoch;
  }
  return revokeEpoch;
};

// Out-of-band emergency revocation: synchronizes exact targetEpoch with C#, wipes canvas synchronously, and hangs up immediately!
window.__ariaEmergencyRevokeForRestriction = async (targetEpoch: number) => {
  const nextEpoch = typeof targetEpoch === 'number' && Number.isFinite(targetEpoch)
    ? Math.max(revokeEpoch, targetEpoch)
    : revokeEpoch + 1;
  revokeEpoch = nextEpoch;
  const seq = ++renderSeq;
  appliedSeq = seq;
  paintNeutralStage('Internal view withheld while external guests are present.');
  const confirmed = await teardownActiveCall();
  return { ok: confirmed, revokeEpoch: nextEpoch };
};

window.__ariaStartPresenting = (meetingLink: string, expectedRevokeEpoch: number) => {
  const myCancelEpoch = shareCancelEpoch;
  return serializeOp(async () => {
    let ownedCall: Call | null = null;
    const ensureNotRevoked = (): void => {
      if (
        myCancelEpoch !== shareCancelEpoch ||
        typeof expectedRevokeEpoch !== 'number' ||
        !Number.isFinite(expectedRevokeEpoch) ||
        expectedRevokeEpoch !== revokeEpoch
      ) {
        throw new Error('Screen share aborted due to cancellation or external-participant restriction.');
      }
    };

    try {
      ensureNotRevoked();
      if (!callAgent) {
        throw new Error('ACS CallAgent is not initialized.');
      }

      if (!activeCall || activeCall.state === 'Disconnected' || activeMeetingLink !== meetingLink) {
        if (activeCall && activeCall.state !== 'Disconnected') {
          await teardownTargetCall(activeCall);
        }
        ensureNotRevoked();
        activeMeetingLink = meetingLink;
        activeCall = callAgent.join({ meetingLink }, { audioOptions: { muted: true } });
        trackedCalls.add(activeCall);
        wireCallEvents(activeCall);
      }

      ownedCall = activeCall;
      await waitForConnected(ownedCall, 20000);
      ensureNotRevoked();
      try {
        await withSdkTimeout(ownedCall.muteIncomingAudio(), 3000, 'muteIncomingAudio');
      } catch {
        // Non-fatal if incoming audio already muted.
      }
      ensureNotRevoked();

      if (!ownedCall.isScreenSharingOn) {
        const mediaStream = stageCanvas.captureStream(15);
        localScreenStream = new LocalVideoStream(mediaStream);
        await withSdkTimeout(ownedCall.startScreenSharing(localScreenStream), 9000, 'startScreenSharing');
      }
      ensureNotRevoked();

      const shareDeadline = Date.now() + 6000;
      while (!ownedCall.isScreenSharingOn && Date.now() < shareDeadline) {
        ensureNotRevoked();
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      ensureNotRevoked();

      if (!ownedCall.isScreenSharingOn) {
        throw new Error('ACS call connected but screen sharing did not enter active state.');
      }

      state.callState = ownedCall.state;
      state.role = ownedCall.role;
      state.isScreenSharingOn = ownedCall.isScreenSharingOn;
      state.lastError = null;
      return {
        ok: true,
        state: ownedCall.state,
        role: ownedCall.role,
        sharing: true,
        revokeEpoch: expectedRevokeEpoch,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      state.lastError = msg;
      const cleaned = await teardownTargetCall(ownedCall ?? (myCancelEpoch === shareCancelEpoch ? activeCall : null));
      return {
        ok: false,
        state: cleaned ? 'Disconnected' : 'Unknown',
        role: 'Unknown',
        sharing: !cleaned,
        revokeEpoch,
        error: msg,
      };
    }
  });
};

// Out-of-band stop so an unresponsive SDK promise on opChain can never block StopSharingAsync!
window.__ariaStopPresenting = async (hangUpCall = true) => {
  shareCancelEpoch++;
  if (hangUpCall) {
    const confirmed = await teardownActiveCall();
    return { ok: confirmed };
  }
  const target = activeCall;
  let stopConfirmed = true;
  if (target) {
    try {
      if (target.isScreenSharingOn) {
        await withSdkTimeout(target.stopScreenSharing(), 4000, 'stopScreenSharing');
      }
    } catch {
      if (target.isScreenSharingOn) {
        stopConfirmed = false;
      }
    }
    if (target.isScreenSharingOn) {
      stopConfirmed = false;
    }
  }
  localScreenStream = null;
  state.isScreenSharingOn = activeCall?.isScreenSharingOn ?? false;
  state.callState = activeCall?.state ?? 'Disconnected';
  return { ok: stopConfirmed };
};

window.__ariaDisposePresenter = () =>
  serializeOp(async () => {
    if (activeCall) {
      try {
        await activeCall.hangUp();
      } catch {
        // Ignore teardown race.
      }
      activeCall = null;
    }
    if (callAgent) {
      try {
        await callAgent.dispose();
      } catch {
        // Ignore teardown race.
      }
      callAgent = null;
    }
    if (callClient) {
      try {
        await callClient.dispose();
      } catch {
        // Ignore teardown race.
      }
      callClient = null;
    }
    state.agentReady = false;
    state.isScreenSharingOn = false;
    state.callState = 'Disposed';
  });
