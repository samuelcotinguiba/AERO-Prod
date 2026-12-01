"use client";
// Push on this device: support checks, subscribe / unsubscribe, and the server calls.
import { api } from "./api";

export type DeviceState = "unsupported" | "ios-install" | "denied" | "off" | "on";

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration() {
  return navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
}

export async function deviceState(): Promise<DeviceState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return isIos() && !installed() ? "ios-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub ? "on" : "off";
}

export async function enablePush(publicKey: string) {
  // Ask FIRST, straight from the click: Safari (macOS and iPhone) only shows the prompt while the
  // click is still "fresh", and any await before this (like registering the worker) loses it.
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(permission === "denied" ? "denied" : "dismissed");
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another server key can't receive our pushes: replace it.
  const current = sub?.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  const wanted = keyBytes(publicKey);
  if (sub && (!current || current.length !== wanted.length || current.some((b, i) => b !== wanted[i]))) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
  await api("/api/me/push", { method: "POST", json: sub.toJSON() });
}

/** Stops pushes to this device (also on sign-out, so the next person on it doesn't get yours). */
export async function disablePush() {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api("/api/me/push", { method: "DELETE", json: { endpoint: sub.endpoint } }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/**
 * On opening the screen: make sure this device's subscription still matches the server's key and is
 * registered on the server (it may have been dropped, or made with old keys). No prompt is shown.
 */
export async function syncThisDevice(publicKey: string): Promise<DeviceState> {
  const state = await deviceState();
  if (state !== "on") return state;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!reg || !sub) return "off";
  const current = sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  const wanted = keyBytes(publicKey);
  if (current && (current.length !== wanted.length || current.some((b, i) => b !== wanted[i]))) {
    // Made with other keys: it can never receive. Drop it; the person turns it on again with one click.
    await sub.unsubscribe().catch(() => undefined);
    return "off";
  }
  void reg.update().catch(() => undefined); // pick up a new sw.js
  await api("/api/me/push", { method: "POST", json: sub.toJSON() }).catch(() => undefined);
  return "on";
}
