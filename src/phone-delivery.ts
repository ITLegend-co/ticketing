import { auth, firebaseApp, firebaseConfig } from "./firebase"
import { driveRequest } from "./drive"
import type { TicketAlert } from "./mobile-ticket-events"

type Bridge = {
  postMessage(data: string): void
  onmessage?: (event: { data: string }) => void
}
declare global {
  interface Window {
    MTTicketAlerts?: Bridge
  }
}
type Result = { ok: boolean; token?: string; requestId?: string }
const currentKey = "mt-ticket-device-v1"
const pending = new Map<string, (reply: Result) => void>()
const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")
type Device = { uid: string; binding: string }
export function phoneDevice(): Device | null {
  try {
    const saved = JSON.parse(localStorage.getItem(currentKey) || "null")
    return saved?.uid && /^[a-f0-9]{32}$/.test(saved.binding) ? saved : null
  } catch {
    return null
  }
}

async function dispatch(message: Record<string, unknown>): Promise<Result> {
  const requestId = randomId()
  const bridge = window.MTTicketAlerts
  const worker = bridge
    ? null
    : await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL)
  if (!bridge && !worker?.active) return { ok: false }
  return new Promise((resolve) => {
    const timer = window.setTimeout(
      () => {
        pending.delete(requestId)
        resolve({ ok: false })
      },
      message.action === "permission" ? 60000 : 20000,
    )
    const receive = (r: Result) => {
      pending.delete(requestId)
      window.clearTimeout(timer)
      resolve(r)
    }
    if (bridge) {
      pending.set(requestId, receive)
      bridge.onmessage = (e) => {
        const reply: Result = JSON.parse(e.data)
        if (reply.requestId) pending.get(reply.requestId)?.(reply)
      }
      bridge.postMessage(JSON.stringify({ ...message, requestId }))
    } else {
      const channel = new MessageChannel()
      channel.port1.onmessage = (e) => {
        channel.port1.close()
        receive(e.data)
      }
      worker!.active!.postMessage({ ...message, type: "mt-ticket" }, [
        channel.port2,
      ])
    }
  })
}
export async function requestPhonePermission() {
  // This must start directly inside the staff member's tap on iOS.
  if (window.MTTicketAlerts)
    return (await dispatch({ action: "permission" })).ok
  if (!("Notification" in window) || !("serviceWorker" in navigator))
    return false
  return (await Notification.requestPermission()) === "granted"
}
export async function enableDevice(uid: string) {
  if (auth.currentUser?.uid !== uid) throw Error("Account changed.")
  if (
    !window.MTTicketAlerts &&
    (!("Notification" in window) || Notification.permission !== "granted")
  )
    throw Error("Notifications are disabled on this phone.")
  const device = phoneDevice()
  const binding = device?.uid === uid ? device.binding : randomId()
  localStorage.setItem(currentKey, JSON.stringify({ uid, binding }))
  if (!(await dispatch({ action: "bind", binding })).ok)
    throw Error("Allow notifications or reopen the updated app.")
  return binding
}
export async function registerPhone(uid: string, binding: string) {
  const valid = () =>
    auth.currentUser?.uid === uid && phoneDevice()?.binding === binding
  if (!valid()) return false
  const native = !!window.MTTicketAlerts
  const config = await driveRequest<{
    androidAppId?: string
    androidClientKey?: string
    vapid?: string
  }>("", "phoneConfig")
  if (!valid()) return false
  let token: string | undefined
  if (native && config.androidAppId) {
    token = (
      await dispatch({
        action: "token",
        binding,
        appId: config.androidAppId,
        apiKey: config.androidClientKey || firebaseConfig.apiKey,
      })
    ).token
  } else if (
    !native &&
    config.vapid &&
    "PushManager" in window &&
    Notification.permission === "granted"
  ) {
    const sdk = await import("firebase/messaging")
    if (!(await sdk.isSupported()) || !valid()) return false
    const registration = await navigator.serviceWorker.getRegistration(
      import.meta.env.BASE_URL,
    )
    if (!registration?.active) return false
    token = await sdk.getToken(sdk.getMessaging(firebaseApp), {
      vapidKey: config.vapid,
      serviceWorkerRegistration: registration,
    })
  }
  if (!token || !valid()) return false
  await driveRequest("", "phoneRegister", {
    binding,
    token,
    platform: native ? "android" : "web",
  })
  if (!valid()) {
    if (auth.currentUser?.uid === uid)
      void driveRequest("", "phoneRemove", { binding }).catch(() => {})
    return false
  }
  return true
}
export async function disableDevice() {
  const saved = phoneDevice()
  if (!saved) return
  localStorage.removeItem(currentKey)
  // Invalidate delivery locally even when offline. A stale remote registration cannot pass the device check.
  const clearing = dispatch({ action: "clear", binding: saved.binding }).catch(
    () => ({ ok: false }),
  )
  if (auth.currentUser?.uid === saved.uid) {
    void driveRequest("", "phoneRemove", { binding: saved.binding }).catch(
      () => {},
    )
  }
  await Promise.race([
    clearing,
    new Promise((resolve) => setTimeout(resolve, 1200)),
  ])
}
export async function localAlert(alert: TicketAlert, binding: string) {
  if (
    !binding ||
    phoneDevice()?.binding !== binding ||
    (!window.MTTicketAlerts &&
      (!("Notification" in window) || Notification.permission !== "granted"))
  )
    return false
  return (await dispatch({ action: "show", binding, ...alert })).ok
}
export async function testAlert(binding: string, remote: boolean) {
  if (remote) {
    await driveRequest("", "phoneTest", { binding })
    return
  }
  if (
    !(await localAlert(
      {
        ticketId: "test",
        title: "MT Helpdesk test",
        eventId: "test:" + Date.now() + ":0",
      },
      binding,
    ))
  )
    throw Error("Notifications blocked.")
}
